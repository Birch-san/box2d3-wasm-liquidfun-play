// A particle system (LiquidFun for Box2D v3). Each planet (region) has its own system: particles of
// one system interact with each other and with every body, but not with other systems' particles, so
// a region whose system is far outside the camera's view is paused (b2ParticleSystem_SetPaused) and
// its field pass and rendering are skipped. Different behaviour comes from per-particle flags; the
// material code in the colour alpha byte (see materials.ts) drives gravity tweaks and rendering.
//
// The particle buffers are read in place: b2ParticleSystem_GetBufferOffsets reports their byte offsets
// in wasm memory after every step and after creating particles (both can move them, and the step
// re-sorts the particles), and the code indexes the long-lived heap views of Physics.mem with them, so
// no typed array view object is created per step.
import type { b2ParticleGroupId, b2ParticleSystemId } from 'liquidfun3-wasm';
import type { Physics } from './physics';
import { clock, rng } from '../math';
import type { Attractor } from './gravity';
import { Sfx, sfx } from '../audio/events';

export interface Emitter {
  x: number;
  y: number;
  /** unit direction */
  dx: number;
  dy: number;
  speed: number;
  /** particles per second */
  rate: number;
  width: number;
  lifetime: number;
  r: number;
  g: number;
  b: number;
  material: number;
  flags: number;
  enabled: boolean;
  acc: number;
}

export interface GroupOptions {
  flags: number;
  groupFlags?: number;
  color: [number, number, number];
  material: number;
  lifetime?: number;
  strength?: number;
  /** initial velocity (a gum blob thrown at a ceiling sticks when it arrives) */
  vx?: number;
  vy?: number;
  /** per particle colour jitter (sand grains), +- this much per channel */
  jitter?: number;
  canBeEmpty?: boolean;
}

export interface SystemOptions {
  name: string;
  radius: number;
  maxCount: number;
  /** step dt (for the iteration count) */
  dt: number;
  /** region (centre and radius) for pausing when far outside the view */
  cx: number;
  cy: number;
  regionRadius: number;
  destroyByAge?: boolean;
  viscousStrength?: number;
  surfaceTension?: number;
  pressureStrength?: number;
  repulsiveStrength?: number;
  staticPressureStrength?: number;
  dampingStrength?: number;
  density?: number;
  /** gum: bond stiffness, break stretch, plasticity (1/s); adhesion (m/s^2 per touching particle) */
  gumStrength?: number;
  gumBreakStretch?: number;
  gumPlasticity?: number;
  adhesionStrength?: number;
  /** the materials showcase: rubber (elastic), spring nets, gravel and snow (powder), paint mixing */
  elasticStrength?: number;
  springStrength?: number;
  powderStrength?: number;
  colorMixingStrength?: number;
  ejectionStrength?: number;
}

export class Particles {
  readonly name: string;
  readonly systemId: b2ParticleSystemId;
  /** the region this system lives in: paused when it is far outside the camera's view */
  readonly cx: number;
  readonly cy: number;
  readonly regionRadius: number;
  paused = false;
  /** seconds the region has been out of view */
  hiddenTime = 0;
  /**
   * called after each step with the buffers (and the step's contacts) fresh: per region behaviour
   * (lava and water, rain splashes). Contacts are read after the step: creating particles before the
   * next one invalidates them.
   */
  onStep: (() => void) | null = null;
  /** called when the system is unpaused (lifetimes aged while it was paused: emitters refill) */
  onResume: (() => void) | null = null;
  /** int32 output of GetBufferOffsets: byte offsets of the other buffers (contacts, flags...) */
  offsetsIndex = 0;
  readonly radius: number;
  readonly maxCount: number;
  readonly stride: number;

