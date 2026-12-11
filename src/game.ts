// Ties physics, level, character, camera, renderer and HUD together, and drives them from the
// fixed-step frame loop. The step and render paths allocate (almost) nothing in steady state: the
// physics calls go through box2d3-wasm's zero-garbage helpers (README.md, "No GC in the frame loop").
import type { LoadedBox2D } from './physics/box2d';
import type { TaskSystem } from 'liquidfun3-wasm';
import { Physics } from './physics/physics';
import { Particles, type SystemOptions } from './physics/particles';
import { Witch, type CharacterInput } from './physics/character';
import { buildLevel, type Level } from './level/build';
import { LEVEL, WARPS, type PlanetName, type RegionName } from './level/level';
import { EAST } from './level/east';
import { Camera } from './camera';
import { Input } from './input';
import { FrameLoop } from './loop';
import { clock } from './math';
import { Renderer, type View } from './render/renderer';
import { SpriteMode, type SpriteBatch } from './render/batches';
import { Ripples, Sparkles } from './render/effects';
import { WitchAnimator } from './render/witchRender';
import { Jellies } from './jellies';
import { QUALITY_SCALE, type Settings } from './config';
import type { Attractor } from './physics/gravity';
import { Hud } from './hud';
import { Volcano } from './volcano';
import { Weather } from './weather';
import { Boat } from './boat';
import { Wind, WIND_STRIDE } from './physics/gravity';
import { BodyKind } from './physics/physics';
import { Bubble } from './bubble';
import { Gum } from './gum';
import { Lab } from './lab';
import { Atelier } from './atelier';
import { Peak } from './peak';
import { MATERIALS } from './level/labLevel';
import { East } from './east';
import { SoundDirector } from './audio/director';
import { Sfx, sfx } from './audio/events';
import { Surface } from './physics/materials';
import { GpuGate } from './render/gpuGate';
import { PerfMonitor } from './perf';

const FLUID_SCALE = { low: 0.35, medium: 0.45, high: 0.5, ultra: 0.7 } as const;
/** conjured water a system may hold from the held stream (each system has room for 6 bursts) */
const WATER_BUDGET = LEVEL.budget.burst * 5;

export class Game {
  readonly physics: Physics;
  /** one particle system per region, paused when far outside the view */
  readonly systems: Record<RegionName, Particles>;
  readonly systemList: Particles[];
  readonly level: Level;
  readonly witch: Witch;
  readonly jellies: Jellies;
  readonly camera = new Camera();
  readonly input: Input;
  readonly renderer: Renderer;
  readonly loop: FrameLoop;
  readonly hud: Hud;
  readonly sparkles = new Sparkles(600);
  readonly mist = new Sparkles(160);
  /** smoke and steam (pooled puffs) */
  readonly smoke = new Sparkles(520);
  readonly volcano: Volcano;
  readonly boat: Boat;
  readonly weather: Weather;
  readonly bubble: Bubble;
  readonly gum: Gum;
  /** the materials showcase: the alchemist's lab, the toy atelier, the frost peak */
  readonly lab: Lab;
  readonly atelier: Atelier;
  readonly peak: Peak;
  /** the eastern geography: bridge, gravity train, deep well, soft play, rainbows (east.ts) */
  readonly east: East;
  readonly sound: SoundDirector;
  readonly ripples = new Ripples();
  readonly witchAnim = new WitchAnimator();
  readonly taskSystem: TaskSystem | null;
  /** GPU frame-queue guard (and the GPU side of the latency stats) */
  readonly gate: GpuGate;
  /** latency, frame-time diagnosis and the adaptive render scale */
  readonly perf: PerfMonitor;

  time = 0;
  readonly view: View = { x: 0, y: 0, angle: 0, height: 18, time: 0 };
  /** the cursor in world coordinates */
  readonly mouseWorld = new Float64Array(2);
  private readonly attractor: Attractor = { x: 0, y: 0, mode: 0, radius: 3.2, strength: 55 };
  private readonly charInput: CharacterInput = { throttle: 0, jumpPressed: false, jumpHeld: false, poundPressed: false };
  private readonly drawWorldBound: (b: SpriteBatch) => void;
  private readonly drawOverlayBound: (b: SpriteBatch) => void;
  private rippleTimer = 0;
  private mistTimer = 0;
  private sparkleTimer = 0;
  private skidTimer = 0.5;

  // stats
  frameMs = 0;
  frames = 0;
  stepMsAvg = 0;
  particleMsAvg = 0;
  gravityMsAvg = 0;
  heapGrowths = 0;
  private lastHeapBytes = 0;

