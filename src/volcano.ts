// The ember planet's behaviour: a bounded, replenishing meteor shower, the lava lake and its vent, and
// the spring whose water cools lava into obsidian.
//
// Meteors: a fixed pool of small dynamic bodies (built at load, never allocated at runtime) driven by a
// state machine in typed arrays:
//   WAIT (body disabled, a short seeded delay) -> FALLING (spawned above the atmosphere at a seeded angle
//   with inward + tangential velocity, so some skim round before landing; white-hot head and a long
//   trail) -> impact (flash, sparks, a shove for nearby particles, bodies and Mizuha, a crater puff) ->
//   SMOULDER (flame yellow -> orange -> deep red -> none while smoke takes over, a glow on the ground)
//   -> SMOKE (smoke only, shrinking) -> WAIT. A meteor that lands in lava SINKS instead (a big splash,
//   steam) and respawns.
//
// Lava: particles of the volcano system flagged viscous + tensile (thick, cohesive, slow), drawn by the
// fluid pass and composited emissive. Every step the system's particle contacts are scanned: where
// spring water touches lava, the water boils off (a pooled steam puff) and the lava particle turns
// into obsidian: powder flags, a dark colour, the rock material code and a lifetime, so the rock
// crumbles away after a while and the vent refills the lake (bounded both ways). Mizuha is bounced out
// of lava with a singe puff.
import type { Physics, BodyRec } from './physics/physics';
import type { Particles } from './physics/particles';
import type { VolcanoInfo } from './level/buildWorlds';
import type { Witch } from './physics/character';
import type { Sparkles } from './render/effects';
import { SpriteMode, type SpriteBatch } from './render/batches';
import type { Atlas } from './render/art';
import { PartPainter } from './render/parts';
import { MAT_LAVA, MAT_ROCK, MAT_WATER } from './physics/materials';
import { clock } from './math';
import { Sfx, sfx } from './audio/events';

const enum M {
  Wait = 0,
  Falling = 1,
  Smoulder = 2,
  Smoke = 3,
  Sink = 4,
}

const TRAIL = 22;
const SMOULDER_TIME = 6;
const SMOKE_TIME = 3.5;
const SINK_TIME = 1.2;

export class Volcano {
  readonly count: number;
  private readonly state: Uint8Array;
  readonly timer: Float32Array;
  /** 1 white hot .. 0 cold */
  private readonly heat: Float32Array;
  /** visual scale (shrinks while smoking / sinking) */
  private readonly scale: Float32Array;
  private readonly prevSpeed: Float32Array;
  /** impact flash timer */
  private readonly flash: Float32Array;
  private readonly flashXY: Float32Array;
  /** lava contacts per meteor in the last step */
  private readonly inLava: Uint8Array;
  /** trail ring buffer per meteor: x, y */
  private readonly trail: Float32Array;
  private readonly trailLen: Uint8Array;
  private readonly trailHead: Uint8Array;
  /** shape index1 -> meteor index (+1), 0 for other shapes */
  private readonly shapeToMeteor = new Int16Array(16384);
  private seed: number;
  private trailTick = 0;
  /** for the background shader: up to 4 falling meteors (x, y, vx, vy) */
  readonly sky = new Float32Array(16);
  private bounceCooldown = 0;
  /** lava particle count after the last step */
  lavaCount = 0;
  obsidianCount = 0;
  /** how many lava particles water has cooled into rock (since start) */
  cooled = 0;
  /** water boiled off on hot obsidian */
  boiled = 0;
  impacts = 0;
  sunk = 0;
  private readonly circle;
  private readonly v = new Float64Array(2);
  private readonly painter = new PartPainter();