  // where the current state is in wasm memory (refreshed after each step / creation): float32 indices
  // into Physics.mem.f32 for positions, velocities and weights, a byte index into Physics.mem.u8 for
  // the colours
  positions = 0;
  velocities = 0;
  colors = 0;
  weights = 0;
  count = 0;
  /** int32 index of the gum bonds (5 words each: a, b, flags, strength, rest length bits) and their count */
  gumBonds = 0;
  gumBondCount = 0;
  /**
   * with trackLifetimes: the int32 index of the expiration times (> 0: the particle has a lifetime), so a
   * scan can give stray particles a lifetime once; and the spring pairs (5 words each, as the gum bonds)
   */
  trackLifetimes = false;
  expirations = 0;
  pairs = 0;
  pairCount = 0;

  readonly emitters: Emitter[] = [];
  /** int32 output block of b2ParticleSystem_GetBufferOffsets (malloc'ed once) */
  private readonly offsets: number;
  readonly slot;
  private readonly bufferFlag;
  private readonly random = rng(7);
  private burstX = 0;
  private burstY = 0;
  private burstPending = 0;
  /**
   * conjured (burst) particles still alive, estimated: added per burst, decaying with their mean
   * lifetime (13 s). The water stream (held F / the wand's water mode) stops at a budget
   */
  readonly conjured = new Float64Array(1);
  readonly flags;
  createdTotal = 0;
  /**
   * what the wand's water spell conjures in this system (the atelier sprays paint): colour bytes, the
   * material code and the flags (-1: water | tensile)
   */
  readonly burstStyle = new Float64Array([70, 170, 255, 255, -1]);
  /** conjured bursts and streams are this many times the usual size here */
  burstScale = 1;

  constructor(private readonly physics: Physics, o: SystemOptions) {
    const b2 = physics.b2;
    const radius = o.radius, maxCount = o.maxCount;
    this.name = o.name;
    this.cx = o.cx;
    this.cy = o.cy;
    this.regionRadius = o.regionRadius;
    this.flags = b2.b2ParticleFlag;
    const def = b2.b2DefaultParticleSystemDef();
    def.radius = radius;
    def.maxCount = maxCount;
    def.gravityScale = 0;
    def.density = o.density ?? 1.2;
    def.dampingStrength = o.dampingStrength ?? 0.6;
    def.pressureStrength = o.pressureStrength ?? 0.06;
    def.viscousStrength = o.viscousStrength ?? 0.6;
    def.powderStrength = o.powderStrength ?? 0.45;
    def.elasticStrength = o.elasticStrength ?? 0.35;
    def.springStrength = o.springStrength ?? 0.3;
    def.surfaceTensionPressureStrength = o.surfaceTension ?? 0.15;
    def.surfaceTensionNormalStrength = o.surfaceTension ?? 0.15;
    def.repulsiveStrength = o.repulsiveStrength ?? 1;
    def.staticPressureStrength = o.staticPressureStrength ?? 0.2;
    def.colorMixingStrength = o.colorMixingStrength ?? 0.15;
    def.ejectionStrength = o.ejectionStrength ?? 0.5;
    def.destroyByAge = o.destroyByAge ?? false;
    def.lifetimeGranularity = 1 / 30;
    if (o.gumStrength !== undefined) def.gumStrength = o.gumStrength;
    if (o.gumBreakStretch !== undefined) def.gumBreakStretch = o.gumBreakStretch;
    if (o.gumPlasticity !== undefined) def.gumPlasticity = o.gumPlasticity;
    if (o.adhesionStrength !== undefined) def.adhesionStrength = o.adhesionStrength;
    def.iterationCount = b2.b2CalculateParticleIterations(10, radius, o.dt);
    this.systemId = b2.b2CreateParticleSystem(physics.worldId, def);
    def.delete();
    this.radius = radius;
    this.maxCount = maxCount;
    this.stride = 0.75 * 2 * radius;

    this.slot = b2.b2ParticleBufferSlot;
    this.bufferFlag = b2.b2ParticleBufferFlag;
    this.offsets = b2._malloc(4 * this.slot.slotCount);
    physics.mem.refresh();
  }