  constructor(readonly loaded: LoadedBox2D, readonly settings: Settings, canvas: HTMLCanvasElement,
    images: Record<string, HTMLImageElement>, hudRoot: HTMLElement) {
    const b2 = loaded.box2d;
    this.taskSystem = loaded.threads > 0 ? new b2.TaskSystem(loaded.threads) : null;
    this.physics = new Physics(b2, this.taskSystem);

    const scale = QUALITY_SCALE[settings.quality];
    const B = LEVEL.budget;
    const jellyParticles = 2200;
    const bursts = B.burst * 6;
    const dt = 1 / settings.physicsHz;
    const R = LEVEL.particleRadius;
    const sys = (name: RegionName, cx: number, cy: number, regionRadius: number, maxCount: number, extra: Partial<SystemOptions> = {}) =>
      new Particles(this.physics, { name, radius: R, maxCount: Math.round(maxCount), dt, cx, cy, regionRadius, ...extra });
    const V = LEVEL.volcano, W = LEVEL.weather, BB = LEVEL.bubble, GM = LEVEL.gum;
    this.systems = {
      hub: sys('hub', 0, 12, 28, B.honey * scale + B.paintRate * B.paintLifetime * 2.2 + bursts + 400),
      escher: sys('escher', LEVEL.escher.x, LEVEL.escher.y, 19, B.escher * scale + 600 + bursts),
      ocean: sys('ocean', LEVEL.ocean.x, LEVEL.ocean.y, 17, (B.beachSand + B.surf) * scale + jellyParticles + bursts),
      dam: sys('dam', LEVEL.dam.x, LEVEL.dam.y, 12, B.dam * scale + bursts),
      // lava: thick and cohesive (viscous + tensile); lifetimes for the water, steam-cooled rock and
      // what the vent spills
      volcano: sys('volcano', V.x, V.y, 17, B.lava * scale * 1.5 + B.lavaStream * 8 + bursts, {
        destroyByAge: true, viscousStrength: 0.9, surfaceTension: 0.3,
      }),
      // rain: tensile drops that bead and pool, destroyed by age so the count stays steady
      weather: sys('weather', W.x, W.y, 19, B.rain * scale * 1.25 + B.sap + B.mud * scale + bursts, {
        // (the mud is adhesive: a moderate grip, so it clings to boots and walls but peels off)
        destroyByAge: true, surfaceTension: 0.25, adhesionStrength: 45,
      }),
      // the bubble bath: a light system (light to push, the ducks float), cohesive foam and bath water
      bubble: sys('bubble', BB.x, BB.y, 15, (B.bathWater + B.foam) * scale * 1.35 + bursts, {
        density: 0.5, viscousStrength: 0.35, surfaceTension: 0.12,
      }),
      // bubble gum: bonded, plastic, sticky; the adhesion is kept below what her legs can pull against
      gum: sys('gum', GM.x, GM.y, 14, (B.gumPuddle * 2 + B.gumBlobs * 70) * scale * 1.4 + bursts, {
        viscousStrength: 0.4, gumStrength: 0.25, gumBreakStretch: 2.5, gumPlasticity: 2, adhesionStrength: 230,
      }),
      ...this.materialSystems(sys, scale, bursts),
      // the eastern geography (east.ts): the tunnel planet's core water, the well planet's deep water
      // (the tube is filled whatever the quality: static pressure particles), soft play (conjured water)
      bore: sys('bore', EAST.bore.x, EAST.bore.y, 11, EAST.budget.boreBall * scale * 1.1 + bursts, { destroyByAge: true, density: 0.08 }),
      ell: sys('ell', EAST.ell.x - 8, EAST.ell.y + 8, 13, 7800 + bursts, {
        staticPressureStrength: 1.0, density: 0.35, destroyByAge: true,
      }),
      softplay: sys('softplay', EAST.softplay.x, EAST.softplay.y, 11, bursts),
    };
    this.systemList = Object.values(this.systems);
    // splash sounds from particles hitting bodies (not the waterfall: its bed covers the plunge pool)
    for (const name of ['hub', 'ocean', 'dam', 'bubble', 'gum', 'bore', 'ell'] as const) this.systems[name].splashSounds = true;
    this.level = buildLevel(this.physics, this.systems, scale);

    const spawn = this.level.planets[LEVEL.spawn.planet as PlanetName];
    const sr = spawn.surface(LEVEL.spawn.angle) + 1.2;
    this.witch = new Witch(this.physics, spawn.cx + Math.cos(LEVEL.spawn.angle) * sr, spawn.cy + Math.sin(LEVEL.spawn.angle) * sr);
    this.jellies = new Jellies(this.physics, this.level.jellies);
    this.boat = new Boat(this.physics, this.level, this.witch, this.sparkles, this.smoke, this.ripples);
    this.volcano = new Volcano(this.physics, this.systems.volcano, this.level.volcano, this.witch, this.sparkles, this.smoke);
    this.weather = new Weather(this.physics, this.systems.weather, this.level.weather, this.witch, this.sparkles,
      Math.round(LEVEL.budget.leaves * Math.min(1.2, 0.5 + scale * 0.5)));
    this.bubble = new Bubble(this.physics, this.systems.bubble, this.level.bubble, this.witch, this.sparkles);
    this.gum = new Gum(this.physics, this.systems.gum, this.level.gum);
    this.lab = new Lab(this.physics, this.systems.lab, this.systems.mercury, this.level.lab, this.witch, this.sparkles, this.smoke);
    this.atelier = new Atelier(this.physics, this.systems.atelier, this.level.atelier, this.witch, this.sparkles);
    this.peak = new Peak(this.physics, this.systems.peak, this.level.peak, this.witch, this.sparkles);
    this.witch.upx = Math.cos(LEVEL.spawn.angle);
    this.witch.upy = Math.sin(LEVEL.spawn.angle);
    this.camera.angleOmega *= settings.camTurn;
    this.camera.maxAngularSpeed *= settings.camTurn;
    this.camera.snap(this.witch.x, this.witch.y, Math.atan2(-this.witch.upx, this.witch.upy));

    // reserve wasm heap now, so nothing has to grow it during play (growth would also re-create every
    // typed array view): allocate a large block and free it; the allocator keeps the memory
    const reserve = b2._malloc(96 * 1024 * 1024);
    if (reserve) b2._free(reserve);
    this.physics.mem.refresh();
    this.lastHeapBytes = this.physics.mem.heapBytes();

    this.input = new Input(canvas);
    this.renderer = new Renderer(canvas, this.level, this.physics, this.systemList, images, FLUID_SCALE[settings.quality], settings.maxDpr);
    this.renderer.showDebug = settings.debug;
    this.renderer.labRegion.set([MATERIALS.lab.x, MATERIALS.lab.y, 16]);
    this.renderer.atelierRegion.set([MATERIALS.atelier.x, MATERIALS.atelier.y, 15]);
    this.renderer.peakRegion.set([MATERIALS.peak.x, MATERIALS.peak.y, 17]);
    this.renderer.extraComposites = settings.gpuLoad;
    this.gate = new GpuGate(this.renderer.gl, settings.gpuGuard, settings.gpuSync);
    this.renderer.gate = this.gate;
    this.gate.touch = this.input.stamps;
    this.witchAnim.skin = settings.skin;
    this.east = new East(this);
    this.drawWorldBound = (b) => this.drawWorld(b);
    this.drawOverlayBound = (b) => this.drawOverlay(b);
    this.sound = new SoundDirector(this);
    this.hud = new Hud(hudRoot, this);
    this.input.bindTouchButtons(...this.hud.touchButtons());

    this.loop = new FrameLoop({
      step: () => this.step(),
      render: (steps) => this.render(steps),
      gpuReady: () => {
        this.gate.r[2] = this.loop.stats[5];
        return this.gate.ready();
      },
    });
    this.perf = new PerfMonitor(this.loop, this.gate, this.renderer, settings.adaptiveDpr,
      () => this.hud.message(this.perf.lastChangeText));
    this.loop.setPhysicsHz(settings.physicsHz);
    this.loop.capHz = settings.fpsCap;
    this.loop.maxSteps = settings.maxSteps;
    for (const p of this.systemList) p.refreshViews();
    this.witch.sync();
    this.physics.postStep();
    addEventListener('resize', () => this.renderer.resize());
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.hud.message('WebGL context lost: reload the page to continue.');
    });
  }

  start(): void {
    this.loop.start();
  }

  /** the materials showcase's particle systems (src/lab.ts, atelier.ts, peak.ts; budgets in labLevel.ts) */
  private materialSystems(sys: (name: RegionName, cx: number, cy: number, regionRadius: number, maxCount: number, extra?: Partial<SystemOptions>) => Particles,
    scale: number, bursts: number): Record<'lab' | 'mercury' | 'atelier' | 'peak', Particles> {
    const B = MATERIALS.budget, L = MATERIALS.lab, A = MATERIALS.atelier, K = MATERIALS.peak;
    return {
      // gold (thick, cohesive), the tub's nuggets and the tap's water and its steam, the bog and its methane
      lab: sys('lab', L.x, L.y, 16, (B.gold + B.quench * 2 + B.bog + B.methane * 1.5 + 260) * scale + bursts, {
        destroyByAge: true, viscousStrength: 0.9, surfaceTension: 0.3,
        // gum bonds hold set gold together as a lump: stiff, elastic (keeps its cast shape), hard to break
        gumStrength: 0.5, gumPlasticity: 0, gumBreakStretch: 1.8,
      }),
      // mercury: very strong surface tension (it beads), heavy; with water and oil in the density column
      mercury: sys('mercury', L.x, L.y, 16, (B.columnMercury + B.columnWater + B.columnOil + B.dish) * scale * 1.2 + bursts, {
        destroyByAge: true, surfaceTension: 0.6, viscousStrength: 0.5, density: 3,
      }),
      // thick paint (sticky, mixing), rubber toys (elastic), the spring net
      atelier: sys('atelier', A.x, A.y, 15, (B.paintVat * 3 + 640) * scale + 500 + bursts, {
        destroyByAge: true, viscousStrength: 0.5, elasticStrength: 0.7, springStrength: 0.5, adhesionStrength: 25,
        colorMixingStrength: 0.12,
      }),
      // gravel and snow: powder, larger grains
      peak: sys('peak', K.x, K.y, 17, (B.gravel + B.snow + B.snowfall) * scale + 400 + bursts, {
        radius: 0.075, destroyByAge: true, powderStrength: 0.5,
      }),
    };
  }

  private nearLever(): boolean {
    const lv = this.level.dam.lever;
    const dx = this.witch.x - lv[0], dy = this.witch.y - lv[1];
    return dx * dx + dy * dy < 3.5 * 3.5;
  }

  /** what E / the hand button would do here (constant strings: no garbage) */
  private updatePrompt(): void {
    const b = this.boat;
    let text = '';
    if (b.moored && b.nearPost()) text = 'E / ✋ untie the boat';
    else if (this.nearLever()) text = 'E / ✋ dam lever';
    else if (b.aboard > 0.25) text = '◀ ▶ sail · jump to get off';
    else text = this.lab.prompt() || this.atelier.prompt() || this.east.prompt();
    this.hud.setPrompt(text);
  }

  /** the particle system of the region around a point (the hub's when none) */
  systemAt(x: number, y: number): Particles {
    const list = this.systemList;
    for (let i = 0; i < list.length; i++) if (list[i] !== this.systems.hub && list[i].contains(x, y, 0)) return list[i];
    return this.systems.hub;
  }

  /**
   * Pause the particle systems of regions far outside the camera's view (after a moment, so a quick
   * look away does not stall them); resume as soon as the region comes near the view.
   */
  private cullSystems(): void {
    const v = this.view, r = this.renderer;
    const viewR = Math.sqrt(r.halfW * r.halfW + r.halfH * r.halfH);
    const list = this.systemList;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      // (inline: a call with double arguments would box them every frame)
      const rv = p.regionRadius + viewR + 2, rw = p.regionRadius + 4;
      const vx = v.x - p.cx, vy = v.y - p.cy, wx = this.witch.x - p.cx, wy = this.witch.y - p.cy;
      const near = vx * vx + vy * vy < rv * rv || wx * wx + wy * wy < rw * rw;
      if (near) {
        p.hiddenTime = 0;
        p.setPaused(false);
      } else {
        p.hiddenTime += clock[0];
        if (p.hiddenTime > 0.5 && !this.settings.noPause) p.setPaused(true);
      }
    }
  }

  warp(name: PlanetName, angle: number): void {
    this.padCooldown = 0;
    const p = this.level.planets[name];
    const r = p.surface(angle) + 1.5;
    this.witch.teleport(p.cx + Math.cos(angle) * r, p.cy + Math.sin(angle) * r);
    this.witch.upx = Math.cos(angle);
    this.witch.upy = Math.sin(angle);
    this.witch.sync();
  }

  // ------------------------------------------------------------------ fixed step
  private step(): void {
    const t0 = performance.now();
    const dt = clock[1];
    this.time += dt;
    clock[2] = this.time;
    const physics = this.physics;
    physics.field.time = this.time;
    const input = this.input;
    // this step consumes the input events so far (latency stats)
    this.perf.consume(input.stamps);
    // the cursor under the current pointer position (with the last rendered view), so the magic does
    // not lag a frame behind the pointer
    this.renderer.screenToWorld(this.view, input.mouseX, input.mouseY, this.mouseWorld);

    // the witch's magic follows the cursor
    const mode = input.magicMode;
    this.attractor.mode = mode;
    this.attractor.x = this.mouseWorld[0];
    this.attractor.y = this.mouseWorld[1];
    physics.attractMode = mode;
    physics.attractX = this.mouseWorld[0];
    physics.attractY = this.mouseWorld[1];
    physics.attractRadius = this.attractor.radius;

    if (input.burstQueued) {
      input.burstQueued = false;
      sfx.a[0] = this.mouseWorld[0];
      sfx.a[1] = this.mouseWorld[1];
      sfx.a[2] = 1;
      sfx.push(Sfx.Burst);
      this.systemAt(this.mouseWorld[0], this.mouseWorld[1]).requestBurst(this.mouseWorld[0], this.mouseWorld[1], LEVEL.budget.burst);
    }
    this.conjureStream();
    if (input.useQueued) {
      input.useQueued = false;
      if (!this.boat.use() && !this.lab.use() && !this.atelier.use() && !this.east.use() && this.nearLever()) this.toggleDam();
    }
    if (input.resetQueued) {
      input.resetQueued = false;
      this.resetDam();
    }
    this.updateDam();

    const ci = this.charInput;
    // aboard the boat, left/right sail it (she stays at the helm); otherwise she walks
    this.boat.step(input.throttle);
    ci.throttle = this.boat.sailing !== 0 ? 0 : input.throttle;
    ci.jumpPressed = input.jumpQueued;
    ci.jumpHeld = input.jumpHeld;
    ci.poundPressed = input.poundQueued;
    this.checkPads();
    input.jumpQueued = false;
    input.poundQueued = false;
    // tree moods and their winds (before Mizuha and the particles feel them)
    this.weather.step(!this.systems.weather.paused);
    // the trampoline (may take a jump press as a pump) before she moves
    this.bubble.step(ci);
    this.gum.step();
    this.lab.step();
    this.atelier.step(ci);
    this.peak.step();
    this.east.step(ci);
    this.witch.update(ci);
    if (this.witch.poundLanded) this.poundImpact();
    this.landing();

    // swimming probe around the witch for the particle pass
    physics.field.probe[0] = this.witch.x;
    physics.field.probe[1] = this.witch.y;
    physics.field.probe[2] = 0.7 * 0.7;
    physics.focusX = this.witch.x;
    physics.focusY = this.witch.y;
    physics.preStep();
    physics.field.beginPass();
    const systems = this.systemList;
    for (let i = 0; i < systems.length; i++) systems[i].preStep(this.attractor);
    physics.field.endPass();
    this.volcano.step(!this.systems.volcano.paused);
    this.jellies.update(this.witch);
    physics.step(dt);
    physics.postStep();
    for (let i = 0; i < systems.length; i++) systems[i].postStep();
    this.witch.sync();

    const k = 0.05;
    this.stepMsAvg += (physics.stats.stepMs - this.stepMsAvg) * k;
    this.gravityMsAvg += (physics.field.particlePassMs - this.gravityMsAvg) * k;
    // (one clock read per step: performance.now() returns a new heap number, i.e. garbage)
    const ms = performance.now() - t0;
    this.particleMsAvg += (ms - this.particleMsAvg) * k;
    this.loop.stats[2] += ms;
  }

  /**
   * water held at the pointer (F held, or a finger in the wand's water mode): after the press's splash,
   * a small burst every 0.1 s (140 particles/s) into the system under the pointer, while that system's
   * conjured particles (an estimate that decays with their lifetime) stay under WATER_BUDGET, so it
   * cannot flood a system or crowd out its own emitters
   */
  private readonly stream = new Float64Array(1);
  private conjureStream(): void {
    const s = this.stream;
    if (!this.input.waterHeld) {
      s[0] = -0.25;
      return;
    }
    s[0] += clock[1];
    if (s[0] < 0.1) return;
    s[0] -= 0.1;
    const x = this.mouseWorld[0], y = this.mouseWorld[1];
    const sys = this.systemAt(x, y);
    if (sys.conjured[0] < WATER_BUDGET) sys.requestBurst(x, y, 14);
  }

  // ------------------------------------------------------------------ springboards and ground pound
  /** no springboard fires again until she has been somewhere else for a moment */
  private padCooldown = 0;

  private checkPads(): void {
    const w = this.witch;
    if (this.padCooldown > 0) this.padCooldown -= clock[1];
    const pads = this.level.pads;
    // feet position: 0.87 m below the body centre along local up
    const fx = w.x - w.upx * 0.87, fy = w.y - w.upy * 0.87;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p.bounce > 0) p.bounce -= clock[1] * 2;
      const dx = fx - p.x, dy = fy - p.y;
      // jump while standing on a springboard to launch (walking over one does nothing)
      if (!this.input.jumpQueued) continue;
      if (dx * dx + dy * dy > p.reach * p.reach || p.bounce > 0 || this.padCooldown > 0 || w.flight > 0) continue;
      w.launchQueued = true;
      w.launchDir[0] = p.dirx;
      w.launchDir[1] = p.diry;
      w.launchSpeed = p.speed;
      this.padCooldown = 2.5;
      p.bounce = 1;
      sfx.a[0] = p.x;
      sfx.a[1] = p.y;
      sfx.a[2] = 1;
      sfx.push(Sfx.Springboard);
      for (let k = 0; k < 24; k++) {
        const a = (k / 24) * 6.283;
        const ea = this.sparkles.a;
        ea[0] = p.x;
        ea[1] = p.y;
        ea[2] = Math.cos(a) * 3 + p.upx * 2;
        ea[3] = Math.sin(a) * 3 + p.upy * 2;
        ea[4] = 0.8;
        ea[5] = 0.16;
        ea[6] = 255;
        ea[7] = 120;
        ea[8] = 200;
        this.sparkles.emit();
      }
    }
  }

  /** landings: the sound, and a splat when she lands in mud */
  private wasOnGround = true;
  private landing(): void {
    const w = this.witch;
    const on = w.onGround && !w.swimming;
    if (on && !this.wasOnGround && !w.pounding) {
      const impact = -w.upSpeed;
      if (impact > 2) {
        const fx = w.x - w.upx * 0.87, fy = w.y - w.upy * 0.87;
        sfx.a[0] = fx;
        sfx.a[1] = fy;
        sfx.a[2] = impact / 15;
        sfx.push(w.mud > 0.2 ? Sfx.MudSplat : Sfx.Land);
        if (w.mud > 0.2) this.mudSplat(fx, fy, impact);
      }
    }
    this.wasOnGround = on;
  }

  /** brown droplets and a shove for the mud around her feet */
  private mudSplat(fx: number, fy: number, impact: number): void {
    const w = this.witch;
    const ps = this.systems.weather;
    ps.splashSpeed = 1.5 + impact * 0.25;
    ps.splashRadius = 1.3;
    ps.requestSplash(fx, fy);
    for (let k = 0; k < 16; k++) {
      const a = (k / 16 - 0.5) * 2.4;
      const sp = 1.5 + (k % 4) * 0.7;
      const ea = this.sparkles.a;
      ea[0] = fx;
      ea[1] = fy;
      ea[2] = (w.upx * Math.cos(a) - w.upy * Math.sin(a)) * sp;
      ea[3] = (w.upy * Math.cos(a) + w.upx * Math.sin(a)) * sp;
      ea[4] = 0.6;
      ea[5] = 0.09;
      ea[6] = 110;
      ea[7] = 74;
      ea[8] = 44;
      this.sparkles.emit();
    }
  }

  private poundImpact(): void {
    const w = this.witch;
    w.poundLanded = false;
    const fx = w.x - w.upx * 0.87, fy = w.y - w.upy * 0.87;
    sfx.a[0] = fx;
    sfx.a[1] = fy;
    sfx.a[2] = 1;
    sfx.push(w.mud > 0.2 ? Sfx.MudSplat : Sfx.Pound);
    if (w.mud > 0.2) this.mudSplat(fx, fy, 14);
    // landing puff
    for (let k = 0; k < 30; k++) {
      const a = (k / 30) * 6.283;
      const ea = this.sparkles.a;
      ea[0] = fx;
      ea[1] = fy;
      ea[2] = Math.cos(a) * 4;
      ea[3] = Math.sin(a) * 4;
      ea[4] = 0.6;
      ea[5] = 0.2;
      ea[6] = 230;
      ea[7] = 220;
      ea[8] = 255;
      this.sparkles.emit();
    }
    // splash nearby particles (water, sand, jellies) outwards
    const ps = this.systemAt(fx, fy);
    ps.splashSpeed = 7;
    ps.splashRadius = 3;
    ps.requestSplash(fx, fy);
    this.jellies.shove(fx, fy, 3.5);
    this.weather.pound(fx, fy);
    this.east.pound(fx, fy);
  }

  // ------------------------------------------------------------------ dam
  toggleDam(): void {
    const dam = this.level.dam;
    sfx.a[0] = dam.lever[0];
    sfx.a[1] = dam.lever[1];
    sfx.a[2] = 1;
    if (dam.state === 0 || dam.state === 3) {
      dam.state = 1;
      dam.t = 0;
      sfx.push(Sfx.DamOpen);
    } else if (dam.state === 2) {
      dam.state = 3;
      dam.t = 0;
      sfx.push(Sfx.DamClose);
    }
  }

  resetDam(): void {
    const dam = this.level.dam;
    const physics = this.physics;
    const b2 = physics.b2;
    if (dam.group && b2.b2ParticleGroup_IsValid(dam.group)) b2.b2ParticleGroup_DestroyParticles(dam.group);
    const r = physics.r;
    r[0] = dam.closedX;
    r[1] = dam.closedY;
    const rot = b2.b2MakeRot(dam.angle);
    r[2] = rot.c;
    r[3] = rot.s;
    rot.delete();
    physics.setTransform(dam.gate);
    r[0] = 0;
    r[1] = 0;
    physics.setVelocity(dam.gate.id);
    dam.state = 0;
    dam.group = this.systems.dam.createGroup(dam.fill, {
      flags: this.systems.dam.flags.b2_waterParticle, color: [30, 110, 255], material: 255, canBeEmpty: true,
    });
  }

  private updateDam(): void {
    const dt = clock[1];
    const dam = this.level.dam;
    if (dam.state !== 1 && dam.state !== 3) return;
    const duration = 0.9;
    dam.t += dt;
    const r = this.physics.r;
    const speed = dam.travel / duration;
    const dir = dam.state === 1 ? 1 : -1;
    if (dam.t >= duration) {
      r[0] = 0;
      r[1] = 0;
      dam.state = dam.state === 1 ? 2 : 0;
    } else {
      r[0] = dam.upx * speed * dir;
      r[1] = dam.upy * speed * dir;
    }
    this.physics.setVelocity(dam.gate.id);
  }

  // ------------------------------------------------------------------ frame
  private render(steps: number): void {
    const frameDt = clock[0];
    const t0 = performance.now();
    const input = this.input;
    if (input.debugToggle) {
      input.debugToggle = false;
      this.renderer.showDebug = !this.renderer.showDebug;
    }
    if (input.statsToggle) {
      input.statsToggle = false;
      this.hud.toggleStats();
    }
    if (input.muteToggle) {
      input.muteToggle = false;
      this.hud.toggleMute();
    }
    if (input.wheel !== 0) {
      this.camera.userZoom = Math.min(2.5, Math.max(0.5, this.camera.userZoom * Math.pow(1.1, input.wheel)));
      input.wheel = 0;
    }
    if (steps > 0) for (let i = 0; i < this.systemList.length; i++) this.systemList[i].refreshViews();
    const w = this.witch;
    const airborne = !w.onGround && w.groundDistance > 1.5;
    this.camera.update(w, airborne);
    const v = this.view;
    v.x = this.camera.x.x;
    v.y = this.camera.y.x;
    v.angle = this.camera.angle.x;
    v.height = this.camera.height;
    v.time = this.time;
    this.renderer.setView(v);
    this.renderer.screenToWorld(v, input.mouseX, input.mouseY, this.mouseWorld);
    this.cullSystems();

    this.witchAnim.update(w);
    this.jellies.animate(w, this.sparkles);
    this.effects();
    this.east.frame();
    this.renderer.uploadParticles();
    this.renderer.skyMeteors = this.volcano.sky;
    // the frame's GPU marker carries the earliest input it includes (input to GPU done)
    this.gate.r[0] = this.perf.pending[0];
    this.renderer.render(v, this.drawWorldBound, this.drawOverlayBound, this.ripples.data);
    this.perf.rendered();
    this.perf.frame();

    // heap growth watch (should stay at 0 after the reservation)
    const heap = this.physics.mem.heapBytes();
    if (heap !== this.lastHeapBytes) {
      this.heapGrowths++;
      this.lastHeapBytes = heap;
    }
    this.frames++;
    const ms = performance.now() - t0;
    this.frameMs += (ms - this.frameMs) * 0.05;
    this.loop.stats[3] += ms;
    this.updatePrompt();
    this.sound.frame();
    this.hud.update(frameDt);
  }

  private effects(): void {
    const dt = clock[0];
    const w = this.witch;
    const casting = this.input.magicMode !== 0;
    this.sparkleTimer += dt;
    while (this.sparkleTimer > 0.016) {
      this.sparkleTimer -= 0.016;
      if (casting) {
        const r = Math.random() * this.attractor.radius, a = Math.random() * 6.283;
        const mx = this.mouseWorld[0] + Math.cos(a) * r, my = this.mouseWorld[1] + Math.sin(a) * r;
        const s = this.input.magicMode > 0 ? 1 : -1;
        {
          const ea = this.sparkles.a;
          ea[0] = mx;
          ea[1] = my;
          ea[2] = -Math.cos(a) * 1.5 * s;
          ea[3] = -Math.sin(a) * 1.5 * s;
          ea[4] = 0.7;
          ea[5] = 0.12 + Math.random() * 0.1;
          ea[6] = s > 0 ? 190 : 255;
          ea[7] = s > 0 ? 160 : 170;
          ea[8] = 255;
          this.sparkles.emit();
        }
        {
          const ea = this.sparkles.a;
          ea[0] = this.witchAnim.wandX;
          ea[1] = this.witchAnim.wandY;
          ea[2] = (Math.random() - 0.5) * 1.5;
          ea[3] = (Math.random() - 0.5) * 1.5;
          ea[4] = 0.5;
          ea[5] = 0.1;
          ea[6] = 255;
          ea[7] = 230;
          ea[8] = 140;
          this.sparkles.emit();
        }
      }
      if (w.levitating) {
        {
          const ea = this.sparkles.a;
          ea[0] = this.witchAnim.footX + (Math.random() - 0.5) * 0.4;
          ea[1] = this.witchAnim.footY + (Math.random() - 0.5) * 0.4;
          ea[2] = -w.upx * 2;
          ea[3] = -w.upy * 2;
          ea[4] = 0.6;
          ea[5] = 0.12;
          ea[6] = 180;
          ea[7] = 220;
          ea[8] = 255;
          this.sparkles.emit();
        }
      }
    }
    // a skid: puffs of dust (or spray) kicked forward from her feet while she brakes
    if (w.skidding && w.onGround) {
      this.skidTimer += dt;
      while (this.skidTimer > 0.03) {
        this.skidTimer -= 0.03;
        this.skidPuff();
        this.skidPuff();
      }
    } else {
      this.skidTimer = 0.031; // the first puff comes with the first skid frame
    }
    // water: splashes on entry/exit, bubbles while diving, drips after getting out
    if (w.splashEvent !== 0) {
      const into = w.splashEvent > 0;
      w.splashEvent = 0;
      sfx.a[0] = w.x;
      sfx.a[1] = w.y;
      sfx.a[2] = 1;
      sfx.push(into ? Sfx.SplashIn : Sfx.SplashOut);
      for (let k = 0; k < 26; k++) {
        const a = (Math.random() - 0.5) * 2.2;
        const sp = 2 + Math.random() * 3;
        const ea = this.sparkles.a;
        ea[0] = w.x - w.upx * 0.3;
        ea[1] = w.y - w.upy * 0.3;
        ea[2] = (w.upx * Math.cos(a) - w.upy * Math.sin(a)) * sp;
        ea[3] = (w.upy * Math.cos(a) + w.upx * Math.sin(a)) * sp;
        ea[4] = 0.7;
        ea[5] = 0.11;
        ea[6] = 200;
        ea[7] = 235;
        ea[8] = 255;
        this.sparkles.emit();
      }
      if (this.physics.oceans.length > 0) this.ripples.spawn(w.x, w.y, into ? 0.14 : 0.08);
      if (into) {
        const ps = this.systemAt(w.x, w.y);
        ps.splashSpeed = 2.5;
        ps.splashRadius = 3;
        ps.requestSplash(w.x, w.y);
      }
    }
    if (w.swimming && (w.diving > 0 || w.wet > 0.95) && Math.random() < dt * 14) {
      const ea = this.sparkles.a;
      ea[0] = w.x + (Math.random() - 0.5) * 0.4 + w.upx * 0.5;
      ea[1] = w.y + (Math.random() - 0.5) * 0.4 + w.upy * 0.5;
      ea[2] = w.upx * 1.6;
      ea[3] = w.upy * 1.6;
      ea[4] = 1.0;
      ea[5] = 0.07 + Math.random() * 0.05;
      ea[6] = 170;
      ea[7] = 225;
      ea[8] = 255;
      this.sparkles.emit();
    }
    if (!w.swimming && w.dryTime < 1.6 && Math.random() < dt * 10) {
      const ea = this.sparkles.a;
      ea[0] = w.x + (Math.random() - 0.5) * 0.5 + w.upx * 0.35;
      ea[1] = w.y + (Math.random() - 0.5) * 0.5 + w.upy * 0.35;
      ea[2] = -w.upx * 1.2;
      ea[3] = -w.upy * 1.2;
      ea[4] = 0.5;
      ea[5] = 0.06;
      ea[6] = 160;
      ea[7] = 210;
      ea[8] = 255;
      this.sparkles.emit();
    }
    this.sparkles.update();

    // waterfall mist at the plunge pool
    this.mistTimer += dt;
    const mx = this.level.mist[0], my = this.level.mist[1];
    while (this.mistTimer > 0.05) {
      this.mistTimer -= 0.05;
      const a = Math.random() * 6.283;
      {
        const ea = this.mist.a;
        ea[0] = mx + Math.cos(a) * 1.2;
        ea[1] = my + Math.sin(a) * 0.8;
        ea[2] = Math.cos(a) * 0.6;
        ea[3] = Math.sin(a) * 0.6 + 0.2;
        ea[4] = 2.2;
        ea[5] = 0.6 + Math.random() * 0.5;
        ea[6] = 200;
        ea[7] = 225;
        ea[8] = 255;
        this.mist.emit();
      }
    }
    this.mist.update();
    this.smoke.update();

    // ripples on the analytic ocean from moving floating bodies
    this.ripples.update();
    this.rippleTimer += dt;
    if (this.rippleTimer > 0.25 && this.physics.oceans.length > 0) {
      this.rippleTimer = 0;
      const oc = this.physics.oceans[0];
      const dyn = this.physics.dynamics;
      const xf = this.physics.xf;
      for (let i = 0; i < dyn.length; i++) {
        const rec = dyn[i];
        if (rec.buoyant.length === 0 || !rec.awake || rec.kind !== BodyKind.Dynamic) continue;
        const o = 4 * rec.index;
        const dx = xf[o] - oc.cx, dy = xf[o + 1] - oc.cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (Math.abs(d - oc.radius) < 0.6 && Math.random() < 0.35) this.ripples.spawn(xf[o], xf[o + 1], 0.06);
      }
      const dx = w.x - oc.cx, dy = w.y - oc.cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (Math.abs(d - oc.radius) < 1 && (w.vx * w.vx + w.vy * w.vy) > 1) this.ripples.spawn(w.x, w.y, 0.08);
    }
  }

  /** one puff from her feet, coloured by the ground (constant numbers: no garbage) */
  private skidPuff(): void {
    const w = this.witch;
    const m = w.walkSpeed >= 0 ? 1 : -1;
    const tx = w.upy * m, ty = -w.upx * m; // along her motion
    const fx = this.witchAnim.footX + tx * 0.25, fy = this.witchAnim.footY + ty * 0.25;
    const surf = this.sound.surface();
    const sp = 1.2 + Math.random() * 1.6, up = 0.4 + Math.random() * 1.2;
    if (surf === Surface.Water || surf === Surface.Foam) {
      // spray: droplets thrown forward and up
      for (let k = 0; k < 3; k++) {
        const ea = this.sparkles.a;
        ea[0] = fx + (Math.random() - 0.5) * 0.3;
        ea[1] = fy + (Math.random() - 0.5) * 0.3;
        ea[2] = tx * sp * 1.3 + w.upx * (up + 1.5);
        ea[3] = ty * sp * 1.3 + w.upy * (up + 1.5);
        ea[4] = 0.5;
        ea[5] = 0.08;
        ea[6] = 200;
        ea[7] = 235;
        ea[8] = 255;
        this.sparkles.emit();
      }
      return;
    }
    let r = 205, g = 195, bl = 185;
    if (surf === Surface.Sand) { r = 230; g = 205; bl = 150; }
    else if (surf === Surface.Mud) { r = 120; g = 86; bl = 56; }
    else if (surf === Surface.Grass || surf === Surface.Leaves) { r = 175; g = 165; bl = 115; }
    else if (surf === Surface.Fruit) { r = 255; g = 200; bl = 130; }
    else if (surf === Surface.Gum) { r = 255; g = 160; bl = 210; }
    else if (surf === Surface.Tile || surf === Surface.Candy || surf === Surface.Metal) { r = 235; g = 235; bl = 245; }
    const ea = this.smoke.a;
    ea[0] = fx;
    ea[1] = fy;
    ea[2] = tx * sp + w.upx * up;
    ea[3] = ty * sp + w.upy * up;
    ea[4] = 0.45 + Math.random() * 0.25;
    ea[5] = 0.26 + Math.random() * 0.18;
    ea[6] = r;
    ea[7] = g;
    ea[8] = bl;
    this.smoke.emit();
  }

  private drawWorld(b: SpriteBatch): void {
    const casting = this.input.magicMode !== 0;
    // lantern glows
    const xf = this.physics.xf;
    const lanterns = this.level.lanterns;
    for (let i = 0; i < lanterns.length; i++) {
      const o = 4 * lanterns[i].index;
      const q = b.args(SpriteMode.Glow, 255, 190, 90, 200);
      q[0] = xf[o];
      q[1] = xf[o + 1];
      q[2] = q[3] = 2.2;
      q[4] = 0;
      b.centred();
    }
    this.weather.renderClouds(b);
    this.peak.render(b);
    this.weather.render(b, this.renderer.atlas);
    this.volcano.render(b, this.renderer.atlas);
    this.east.render(b);
    this.witchAnim.draw(b, this.renderer.atlas, this.witch, this.mouseWorld, casting);
    if (casting) {
      const q = b.args(SpriteMode.Glow, 255, 220, 140, 255);
      q[0] = this.witchAnim.wandX;
      q[1] = this.witchAnim.wandY;
      q[2] = q[3] = 0.6;
      q[4] = 0;
      b.centred();
    }
    // launch points: the tomato's stalk tip and the spot below it on the orange, and springboards
    const marks = this.level.launchMarkers;
    for (let i = 0; i < marks.length; i++) {
      const q = b.args(SpriteMode.Sparkle, 255, 200, 255, 170);
      q[0] = marks[i][0];
      q[1] = marks[i][1];
      q[2] = q[3] = 0.45 + 0.12 * Math.sin(this.time * 4 + i);
      q[4] = this.time * 0.7 + i;
      b.centred();
    }
    const pads = this.level.pads;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      const q = b.args(SpriteMode.Glow, 255, 110, 190, 150);
      const lift = 0.3 + 0.25 * p.bounce;
      q[0] = p.x + p.upx * lift;
      q[1] = p.y + p.upy * lift;
      q[2] = q[3] = 1.1 + 0.15 * Math.sin(this.time * 3 + i);
      q[4] = 0;
      b.centred();
    }
    // lever marker near the dam
    const lv = this.level.dam.lever;
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 3);
    const q = b.args(SpriteMode.Sparkle, 255, 230, 120, 200);
    q[0] = lv[0];
    q[1] = lv[1];
    q[2] = q[3] = 0.5 + pulse * 0.1;
    q[4] = this.time;
    b.centred();
  }

  private drawOverlay(b: SpriteBatch): void {
    // jelly faces go on top of the jelly composite
    this.jellies.render(b, this.renderer.atlas);
    this.mist.draw(b, this.renderer.timeRef, SpriteMode.Mist);
    this.smoke.draw(b, this.renderer.timeRef, SpriteMode.Mist);
    // gum strands over the fluid pass, then the soap bubbles
    this.gum.render(b);
    this.bubble.render(b);
    this.lab.renderGas(b);
    this.atelier.render(b);
    if (this.renderer.showDebug) this.drawFields(b);
    this.sparkles.draw(b, this.renderer.timeRef);
    if (this.input.mouseInside) {
      const mode = this.input.magicMode;
      const r = this.attractor.radius;
      const q = b.args(SpriteMode.Glow, mode < 0 ? 255 : 150, mode < 0 ? 120 : 140, 255, mode === 0 ? 25 : 70);
      q[0] = this.mouseWorld[0];
      q[1] = this.mouseWorld[1];
      q[2] = q[3] = r;
      q[4] = 0;
      b.centred();
    }
  }

  /** debug overlay: the wind cones and the inhale sink (dashed outlines while active) */
  private drawFields(b: SpriteBatch): void {
    this.bubble.drawDebug(b);
    this.gum.drawDebug(b);
    this.peak.drawDebug(b);
    this.east.drawDebug(b);
    // the mud wallow's brim
    const wi = this.level.weather, wp = wi.planet;
    for (let i = 0; i <= 16; i++) {
      const t = wi.mudAngle - wi.mudHalf + (2 * wi.mudHalf * i) / 16;
      const q = b.args(SpriteMode.Glow, 200, 140, 80, 200);
      q[0] = wp.cx + Math.cos(t) * wi.mudLevel;
      q[1] = wp.cy + Math.sin(t) * wi.mudLevel;
      q[2] = q[3] = 0.1;
      q[4] = 0;
      b.centred();
    }
    const field = this.physics.field;
    const W = field.winds;
    for (let k = 0; k < field.windCount; k++) {
      const o = k * WIND_STRIDE;
      const on = W[o + Wind.ON];
      const x = W[o + Wind.X], y = W[o + Wind.Y], range = W[o + Wind.RANGE];
      const sink = W[o + Wind.SPEED] < 0;
      const alpha = (60 + 180 * on) | 0;
      const r = sink ? 120 : 140, g = sink ? 200 : 230, bl = 255;
      const a0 = Math.atan2(W[o + Wind.DY], W[o + Wind.DX]);
      const half = sink ? Math.PI : Math.acos(W[o + Wind.COS]);
      // edges of the cone and its arc, as dots
      const n = 28;
      for (let i = 0; i <= n; i++) {
        const a = a0 - half + (2 * half * i) / n;
        const q = b.args(SpriteMode.Glow, r, g, bl, alpha);
        q[0] = x + Math.cos(a) * range;
        q[1] = y + Math.sin(a) * range;
        q[2] = q[3] = 0.12;
        q[4] = 0;
        b.centred();
      }
      if (!sink) {
        for (let side = -1; side <= 1; side += 2) {
          for (let i = 1; i < 10; i++) {
            const a = a0 + side * half;
            const q = b.args(SpriteMode.Glow, r, g, bl, alpha);
            q[0] = x + Math.cos(a) * range * (i / 10);
            q[1] = y + Math.sin(a) * range * (i / 10);
            q[2] = q[3] = 0.1;
            q[4] = 0;
            b.centred();
          }
        }
      }
      const q = b.args(SpriteMode.Glow, 255, 255, 255, alpha);
      q[0] = x;
      q[1] = y;
      q[2] = q[3] = 0.3;
      q[4] = 0;
      b.centred();
    }
  }

  get warps() {
    return WARPS;
  }
}