  constructor(private readonly physics: Physics, private readonly system: Particles, readonly info: VolcanoInfo,
    private readonly witch: Witch, private readonly sparks: Sparkles, private readonly smoke: Sparkles) {
    const n = info.meteors.length;
    this.count = n;
    this.state = new Uint8Array(n);
    this.timer = new Float32Array(n);
    this.heat = new Float32Array(n);
    this.scale = new Float32Array(n).fill(1);
    this.prevSpeed = new Float32Array(n);
    this.flash = new Float32Array(n);
    this.flashXY = new Float32Array(2 * n);
    this.inLava = new Uint8Array(n);
    this.trail = new Float32Array(n * TRAIL * 2);
    this.trailLen = new Uint8Array(n);
    this.trailHead = new Uint8Array(n);
    this.seed = 20261 >>> 0;
    for (let k = 0; k < n; k++) {
      const shape = info.meteors[k].shapes[0];
      if (shape.index1 < this.shapeToMeteor.length) this.shapeToMeteor[shape.index1] = k + 1;
      // staggered start: a few are in the sky from the beginning, the rest follow
      this.state[k] = M.Wait;
      this.timer[k] = 0.2 + k * 0.85;
    }
    this.circle = new physics.b2.b2Circle();
    // after the region's field pass, with its buffers fresh: lava, steam, obsidian, meteors in lava
    system.onStep = () => this.lavaStep();
  }

  /** seeded uniform [0, 1) (rare events only: spawns, puffs) */
  /** an integer draw in [0, 65536) (a small integer result: no boxed double in any V8 tier) */
  private chance(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed >>> 16;
  }

  private rand(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  // ------------------------------------------------------------------------------------- per step
  /** before the step (after the volcano system's field pass): lava, contacts, meteors */
  step(active: boolean): void {
    const dt = clock[1];
    if (this.bounceCooldown > 0) this.bounceCooldown -= dt;
    // Mizuha in lava: bounced out with a singe puff (she never gets hurt)
    const field = this.physics.field;
    if (field.probeLava >= 4 && this.bounceCooldown <= 0) {
      this.bounceCooldown = 0.7;
      this.witch.bounceQueued = 11;
      sfx.a[0] = this.witch.x;
      sfx.a[1] = this.witch.y;
      sfx.a[2] = 1;
      sfx.push(Sfx.Singe);
      for (let k = 0; k < 14; k++) {
        const pa = this.pa;
        pa[0] = this.witch.x;
        pa[1] = this.witch.y;
        pa[2] = 0.5;
        pa[3] = 60;
        pa[4] = 50;
        pa[5] = 48;
        pa[6] = 1.4;
        pa[7] = 0.35;
        pa[8] = 1.8;
        this.puff();
      }
      for (let k = 0; k < 12; k++) {
        const pa = this.pa;
        pa[0] = this.witch.x;
        pa[1] = this.witch.y;
        pa[2] = 5;
        pa[3] = 255;
        pa[4] = 150;
        pa[5] = 60;
        this.spark();
      }
    }
    this.meteorStep(active);
  }

  /** contacts of the last step: water on lava -> steam + obsidian; meteors in lava; lava top-up */
  private lavaStep(): void {
    const sys = this.system;
    const b2 = this.physics.b2;
    const mem = this.physics.mem;
    const i32 = mem.i32, u8 = mem.u8, f32 = mem.f32;
    const o = sys.offsetsIndex, S = sys.slot;
    const colors = sys.colors;
    const positions = sys.positions;
    // count the lava (and rock) for the vent
    let lava = 0, rock = 0;
    const n = sys.count;
    for (let i = 0; i < n; i++) {
      const mat = u8[colors + (i << 2) + 3];
      if (mat === MAT_LAVA) lava++;
      else if (mat === MAT_ROCK) rock++;
    }
    this.lavaCount = lava;
    this.obsidianCount = rock;
    // the vent wells up while the lake is below its level
    this.info.vent.rate = lava < this.info.lavaTarget * 0.97 ? 22 : 0;
    // particle-particle contacts: [indexA, indexB, flags, weight, normal x, normal y] (int32 words)
    const contacts = i32[o + S.contacts] >> 2;
    const contactCount = i32[o + S.contactCount];
    const W = this.physics.b2.B2_PARTICLE_CONTACT_WORDS;
    let budget = 10, steam = 2;
    const flags = sys.flags;
    for (let c = 0; c < contactCount && budget > 0; c++) {
      const k = contacts + c * W;
      const a = i32[k], b = i32[k + 1];
      if (a >= n || b >= n) continue;
      const ma = u8[colors + (a << 2) + 3], mb = u8[colors + (b << 2) + 3];
      let water = -1, hot = -1;
      if (ma === MAT_WATER && mb === MAT_LAVA) {
        water = a;
        hot = b;
      } else if (mb === MAT_WATER && ma === MAT_LAVA) {
        water = b;
        hot = a;
      } else if ((ma === MAT_WATER && mb === MAT_ROCK) || (mb === MAT_WATER && ma === MAT_ROCK)) {
        // fresh obsidian is still hot: water on it steams away (slower), so the crust keeps hissing
        if (steam <= 0) continue;
        steam--;
        const wi = ma === MAT_WATER ? a : b;
        b2.b2ParticleSystem_DestroyParticle(sys.systemId, wi);
        u8[colors + (wi << 2) + 3] = 0;
        this.boiled++;
        if ((this.boiled & 3) === 0) {
          sfx.a[0] = f32[positions + 2 * wi];
          sfx.a[1] = f32[positions + 2 * wi + 1];
          sfx.a[2] = 0.5;
          sfx.push(Sfx.Steam);
          const pa = this.pa;
          pa[0] = f32[positions + 2 * wi];
          pa[1] = f32[positions + 2 * wi + 1];
          pa[2] = 0.2;
          pa[3] = 230;
          pa[4] = 236;
          pa[5] = 245;
          pa[6] = 1.4;
          pa[7] = 0.4;
          pa[8] = 1.4;
          this.puff();
        }
        continue;
      } else continue;
      budget--;
      // the water boils off
      b2.b2ParticleSystem_DestroyParticle(sys.systemId, water);
      u8[colors + (water << 2) + 3] = 0;
      // the lava cools into obsidian: powder grains, dark glassy colour, crumbles after a while
      b2.b2ParticleSystem_SetParticleFlags(sys.systemId, hot, flags.b2_powderParticle);
      const shade = 28 + ((hot * 7) & 31);
      const co = colors + (hot << 2);
      u8[co] = shade + 8;
      u8[co + 1] = shade;
      u8[co + 2] = shade + 14;
      u8[co + 3] = MAT_ROCK;
      b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, hot, 18 + ((hot * 13) & 7));
      this.cooled++;
      const x = f32[positions + 2 * hot], y = f32[positions + 2 * hot + 1];
      if ((this.cooled & 1) === 0) {
        sfx.a[0] = x;
        sfx.a[1] = y;
        sfx.a[2] = 1;
        sfx.push(Sfx.Steam);
        const pa = this.pa;
        pa[0] = x;
        pa[1] = y;
        pa[2] = 0.25;
        pa[3] = 235;
        pa[4] = 240;
        pa[5] = 250;
        pa[6] = 1.6;
        pa[7] = 0.45;
        pa[8] = 1.6;
        this.puff();
      }
    }
    // particle-body contacts: [particle, shape index1, world0 | generation << 16, weight, nx, ny, mass]
    const bodyContacts = i32[o + S.bodyContacts] >> 2;
    const bodyCount = i32[o + S.bodyContactCount];
    const BW = this.physics.b2.B2_PARTICLE_BODY_CONTACT_WORDS;
    this.inLava.fill(0);
    for (let c = 0; c < bodyCount; c++) {
      const k = bodyContacts + c * BW;
      const shape = i32[k + 1];
      if (shape < 0 || shape >= this.shapeToMeteor.length) continue;
      const m = this.shapeToMeteor[shape];
      if (m === 0) continue;
      const p = i32[k];
      if (p < n && u8[colors + (p << 2) + 3] === MAT_LAVA && this.inLava[m - 1] < 255) this.inLava[m - 1]++;
    }
  }