  /**
   * b2ParticleSystem_GetBufferOffsets: the particle count and the offsets of the buffers, colours
   * included (allocated on first use). With mutableVelocities the velocities are reported as
   * b2ParticleSystem_GetMutableVelocities does (invalidating the cached group aggregates).
   */
  private readBuffers(mutableVelocities: boolean): void {
    const F = this.bufferFlag;
    const count = this.physics.b2.b2ParticleSystem_GetBufferOffsets(this.systemId, this.offsets,
      (mutableVelocities ? F.requestColors | F.mutableVelocities : F.requestColors) | (this.trackLifetimes ? F.requestExpirationTimes : 0));
    const mem = this.physics.mem;
    mem.refresh();
    const i32 = mem.i32, o = this.offsets >> 2, S = this.slot;
    this.offsetsIndex = o;
    this.count = count;
    this.positions = i32[o + S.positions] >> 2;
    this.velocities = i32[o + S.velocities] >> 2;
    this.colors = i32[o + S.colors];
    this.weights = i32[o + S.weights] >> 2;
    this.gumBonds = i32[o + S.gumBonds] >> 2;
    this.gumBondCount = i32[o + S.gumBondCount];
    this.expirations = i32[o + S.expirationTimes] >> 2;
    this.pairs = i32[o + S.pairs] >> 2;
    this.pairCount = i32[o + S.pairCount];
  }

  get iterationCount(): number {
    return this.physics.b2.b2ParticleSystem_GetIterationCount(this.systemId);
  }

  /** a particle group at explicit world positions (interleaved x, y) */
  createGroup(points: Float32Array, o: GroupOptions): b2ParticleGroupId | null {
    if (points.length === 0) return null;
    const b2 = this.physics.b2;
    const before = b2.b2ParticleSystem_GetParticleCount(this.systemId);
    const room = this.maxCount - before;
    if (room <= 0) return null;
    if (points.length / 2 > room) points = points.subarray(0, room * 2);
    const def = b2.b2DefaultParticleGroupDef();
    def.SetPositions(points);
    def.flags = o.flags;
    def.groupFlags = (o.groupFlags ?? 0) | (o.canBeEmpty ? b2.b2ParticleGroupFlag.b2_particleGroupCanBeEmpty : 0);
    def.color.r = o.color[0];
    def.color.g = o.color[1];
    def.color.b = o.color[2];
    def.color.a = o.material;
    if (o.lifetime) def.lifetime = o.lifetime;
    if (o.strength !== undefined) def.strength = o.strength;
    if (o.vx !== undefined || o.vy !== undefined) {
      def.linearVelocity.x = o.vx ?? 0;
      def.linearVelocity.y = o.vy ?? 0;
    }
    const groupId = b2.b2CreateParticleGroup(this.systemId, def);
    def.delete();
    const after = b2.b2ParticleSystem_GetParticleCount(this.systemId);
    this.createdTotal += after - before;
    if (o.jitter) {
      // per grain colour variation, written once: colours travel with the particles
      const colors = b2.b2ParticleSystem_GetColors(this.systemId);
      for (let i = before; i < after; i++) {
        const j = (this.random() * 2 - 1) * o.jitter;
        const k = 1 + (this.random() * 2 - 1) * 0.06;
        colors[4 * i] = Math.max(0, Math.min(255, (o.color[0] + j) * k));
        colors[4 * i + 1] = Math.max(0, Math.min(255, (o.color[1] + j) * k));
        colors[4 * i + 2] = Math.max(0, Math.min(255, (o.color[2] + j * 0.6) * k));
      }
    }
    return groupId;
  }

  addEmitter(e: Omit<Emitter, 'acc'>): Emitter {
    const em = { ...e, acc: 0 };
    this.emitters.push(em);
    return em;
  }

  private splashX = 0;
  private splashY = 0;
  private splashPending = false;
  /** strength of the next splash (m/s at the centre) */
  splashSpeed = 7;

  requestSplash(x: number, y: number): void {
    this.splashX = x;
    this.splashY = y;
    this.splashPending = true;
  }

