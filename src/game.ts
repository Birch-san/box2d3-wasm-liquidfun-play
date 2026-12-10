// Ties physics, level, character, camera, renderer and HUD together, and drives them from the
// fixed-step frame loop. The step and render paths allocate (almost) nothing in steady state: the
// physics calls go through box2d3-wasm's zero-garbage helpers (README.md, "No GC in the frame loop").
import type { LoadedBox2D } from './physics/box2d';
import type { TaskSystem } from 'box2d3-wasm';
import { Physics } from './physics/physics';
import { Particles } from './physics/particles';
import { Witch, type CharacterInput } from './physics/character';
import { buildLevel, type Level } from './level/build';
import { LEVEL, WARPS, type PlanetName } from './level/level';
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
import { BodyKind } from './physics/physics';

const FLUID_SCALE = { low: 0.35, medium: 0.45, high: 0.5, ultra: 0.7 } as const;

export class Game {
  readonly physics: Physics;
  readonly particles: Particles;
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
  readonly ripples = new Ripples();
  readonly witchAnim = new WitchAnimator();
  readonly taskSystem: TaskSystem | null;

  time = 0;
  private readonly view: View = { x: 0, y: 0, angle: 0, height: 18, time: 0 };
  private readonly mouseWorld = new Float64Array(2);
  private readonly attractor: Attractor = { x: 0, y: 0, mode: 0, radius: 3.2, strength: 55 };
  private readonly charInput: CharacterInput = { throttle: 0, jumpPressed: false, jumpHeld: false, poundPressed: false };
  private readonly drawWorldBound: (b: SpriteBatch) => void;
  private readonly drawOverlayBound: (b: SpriteBatch) => void;
  private rippleTimer = 0;
  private mistTimer = 0;
  private sparkleTimer = 0;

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
    const maxCount = Math.round((B.escher + B.dam + B.beachSand + B.surf + B.honey + B.spare) * scale
      + B.paintRate * B.paintLifetime * 2.2 + B.burst * 8 + jellyParticles);
    const dt = 1 / settings.physicsHz;
    this.particles = new Particles(this.physics, LEVEL.particleRadius, maxCount, dt);
    this.level = buildLevel(this.physics, this.particles, scale);

    const spawn = this.level.planets[LEVEL.spawn.planet as PlanetName];
    const sr = spawn.surface(LEVEL.spawn.angle) + 1.2;
    this.witch = new Witch(this.physics, spawn.cx + Math.cos(LEVEL.spawn.angle) * sr, spawn.cy + Math.sin(LEVEL.spawn.angle) * sr);
    this.jellies = new Jellies(this.physics, this.level.jellies);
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
    this.renderer = new Renderer(canvas, this.level, this.physics, this.particles, images, FLUID_SCALE[settings.quality], settings.maxDpr);
    this.renderer.showDebug = settings.debug;
    this.witchAnim.skin = settings.skin;
    this.drawWorldBound = (b) => this.drawWorld(b);
    this.drawOverlayBound = (b) => this.drawOverlay(b);
    this.hud = new Hud(hudRoot, this);
    this.input.bindTouchButtons(...this.hud.touchButtons());

    this.loop = new FrameLoop({
      step: () => this.step(),
      render: (steps) => this.render(steps),
    });
    this.loop.setPhysicsHz(settings.physicsHz);
    this.loop.capHz = settings.fpsCap;
    this.loop.maxSteps = settings.maxSteps;
    this.particles.refreshViews();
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
      this.particles.requestBurst(this.mouseWorld[0], this.mouseWorld[1], LEVEL.budget.burst);
    }
    if (input.useQueued) {
      input.useQueued = false;
      const lv = this.level.dam.lever;
      const dx = this.witch.x - lv[0], dy = this.witch.y - lv[1];
      if (dx * dx + dy * dy < 3.5 * 3.5) this.toggleDam();
    }
    if (input.resetQueued) {
      input.resetQueued = false;
      this.resetDam();
    }
    this.updateDam();

    const ci = this.charInput;
    ci.throttle = input.throttle;
    ci.jumpPressed = input.jumpQueued;
    ci.jumpHeld = input.jumpHeld;
    ci.poundPressed = input.poundQueued;
    this.checkPads();
    input.jumpQueued = false;
    input.poundQueued = false;
    this.witch.update(ci);
    if (this.witch.poundLanded) this.poundImpact();

    // swimming probe around the witch for the particle pass
    physics.field.probe[0] = this.witch.x;
    physics.field.probe[1] = this.witch.y;
    physics.field.probe[2] = 0.7 * 0.7;
    physics.focusX = this.witch.x;
    physics.focusY = this.witch.y;
    physics.preStep();
    this.particles.preStep(this.attractor);
    this.jellies.update(this.witch);
    physics.step(dt);
    physics.postStep();
    this.witch.sync();

    const k = 0.05;
    this.stepMsAvg += (physics.stats.stepMs - this.stepMsAvg) * k;
    this.gravityMsAvg += (physics.field.particlePassMs - this.gravityMsAvg) * k;
    this.particleMsAvg += (performance.now() - t0 - this.particleMsAvg) * k;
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

  private poundImpact(): void {
    const w = this.witch;
    w.poundLanded = false;
    const fx = w.x - w.upx * 0.87, fy = w.y - w.upy * 0.87;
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
    this.particles.splashSpeed = 7;
    this.particles.requestSplash(fx, fy);
    this.jellies.shove(fx, fy, 3.5);
  }

  // ------------------------------------------------------------------ dam
  toggleDam(): void {
    const dam = this.level.dam;
    if (dam.state === 0 || dam.state === 3) {
      dam.state = 1;
      dam.t = 0;
    } else if (dam.state === 2) {
      dam.state = 3;
      dam.t = 0;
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
    dam.group = this.particles.createGroup(dam.fill, {
      flags: this.particles.flags.b2_waterParticle, color: [30, 110, 255], material: 255, canBeEmpty: true,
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
    if (input.wheel !== 0) {
      this.camera.userZoom = Math.min(2.5, Math.max(0.5, this.camera.userZoom * Math.pow(1.1, input.wheel)));
      input.wheel = 0;
    }
    if (steps > 0) this.particles.refreshViews();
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

    this.witchAnim.update(w);
    this.jellies.animate(w, this.sparkles);
    this.effects();
    this.renderer.uploadParticles();
    this.renderer.render(v, this.drawWorldBound, this.drawOverlayBound, this.ripples.data);

    // heap growth watch (should stay at 0 after the reservation)
    const heap = this.physics.mem.heapBytes();
    if (heap !== this.lastHeapBytes) {
      this.heapGrowths++;
      this.lastHeapBytes = heap;
    }
    this.frames++;
    this.frameMs += (performance.now() - t0 - this.frameMs) * 0.05;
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
    // water: splashes on entry/exit, bubbles while diving, drips after getting out
    if (w.splashEvent !== 0) {
      const into = w.splashEvent > 0;
      w.splashEvent = 0;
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
        this.particles.splashSpeed = 2.5;
        this.particles.requestSplash(w.x, w.y);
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

  get warps() {
    return WARPS;
  }
}