  private meteorStep(active: boolean): void {
    const dt = clock[1];
    const physics = this.physics;
    const b2 = physics.b2;
    const info = this.info;
    const P = info.planet;
    const xf = physics.xf;
    this.trailTick++;
    const sampleTrail = (this.trailTick & 1) === 0;
    for (let k = 0; k < this.count; k++) {
      const rec = info.meteors[k];
      const st = this.state[k];
      if (this.flash[k] > 0) this.flash[k] -= dt;
      if (st === M.Wait) {
        this.timer[k] -= dt;
        if (this.timer[k] <= 0) this.spawn(k, rec);
        continue;
      }
      const o = 4 * rec.index;
      const x = xf[o], y = xf[o + 1];
      physics.velocity(rec, this.v);
      const vx = this.v[0], vy = this.v[1];
      const speed = Math.sqrt(vx * vx + vy * vy);
      const dx = x - P.cx, dy = y - P.cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (st === M.Falling) {
        this.timer[k] += dt;
        if (sampleTrail) this.pushTrail(k, o);
        // white hot while it falls through the atmosphere (it heats up as it comes in)
        const h = this.heat[k] + dt * 0.8;
        this.heat[k] = h > 1 ? 1 : h;
        // surface radius below it (table lookup, written inline: no double arguments or results)
        const table = info.table;
        let u = (Math.atan2(dy, dx) + Math.PI) / 6.283185307179586;
        u -= Math.floor(u);
        const fu = u * (table.length - 1);
        const iu = fu | 0;
        const surf = table[iu] + (table[iu + 1] - table[iu]) * (fu - iu);
        const drop = this.prevSpeed[k] - speed;
        const grounded = dist < surf + info.meteorSizes[k] + 0.15;
        if (this.inLava[k] > 0) {
          this.sink(k, x, y);
        } else if ((drop > 3.5 && this.timer[k] > 0.2) || (grounded && this.timer[k] > 0.3)) {
          this.impact(k, x, y, vx, vy, speed);
        } else if (dist > P.radius + 32 || this.timer[k] > 25) {
          // lost to space (or circling for too long): back to the pool
          this.retire(k, rec, 0.5);
        }
        // a few sparks shed from the head
        if (active && this.chance() < (0.35) * 65536) {
          const pa = this.pa;
          pa[0] = x;
          pa[1] = y;
          pa[2] = 1.2;
          pa[3] = 255;
          pa[4] = 220;
          pa[5] = 140;
          this.spark();
        }
      } else if (st === M.Smoulder) {
        this.timer[k] += dt;
        const t = this.timer[k] / SMOULDER_TIME;
        this.heat[k] = 1 - t;
        // smoke takes over from the flame
        if (active && this.chance() < (dt * (3 + 9 * t)) * 65536) {
          const g = 70 + 40 * (1 - t);
          {
            const pa = this.pa;
            pa[0] = x;
            pa[1] = y;
            pa[2] = 0.2;
            pa[3] = g;
            pa[4] = g * 0.92;
            pa[5] = g * 0.9;
            pa[6] = 0.9;
            pa[7] = 0.3 + 0.25 * t;
            pa[8] = 2.2;
            this.puff();
          }
        }
        if (active && this.chance() < (dt * 6 * (1 - t)) * 65536) {
          const pa = this.pa;
          pa[0] = x;
          pa[1] = y;
          pa[2] = 0.8;
          pa[3] = 255;
          pa[4] = 140;
          pa[5] = 50;
          this.spark();
        }
        if (this.inLava[k] > 0) this.sink(k, x, y);
        else if (t >= 1) {
          this.state[k] = M.Smoke;
          this.timer[k] = 0;
          this.heat[k] = 0;
        }
      } else if (st === M.Smoke) {
        this.timer[k] += dt;
        const t = this.timer[k] / SMOKE_TIME;
        this.scale[k] = 1 - t;
        if (active && this.chance() < (dt * 8 * (1 - t)) * 65536) {
          const pa = this.pa;
          pa[0] = x;
          pa[1] = y;
          pa[2] = 0.15;
          pa[3] = 90;
          pa[4] = 86;
          pa[5] = 84;
          pa[6] = 0.7;
          pa[7] = 0.25;
          pa[8] = 2.6;
          this.puff();
        }
        // the collision circle shrinks with it (a few steps, not every frame)
        if (((this.timer[k] * 4) | 0) !== (((this.timer[k] - dt) * 4) | 0)) this.resize(k, rec, Math.max(0.05, 1 - t));
        if (t >= 1) this.retire(k, rec, 0.4 + this.rand() * 1.8);
      } else if (st === M.Sink) {
        this.timer[k] += dt;
        const t = this.timer[k] / SINK_TIME;
        this.scale[k] = 1 - t;
        if (active && this.chance() < (dt * 18) * 65536) {
          const pa = this.pa;
          pa[0] = x;
          pa[1] = y;
          pa[2] = 0.4;
          pa[3] = 240;
          pa[4] = 240;
          pa[5] = 245;
          pa[6] = 1.8;
          pa[7] = 0.5;
          pa[8] = 1.4;
          this.puff();
        }
        if (active && this.chance() < (dt * 20) * 65536) {
          const pa = this.pa;
          pa[0] = x;
          pa[1] = y;
          pa[2] = 3;
          pa[3] = 255;
          pa[4] = 170;
          pa[5] = 60;
          this.spark();
        }
        if (t >= 1) this.retire(k, rec, 0.3 + this.rand() * 1.2);
      }
      this.prevSpeed[k] = speed;
    }
    // the falling ones for the background shader (streaks across the starfield seen from elsewhere)
    let j = 0;
    const sky = this.sky;
    sky.fill(0);
    for (let k = 0; k < this.count && j < 4; k++) {
      if (this.state[k] !== M.Falling) continue;
      const o = 4 * info.meteors[k].index;
      physics.velocity(info.meteors[k], this.v);
      sky[4 * j] = xf[o];
      sky[4 * j + 1] = xf[o + 1];
      sky[4 * j + 2] = this.v[0];
      sky[4 * j + 3] = this.v[1];
      j++;
    }
    void b2;
  }