  requestBurst(x: number, y: number, n: number): void {
    n = Math.round(n * this.burstScale);
    this.conjured[0] += n;
    this.burstX = x;
    this.burstY = y;
    this.burstPending += n;
  }

  /** emitOne() arguments: x, y, vx, vy, r, g, b, material, flags, lifetime (no boxed doubles) */
  private readonly ea = new Float64Array(10);

  private emitOne(): boolean {
    const ea = this.ea;
    // b2ParticleSystem_CreateParticleFrom: x, y, vx, vy, flags, colour bytes r, g, b, a (the material
    // code) as one little endian word, lifetime; through the argument block in wasm memory
    const r = this.physics.r;
    r[0] = ea[0];
    r[1] = ea[1];
    r[2] = ea[2];
    r[3] = ea[3];
    r[4] = ea[8];
    r[5] = ((ea[4] & 255) | ((ea[5] & 255) << 8) | ((ea[6] & 255) << 16) | ((ea[7] & 255) << 24)) >>> 0;
    r[6] = ea[9];
    const index = this.physics.b2.b2ParticleSystem_CreateParticleFrom(this.systemId, this.physics.mem.args);
    if (index >= 0) this.createdTotal++;
    return index >= 0;
  }

  /** pause (far outside the view) or resume; resuming lets the region refill what aged away */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.physics.b2.b2ParticleSystem_SetPaused(this.systemId, paused);
    if (!paused) {
      this.readBuffers(false);
      if (this.onResume) this.onResume();
    }
  }

  /** before each step: emitters, bursts, then the gravity pass over fresh views */
  preStep(mouse: Attractor): void {
    if (this.paused) return;
    const dt = clock[1];
    const b2 = this.physics.b2;
    const id = this.systemId;
    const headroom = this.maxCount - 64;
    let count = b2.b2ParticleSystem_GetParticleCount(id);
    for (let k = 0; k < this.emitters.length; k++) {
      const e = this.emitters[k];
      if (!e.enabled) continue;
      e.acc += e.rate * dt;
      while (e.acc >= 1) {
        e.acc -= 1;
        if (count >= headroom) continue;
        // Math.random rather than the seeded closure: a non-inlined closure returning a double boxes it
        const side = (Math.random() - 0.5) * e.width;
        const jitter = (Math.random() - 0.5) * 0.3;
        const ex = e.x - e.dy * side, ey = e.y + e.dx * side;
        const sp = e.speed * (1 + jitter * 0.2);
        const ea = this.ea;
        ea[0] = ex;
        ea[1] = ey;
        ea[2] = e.dx * sp - e.dy * jitter;
        ea[3] = e.dy * sp + e.dx * jitter;
        ea[4] = e.r;
        ea[5] = e.g;
        ea[6] = e.b;
        ea[7] = e.material;
        ea[8] = e.flags;
        ea[9] = e.lifetime;
        if (this.emitOne()) count++;
      }
    }
    this.conjured[0] -= this.conjured[0] * dt / 13;
    if (this.burstPending > 0) {
      const n = this.burstPending;
      this.burstPending = 0;
      const bs = this.burstStyle;
      const flags = bs[4] >= 0 ? bs[4] : this.flags.b2_waterParticle | this.flags.b2_tensileParticle;
      for (let i = 0; i < n && count < headroom; i++) {
        const a = Math.random() * 6.283185307;
        const rr = Math.sqrt(Math.random()) * 0.9;
        const ea = this.ea;
        ea[0] = this.burstX + Math.cos(a) * rr;
        ea[1] = this.burstY + Math.sin(a) * rr;
        ea[2] = 0;
        ea[3] = 0;
        ea[4] = bs[0];
        ea[5] = bs[1];
        ea[6] = bs[2];
        ea[7] = bs[3];
        ea[8] = flags;
        ea[9] = 10 + Math.random() * 6;
        if (this.emitOne()) count++;
      }
    }
    // fresh offsets: the previous step (and any creation above) can have moved the buffers; the
    // velocities are written by the gravity pass (mutable)
    this.readBuffers(true);
    const mem = this.physics.mem;
    this.physics.field.applyToParticles(mem.f32, this.positions, this.velocities, mem.u8, this.colors, this.count, mouse, this.weights);
    if (this.splashPending) {
      this.splashPending = false;
      this.physics.field.splash(mem.f32, this.positions, this.velocities, this.count, this.splashX, this.splashY, this.splashRadius, this.splashSpeed);
    }
  }

  /** raise splash sounds from particles hitting bodies (every few steps; off for the waterfall) */
  splashSounds = false;
  private splashTick = 0;

  /** after each step: fresh offsets, the region's contact hook, the splash sounds */
  postStep(): void {
    if (this.paused) return;
    const listen = this.splashSounds && (++this.splashTick & 3) === 0;
    if (!this.onStep && !listen) return;
    this.readBuffers(false);
    if (this.onStep) this.onStep();
    if (listen) this.impactScan();
  }

  /**
   * particles moving fast into a body (a crate dropped in the water, Mizuha's belly flop, a boat
   * bumping the surf): a sample of the step's particle-body contacts; one sound event with the mean
   * position and the count as strength
   */
  private impactScan(): void {
    const mem = this.physics.mem;
    const i32 = mem.i32, f32 = mem.f32;
    const o = this.offsetsIndex, S = this.slot;
    const bodyContacts = i32[o + S.bodyContacts] >> 2;
    const count = i32[o + S.bodyContactCount];
    if (count === 0) return;
    const BW = this.physics.b2.B2_PARTICLE_BODY_CONTACT_WORDS;
    const n = this.count;
    const stride = count > 256 ? (count / 128) | 0 : 1;
    let hits = 0, sx = 0, sy = 0;
    for (let c = 0; c < count; c += stride) {
      const k = bodyContacts + c * BW;
      const p = i32[k];
      if (p >= n) continue;
      // the normal points from the particle into the shape: moving fast into it
      const vx = f32[this.velocities + 2 * p], vy = f32[this.velocities + 2 * p + 1];
      const vn = vx * f32[k + 4] + vy * f32[k + 5];
      if (vn < 4) continue;
      hits++;
      sx += f32[this.positions + 2 * p];
      sy += f32[this.positions + 2 * p + 1];
    }
    if (hits < 3) return;
    sfx.a[0] = sx / hits;
    sfx.a[1] = sy / hits;
    sfx.a[2] = (hits * stride) / 40;
    sfx.push(Sfx.Splash);
  }

  /** radius of the next splash */
  splashRadius = 3;

  /** after the last step of a frame: buffer offsets for rendering */
  refreshViews(): void {
    if (!this.paused) this.readBuffers(false);
  }

  /** is (x, y) inside this system's region (plus a margin)? */
  contains(x: number, y: number, margin: number): boolean {
    const dx = x - this.cx, dy = y - this.cy, r = this.regionRadius + margin;
    return dx * dx + dy * dy < r * r;
  }

  /** emit one particle: arguments in emitArgs (x, y, vx, vy, r, g, b, material, flags, lifetime) */
  get emitArgs(): Float64Array {
    return this.ea;
  }

  /** emit one particle from emitArgs; false when the system is full */
  emit(): boolean {
    if (this.count >= this.maxCount - 8) return false;
    const ok = this.emitOne();
    if (ok) this.count++;
    return ok;
  }

  /** grid of points (stride apart) inside a polygon, as interleaved world coordinates */
  fillPolygon(poly: [number, number][], max = Infinity, strideScale = 1): Float32Array {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of poly) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const s = this.stride * strideScale;
    const out: number[] = [];
    for (let y = minY + s * 0.5; y < maxY; y += s) {
      for (let x = minX + s * 0.5; x < maxX; x += s) {
        if (pointInPolygon(x, y, poly)) {
          out.push(x, y);
          if (out.length / 2 >= max) return new Float32Array(out);
        }
      }
    }
    return new Float32Array(out);
  }
}

export function pointInPolygon(x: number, y: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
