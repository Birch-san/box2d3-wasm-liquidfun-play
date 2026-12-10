// The particle system (LiquidFun for Box2D v3): one system holds water, paint, honey, sand and
// jellies so they all interact. Different behaviour comes from per-particle flags; the material code
// in the colour alpha byte (see materials.ts) drives gravity tweaks and rendering.
//
// Zero-copy views are re-fetched after every step and after creating particles (both invalidate
// them). Each fetch returns a new small typed-array wrapper object over wasm memory: this is the
// main unavoidable per-step allocation of the particle path (5 per step + 4 per frame).
import type { b2ParticleDef, b2ParticleGroupId, b2ParticleSystemId, b2Vec2, b2ParticleColor } from 'box2d3-wasm';
import type { Physics } from './physics';
import { clock, rng } from '../math';
import { handlePtr } from './wasmMemory';
import type { Attractor } from './gravity';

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
  /** per particle colour jitter (sand grains), +- this much per channel */
  jitter?: number;
  canBeEmpty?: boolean;
}

export class Particles {
  readonly systemId: b2ParticleSystemId;
  readonly radius: number;
  readonly maxCount: number;
  readonly stride: number;

  // views of the current state (refreshed after each step / creation)
  positions: Float32Array = new Float32Array(0);
  velocities: Float32Array = new Float32Array(0);
  colors: Uint8Array = new Uint8Array(0);
  weights: Float32Array = new Float32Array(0);
  count = 0;

  readonly emitters: Emitter[] = [];
  private readonly def: b2ParticleDef;
  private readonly defPos: b2Vec2;
  private readonly defVel: b2Vec2;
  private readonly defColor: b2ParticleColor;
  private readonly random = rng(7);
  private burstX = 0;
  private burstY = 0;
  private burstPending = 0;
  readonly flags;
  createdTotal = 0;

  constructor(private readonly physics: Physics, radius: number, maxCount: number, dt: number) {
    const b2 = physics.b2;
    this.flags = b2.b2ParticleFlag;
    const def = b2.b2DefaultParticleSystemDef();
    def.radius = radius;
    def.maxCount = maxCount;
    def.gravityScale = 0;
    def.density = 1.2;
    def.dampingStrength = 0.6;
    def.pressureStrength = 0.06;
    def.viscousStrength = 0.6;
    def.powderStrength = 0.45;
    def.elasticStrength = 0.35;
    def.springStrength = 0.3;
    def.surfaceTensionPressureStrength = 0.15;
    def.surfaceTensionNormalStrength = 0.15;
    def.colorMixingStrength = 0.15;
    def.ejectionStrength = 0.5;
    def.destroyByAge = false;
    def.lifetimeGranularity = 1 / 30;
    def.iterationCount = b2.b2CalculateParticleIterations(10, radius, dt);
    this.systemId = b2.b2CreateParticleSystem(physics.worldId, def);
    def.delete();
    physics.systemId = this.systemId;
    this.radius = radius;
    this.maxCount = maxCount;
    this.stride = 0.75 * 2 * radius;

    this.def = b2.b2DefaultParticleDef();
    this.defPos = this.def.position;
    this.defVel = this.def.velocity;
    this.defColor = this.def.color;

    // raw access to the particle def in wasm memory: flags (u32) | position | velocity | colour (4 bytes)
    // | lifetime, verified once against the embind setters (see wasmMemory.ts)
    this.iPos = handlePtr(this.defPos) >> 2;
    const f = physics.mem.f32, u = physics.mem.u32, u8 = physics.mem.u8;
    this.defPos.x = 1.5;
    this.defVel.y = -2.5;
    this.defColor.g = 77;
    this.def.lifetime = 4.25;
    this.def.flags = 0x1234;
    const i = this.iPos;
    this.rawDef = i > 0 && f[i] === 1.5 && f[i + 3] === -2.5 && u8[(i + 4) * 4 + 1] === 77 && f[i + 5] === 4.25 && u[i - 1] === 0x1234;
    if (!this.rawDef) console.warn('particle def layout check failed: using the (allocating) embind setters');
  }

  private readonly iPos: number;
  private readonly rawDef: boolean;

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
    this.burstX = x;
    this.burstY = y;
    this.burstPending += n;
  }

  /** emitOne() arguments: x, y, vx, vy, r, g, b, material, flags, lifetime (no boxed doubles) */
  private readonly ea = new Float64Array(10);

  private emitOne(): boolean {
    const ea = this.ea;
    const x = ea[0], y = ea[1], vx = ea[2], vy = ea[3], r = ea[4], g = ea[5], b = ea[6], material = ea[7];
    const flags = ea[8], lifetime = ea[9];
    const def = this.def;
    if (this.rawDef) {
      const mem = this.physics.mem;
      const f = mem.f32, i = this.iPos;
      mem.u32[i - 1] = flags;
      f[i] = x;
      f[i + 1] = y;
      f[i + 2] = vx;
      f[i + 3] = vy;
      const c = (i + 4) * 4;
      mem.u8[c] = r;
      mem.u8[c + 1] = g;
      mem.u8[c + 2] = b;
      mem.u8[c + 3] = material;
      f[i + 5] = lifetime;
    } else {
      const pos = this.defPos, vel = this.defVel, col = this.defColor;
      pos.x = x;
      pos.y = y;
      vel.x = vx;
      vel.y = vy;
      col.r = r;
      col.g = g;
      col.b = b;
      col.a = material;
      def.flags = flags;
      def.lifetime = lifetime;
    }
    const index = this.physics.b2.b2ParticleSystem_CreateParticle(this.systemId, def);
    if (index >= 0) this.createdTotal++;
    return index >= 0;
  }

  /** before each step: emitters, bursts, then the gravity pass over fresh views */
  preStep(mouse: Attractor): void {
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
    if (this.burstPending > 0) {
      const n = this.burstPending;
      this.burstPending = 0;
      const flags = this.flags.b2_waterParticle | this.flags.b2_tensileParticle;
      for (let i = 0; i < n && count < headroom; i++) {
        const a = Math.random() * 6.283185307;
        const rr = Math.sqrt(Math.random()) * 0.9;
        const ea = this.ea;
        ea[0] = this.burstX + Math.cos(a) * rr;
        ea[1] = this.burstY + Math.sin(a) * rr;
        ea[2] = 0;
        ea[3] = 0;
        ea[4] = 70;
        ea[5] = 170;
        ea[6] = 255;
        ea[7] = 255;
        ea[8] = flags;
        ea[9] = 10 + Math.random() * 6;
        if (this.emitOne()) count++;
      }
    }
    // fresh views: the previous step (and any creation above) invalidated the old ones
    this.count = count;
    const positions = b2.b2ParticleSystem_GetPositions(id);
    const velocities = b2.b2ParticleSystem_GetMutableVelocities(id);
    const colors = b2.b2ParticleSystem_GetColors(id);
    this.physics.field.applyToParticles(positions, velocities, colors, count, mouse);
    if (this.splashPending) {
      this.splashPending = false;
      this.physics.field.splash(positions, velocities, count, this.splashX, this.splashY, 3, this.splashSpeed);
    }
  }

  /** after the last step of a frame: views for rendering */
  refreshViews(): void {
    const b2 = this.physics.b2;
    const id = this.systemId;
    this.count = b2.b2ParticleSystem_GetParticleCount(id);
    this.positions = b2.b2ParticleSystem_GetPositions(id);
    this.velocities = b2.b2ParticleSystem_GetVelocities(id);
    this.colors = b2.b2ParticleSystem_GetColors(id);
    this.weights = b2.b2ParticleSystem_GetWeights(id);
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