  private spawn(k: number, rec: BodyRec): void {
    const physics = this.physics;
    const P = this.info.planet;
    const a = this.rand() * 6.283185307;
    const r = P.radius + 10 + this.rand() * 2;
    const ux = Math.cos(a), uy = Math.sin(a);
    const x = P.cx + ux * r, y = P.cy + uy * r;
    const rr = physics.r;
    rr[0] = x;
    rr[1] = y;
    rr[2] = 1;
    rr[3] = 0;
    this.resize(k, rec, 1);
    physics.b2.b2Body_Enable(rec.id);
    physics.setTransform(rec);
    // inwards, and sideways: some skim round the planet before they come down
    const inward = 4 + this.rand() * 5;
    const side = (this.rand() < 0.5 ? -1 : 1) * (3 + this.rand() * 6.5);
    rr[0] = -ux * inward - uy * side;
    rr[1] = -uy * inward + ux * side;
    physics.setVelocity(rec.id);
    rr[0] = (this.rand() - 0.5) * 8;
    physics.setAngularVelocity(rec.id);
    rec.awake = true;
    this.state[k] = M.Falling;
    this.timer[k] = 0;
    this.heat[k] = 0.4;
    this.scale[k] = 1;
    this.trailLen[k] = 0;
    this.prevSpeed[k] = Math.sqrt(inward * inward + side * side);
  }

  private retire(k: number, rec: BodyRec, delay: number): void {
    this.physics.b2.b2Body_Disable(rec.id);
    this.physics.refreshBody(rec);
    this.state[k] = M.Wait;
    this.timer[k] = delay;
    this.trailLen[k] = 0;
  }

  /** collision radius = size * s (b2Shape_SetCircle with one reused b2Circle) */
  private resize(k: number, rec: BodyRec, s: number): void {
    this.circle.radius = this.info.meteorSizes[k] * s;
    this.circle.center.x = 0;
    this.circle.center.y = 0;
    this.physics.b2.b2Shape_SetCircle(rec.shapes[0], this.circle);
  }

  private impact(k: number, x: number, y: number, vx: number, vy: number, speed: number): void {
    this.impacts++;
    sfx.a[0] = x;
    sfx.a[1] = y;
    sfx.a[2] = speed / 12;
    sfx.push(Sfx.MeteorImpact);
    this.state[k] = M.Smoulder;
    this.timer[k] = 0;
    this.heat[k] = 1;
    this.flash[k] = 0.35;
    this.flashXY[2 * k] = x;
    this.flashXY[2 * k + 1] = y;
    const P = this.info.planet;
    const dx = x - P.cx, dy = y - P.cy, d = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / d, uy = dy / d;
    // sparks fanning up from the impact, a crater puff
    const n = 10 + Math.min(20, speed * 1.5) | 0;
    for (let i = 0; i < n; i++) {
      const a = (this.rand() - 0.5) * 2.6;
      const sp = 2 + this.rand() * 5;
      const ea = this.sparks.a;
      ea[0] = x;
      ea[1] = y;
      ea[2] = (ux * Math.cos(a) - uy * Math.sin(a)) * sp + vx * 0.1;
      ea[3] = (uy * Math.cos(a) + ux * Math.sin(a)) * sp + vy * 0.1;
      ea[4] = 0.5 + this.rand() * 0.4;
      ea[5] = 0.08 + this.rand() * 0.06;
      ea[6] = 255;
      ea[7] = 170 + this.rand() * 80;
      ea[8] = 70;
      this.sparks.emit();
    }
    for (let i = 0; i < 8; i++) {
      const pa = this.pa;
      pa[0] = x - ux * 0.1;
      pa[1] = y - uy * 0.1;
      pa[2] = 0.45;
      pa[3] = 120;
      pa[4] = 100;
      pa[5] = 90;
      pa[6] = 1.2;
      pa[7] = 0.4;
      pa[8] = 1.5;
      this.puff();
    }
    // a shove for nearby particles and Mizuha (harmless)
    this.system.splashSpeed = 4;
    this.system.splashRadius = 2.2;
    this.system.requestSplash(x, y);
    const w = this.witch;
    const wx = w.x - x, wy = w.y - y, wd = Math.sqrt(wx * wx + wy * wy);
    if (wd < 2 && wd > 1e-3) {
      const r = this.physics.r;
      const m = w.rec.mass * 3 * (1 - wd / 2);
      r[0] = (wx / wd) * m + w.upx * m * 0.6;
      r[1] = (wy / wd) * m + w.upy * m * 0.6;
      this.physics.applyImpulse(w.rec.id, true);
    }
  }

  private sink(k: number, x: number, y: number): void {
    this.sunk++;
    sfx.a[0] = x;
    sfx.a[1] = y;
    sfx.a[2] = 1;
    sfx.push(Sfx.MeteorSink);
    this.state[k] = M.Sink;
    this.timer[k] = 0;
    this.flash[k] = 0.25;
    this.flashXY[2 * k] = x;
    this.flashXY[2 * k + 1] = y;
    this.system.splashSpeed = 6;
    this.system.splashRadius = 1.6;
    this.system.requestSplash(x, y);
    for (let i = 0; i < 16; i++) {
      const pa = this.pa;
      pa[0] = x;
      pa[1] = y;
      pa[2] = 5;
      pa[3] = 255;
      pa[4] = 150;
      pa[5] = 40;
      this.spark();
    }
  }

  /** append the body position (xf index xo) to meteor k's trail */
  private pushTrail(k: number, xo: number): void {
    const head = (this.trailHead[k] + 1) % TRAIL;
    this.trailHead[k] = head;
    const o = (k * TRAIL + head) * 2;
    this.trail[o] = this.physics.xf[xo];
    this.trail[o + 1] = this.physics.xf[xo + 1];
    if (this.trailLen[k] < TRAIL) this.trailLen[k]++;
  }

  /** puff()/spark() arguments (registers: doubles passed to a call that is not inlined get boxed) */
  private readonly pa = new Float64Array(9);

  /** a smoke / steam puff: pa = x, y, spread, r, g, b, rise, size, life; rising along the local up */
  private puff(): void {
    const pa = this.pa;
    const x = pa[0], y = pa[1], spread = pa[2], r = pa[3], g = pa[4], b = pa[5], rise = pa[6], size = pa[7], life = pa[8];
    const P = this.info.planet;
    const dx = x - P.cx, dy = y - P.cy, d = Math.sqrt(dx * dx + dy * dy) || 1;
    const ea = this.smoke.a;
    ea[0] = x + (this.rand() - 0.5) * spread * 2;
    ea[1] = y + (this.rand() - 0.5) * spread * 2;
    ea[2] = (dx / d) * rise + (this.rand() - 0.5) * 0.6;
    ea[3] = (dy / d) * rise + (this.rand() - 0.5) * 0.6;
    ea[4] = life * (0.7 + this.rand() * 0.6);
    ea[5] = size * (0.8 + this.rand() * 0.5);
    ea[6] = r;
    ea[7] = g;
    ea[8] = b;
    this.smoke.emit();
  }

  /** a spark: pa = x, y, speed, r, g, b */
  private spark(): void {
    const pa = this.pa;
    const x = pa[0], y = pa[1], speed = pa[2], r = pa[3], g = pa[4], b = pa[5];
    const a = this.rand() * 6.283185307;
    const ea = this.sparks.a;
    ea[0] = x;
    ea[1] = y;
    ea[2] = Math.cos(a) * speed * this.rand();
    ea[3] = Math.sin(a) * speed * this.rand();
    ea[4] = 0.35 + this.rand() * 0.3;
    ea[5] = 0.06 + this.rand() * 0.04;
    ea[6] = r;
    ea[7] = g;
    ea[8] = b;
    this.sparks.emit();
  }

  // ------------------------------------------------------------------------------------- render
  render(b: SpriteBatch, atlas: Atlas): void {
    const time = clock[2];
    const physics = this.physics;
    const xf = physics.xf;
    const info = this.info;
    // the lake and vent glow onto the rocks around them (pulsing a little)
    for (let i = 0; i < info.glows.length; i++) {
      const g = info.glows[i];
      const q = b.args(SpriteMode.Glow, 255, 110, 40, 150);
      q[0] = g[0];
      q[1] = g[1];
      q[2] = q[3] = 2.6 + 0.25 * Math.sin(time * 1.7 + i * 1.3);
      q[4] = 0;
      b.centred();
    }
    const rock = atlas.parts['meteor'];
    for (let k = 0; k < this.count; k++) {
      const st = this.state[k];
      if (this.flash[k] > 0) {
        const f = this.flash[k] / 0.35;
        const q = b.args(SpriteMode.Glow, 255, 240, 200, 255);
        q[0] = this.flashXY[2 * k];
        q[1] = this.flashXY[2 * k + 1];
        q[2] = q[3] = 1.2 + (1 - f) * 2.8;
        q[4] = 0;
        b.centred();
      }
      if (st === M.Wait) continue;
      const rec = info.meteors[k];
      const o = 4 * rec.index;
      const x = xf[o], y = xf[o + 1];
      const size = info.meteorSizes[k] * this.scale[k];
      const heat = this.heat[k];
      // trail: additive glows along the last positions, white-hot -> yellow -> orange -> red
      if (st === M.Falling) {
        const len = this.trailLen[k];
        for (let i = 0; i < len; i++) {
          let idx = this.trailHead[k] - i;
          if (idx < 0) idx += TRAIL;
          const to = (k * TRAIL + idx) * 2;
          const t = i / TRAIL;
          const q = b.args(SpriteMode.Glow, 255, (240 - 150 * t) | 0, (200 - 190 * t) | 0, (230 * (1 - t) * heat) | 0);
          q[0] = this.trail[to];
          q[1] = this.trail[to + 1];
          q[2] = q[3] = size * (2.6 - 1.9 * t);
          q[4] = 0;
          b.centred();
        }
      }
      // the rock itself
      if (rock) {
        const p = this.painter;
        p.r[0] = x;
        p.r[1] = y;
        p.r[2] = xf[o + 2];
        p.r[3] = xf[o + 3];
        p.r[4] = 0;
        p.r[5] = 0;
        p.r[6] = 0;
        p.r[7] = p.r[8] = (size / 0.3) * 1.0;
        // hot rock glows through: tint towards orange while hot
        p.r[9] = 255;
        p.r[10] = 200 + 55 * (1 - heat);
        p.r[11] = 170 + 85 * (1 - heat);
        p.r[12] = 255;
        p.tinted(b, rock);
      }
      // the flame / head: colour from the heat (white -> yellow -> orange -> deep red -> none)
      if (heat > 0.02) {
        const r = 255, g = heat > 0.66 ? 255 : heat > 0.33 ? 140 + 345 * (heat - 0.33) : 40 + 300 * heat;
        const bl = heat > 0.66 ? 120 + 400 * (heat - 0.66) : 30;
        const flicker = 0.85 + 0.15 * Math.sin(time * 23 + k * 3.1);
        const q = b.args(SpriteMode.Glow, r, (g > 255 ? 255 : g) | 0, (bl > 255 ? 255 : bl) | 0, (255 * Math.min(1, heat * 1.6)) | 0);
        q[0] = x;
        q[1] = y;
        q[2] = q[3] = size * (st === M.Falling ? 3.2 : 2.2 + heat) * flicker;
        q[4] = 0;
        b.centred();
        if (st === M.Smoulder) {
          // glow on the ground around it
          const g2 = b.args(SpriteMode.Glow, 255, (90 + 80 * heat) | 0, 30, (120 * heat) | 0);
          g2[0] = x;
          g2[1] = y;
          g2[2] = g2[3] = 1.4;
          g2[4] = 0;
          b.centred();
        }
      }
    }
  }

  /** debug summary (counts) */
  get falling(): number {
    let n = 0;
    for (let k = 0; k < this.count; k++) if (this.state[k] === M.Falling) n++;
    return n;
  }

  stateOf(k: number): number {
    return this.state[k];
  }
}
