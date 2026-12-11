// The seasons planet: rain all round, two tree characters with their own wind fields, fruit that can be
// knocked down, and leaves and petals that blow around.
//
// - Kazehiko (spring side, a plum tree with blossom) blows: idle -> inhale (cheeks puff, the canopy
//   shakes) -> blow one way for a few seconds -> rest -> turn round (the face slides across the
//   canopy) -> blow the other way. His wind is a cone in front of his mouth that follows the planet's
//   curvature (GravityField wind source): rain slants and is swept round on that side, leaves and
//   fallen fruit are pushed (b2Shape_ApplyWindFrom), Mizuha leans into it and a jump carries her.
// - Grandpa Momiji (autumn side, an old maple) breathes in instead: a sink with a swirl that drags
//   leaves, rain and Mizuha towards his mouth, holds it with bulging cheeks, then sneezes (a short,
//   strong cone): the leaf piles scatter and chestnuts fly. Between sneezes he snores (Zzz) and amber
//   sap drips from a knot on his trunk into a sticky pool (viscous particles) she wades slowly through.
// - Rain: emitters under drifting clouds all round the planet; particles with lifetimes (destroy by
//   age) so the count stays steady; tensile drops that bead and pool in the hollows and drain away.
//   When the region resumes after being paused (lifetimes age while paused) the column is refilled.
// - Fruit: fixed pools of dynamic bodies, kinematic and weightless while they hang; knocked down by a
//   jump into the canopy, a ground pound near the trunk, the tree's own wind or magic; they roll, float
//   in puddles and regrow after a while.
// - Leaves and petals: a pool of light simulated sprites (gravity, wind, flutter, settling on the
//   ground, kicked up when she runs through them).
//
// All state is in typed arrays, nothing is allocated per frame.
import type { Physics } from './physics/physics';
import type { Particles } from './physics/particles';
import type { WeatherInfo, TreeInfo } from './level/buildWorlds';
import type { Witch } from './physics/character';
import type { Sparkles } from './render/effects';
import { SpriteMode, type SpriteBatch } from './render/batches';
import type { Atlas, Part } from './render/art';
import { PartPainter } from './render/parts';
import { MAT_RAIN } from './physics/materials';
import { Wind, WIND_STRIDE } from './physics/gravity';
import { clock } from './math';
import { LEVEL } from './level/level';
import { Sfx, sfx } from './audio/events';
import { MAT_MUD } from './physics/materials';

// Kazehiko's phases
const enum K {
  Idle = 0,
  Inhale = 1,
  Blow = 2,
  Rest = 3,
  Turn = 4,
}
const K_TIME = [2.6, 1.3, 4.2, 1.4, 1.3];
// Grandpa Momiji's phases
const enum G {
  Snore = 0,
  Wake = 1,
  Inhale = 2,
  Hold = 3,
  Sneeze = 4,
  Drowsy = 5,
}
const G_TIME = [6.5, 0.9, 3.2, 1.4, 0.7, 1.6];

// fruit states
const enum F {
  Hanging = 0,
  Fallen = 1,
  Fading = 2,
  Growing = 3,
}

// leaf kinds: 0 green leaf, 1 blossom petal, 2 red, 3 orange, 4 gold
const LEAF_COLORS = [[120, 200, 90], [255, 205, 225], [215, 70, 40], [240, 140, 40], [235, 195, 60]];
const STREAKS = 48;
/** which of the old maple's hang points carry chestnuts (as built) */
const CHESTNUT_HANG = [0, 2, 3, 4, 6];
const ZZZ = 6;

export class Weather {
  /** Kazehiko: phase, time in phase, facing (+1 counter-clockwise, -1), face position (-1..1), shake */
  readonly spring = new Float64Array(5);
  /** Grandpa Momiji: phase, time in phase, shake */
  readonly autumn = new Float64Array(3);
  readonly windBlow: number;
  readonly windInhale: number;
  readonly windSneeze: number;

  // fruit: apples then chestnuts
  private readonly fruitState: Uint8Array;
  private readonly fruitTimer: Float32Array;
  private readonly fruitScale: Float32Array;
  /** fallen fruit speed in the last step (a sudden drop is a thunk) */
  private readonly fruitSpeed: Float32Array;
  readonly fruitCount: number;
  knocked = 0;

  // leaves
  readonly leafCount: number;
  private readonly lx: Float32Array;
  private readonly ly: Float32Array;
  private readonly lvx: Float32Array;
  private readonly lvy: Float32Array;
  private readonly la: Float32Array;
  private readonly lspin: Float32Array;
  private readonly lkind: Uint8Array;
  private readonly lrest: Uint8Array;
  private nextLeaf = 0;

  // wind streaks: x, y, vx, vy, life
  private readonly streaks = new Float32Array(STREAKS * 5);
  private nextStreak = 0;
  private streakTimer = 0;
  // snore letters: x, y, life, size
  private readonly zzz = new Float32Array(ZZZ * 4);
  private nextZ = 0;
  private zTimer = 0;

  private seed = 777;
  private readonly painter = new PartPainter();
  private readonly v = new Float64Array(2);
  /** rain splashes this step (rate limited) */
  private splashBudget = 0;

  constructor(private readonly physics: Physics, private readonly system: Particles, readonly info: WeatherInfo,
    private readonly witch: Witch, private readonly sparks: Sparkles, leafBudget: number) {
    const field = physics.field;
    const P = info.planet;
    const s = info.spring, a = info.autumn;
    this.windBlow = field.addWind(s.cx, s.cy, 11.5, 0.78, 9, 0, P.cx, P.cy);
    this.windInhale = field.addWind(a.cx, a.cy, 7.5, Math.PI, -6.5, 3.2, P.cx, P.cy);
    this.windSneeze = field.addWind(a.cx, a.cy, 10, 0.8, 17, 0, P.cx, P.cy);
    this.spring[2] = 1;
    this.spring[3] = 1;
    this.spring[0] = K.Idle;
    this.autumn[0] = G.Snore;
    this.autumn[1] = 2;

    this.fruitCount = info.apples.length + info.chestnuts.length;
    this.fruitState = new Uint8Array(this.fruitCount);
    this.fruitTimer = new Float32Array(this.fruitCount);
    this.fruitScale = new Float32Array(this.fruitCount).fill(1);
    this.fruitSpeed = new Float32Array(this.fruitCount);
    for (let i = 0; i < this.fruitCount; i++) this.hang(i);

    const n = leafBudget;
    this.leafCount = n;
    this.lx = new Float32Array(n);
    this.ly = new Float32Array(n);
    this.lvx = new Float32Array(n);
    this.lvy = new Float32Array(n);
    this.la = new Float32Array(n);
    this.lspin = new Float32Array(n);
    this.lkind = new Uint8Array(n);
    this.lrest = new Uint8Array(n);
    // initial dressing: piles by the old maple, leaves scattered on the autumn half, petals and
    // leaves on the spring half
    const W = LEVEL.weather;
    for (let i = 0; i < n; i++) {
      let t: number, kind: number;
      const u = i / n;
      if (u < 0.45) {
        const pile = info.piles[i % info.piles.length];
        t = pile + (this.rand() - 0.5) * 0.16;
        kind = 2 + (i % 3);
      } else if (u < 0.72) {
        t = W.autumn.angle + (this.rand() - 0.5) * 2.4;
        kind = 2 + (i % 3);
      } else {
        t = W.spring.angle + (this.rand() - 0.5) * 2.2;
        kind = i % 2;
      }
      const r = this.surfaceAt(t) + 0.03 + this.rand() * (u < 0.45 ? 0.16 : 0.03);
      this.lx[i] = P.cx + Math.cos(t) * r;
      this.ly[i] = P.cy + Math.sin(t) * r;
      this.la[i] = this.rand() * 6.283;
      this.lkind[i] = kind;
      this.lrest[i] = 1;
    }
    system.onResume = () => this.refillRain();
    // after the region's field pass, with its buffers fresh: rain splashes from the body contacts
    system.onStep = () => {
      this.splashBudget = 4;
      this.rainSplashes();
      this.muddyRain();
    };
  }

  /** an integer draw in [0, 65536) (a small integer result: no boxed double in any V8 tier) */
  private chance(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed >>> 16;
  }

  private rand(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** surface radius at angle t (table, linear) */
  private surfaceAt(t: number): number {
    const table = this.info.table;
    let u = (t + Math.PI) / 6.283185307179586;
    u -= Math.floor(u);
    const f = u * (table.length - 1);
    const i = f | 0;
    return table[i] + (table[i + 1] - table[i]) * (f - i);
  }

  // ------------------------------------------------------------------------------------ per step
  /**
   * before the step: tree moods and their wind sources, rain clouds, fruit and the wind on bodies;
   * `active`: the region's particle system runs (it is near the view)
   */
  step(active: boolean): void {
    this.treeStep();
    this.cloudStep();
    this.fruitStep();
    if (active) this.leafStep();
    // Mizuha in the wind
    const field = this.physics.field;
    const w = this.witch;
    if (field.winds[this.windBlow * WIND_STRIDE + Wind.ON] > 0 || field.winds[this.windInhale * WIND_STRIDE + Wind.ON] > 0
      || field.winds[this.windSneeze * WIND_STRIDE + Wind.ON] > 0) {
      field.at[0] = w.x;
      field.at[1] = w.y;
      field.windAt();
      w.windX = field.wind[0];
      w.windY = field.wind[1];
    } else {
      w.windX = 0;
      w.windY = 0;
    }
  }

  /** setWind() arguments: side (+1 / -1), mouth offset (canopy radii), downward tilt, strength */
  private readonly wa = new Float64Array(4);

  private setWind(k: number, tree: TreeInfo): void {
    const wa = this.wa;
    const side = wa[0], mouthOut = wa[1], dirDown = wa[2], on = wa[3];
    const W = this.physics.field.winds;
    const o = k * WIND_STRIDE;
    const tx = tree.tx * side, ty = tree.ty * side;
    W[o + Wind.X] = tree.cx + tx * tree.canopyR * mouthOut - tree.upx * 0.35;
    W[o + Wind.Y] = tree.cy + ty * tree.canopyR * mouthOut - tree.upy * 0.35;
    // aimed along the tangent and a little down towards the ground
    const dx = tx - tree.upx * dirDown, dy = ty - tree.upy * dirDown;
    const l = Math.sqrt(dx * dx + dy * dy);
    W[o + Wind.DX] = dx / l;
    W[o + Wind.DY] = dy / l;
    W[o + Wind.ON] = on;
  }

  private treeStep(): void {
    const dt = clock[1];
    const sp = this.spring, au = this.autumn;
    const info = this.info;
    // ---- Kazehiko
    sp[1] += dt;
    let phase = sp[0] | 0;
    if (sp[1] >= K_TIME[phase]) {
      sp[1] = 0;
      phase = (phase + 1) % 5;
      sp[0] = phase;
      if (phase === K.Idle) sp[2] = -sp[2]; // after turning round
      if (phase === K.Inhale) sp[4] = 1;
      if (phase === K.Inhale || phase === K.Blow) {
        sfx.a[0] = info.spring.cx;
        sfx.a[1] = info.spring.cy;
        sfx.a[2] = 1;
        sfx.push(phase === K.Inhale ? Sfx.KazeInhale : Sfx.KazeBlow);
      }
    }
    const tk = sp[1] / K_TIME[phase];
    // face position slides across the canopy while he turns
    sp[3] = phase === K.Turn ? sp[2] * (1 - 2 * (tk * tk * (3 - 2 * tk))) : sp[2];
    let blow = 0;
    if (phase === K.Blow) blow = Math.min(1, tk * K_TIME[K.Blow] / 0.4) * Math.min(1, (1 - tk) * K_TIME[K.Blow] / 0.5);
    {
      const wa = this.wa;
      wa[0] = sp[2];
      wa[1] = 0.75;
      wa[2] = 0.6;
      wa[3] = blow;
      this.setWind(this.windBlow, info.spring);
    }
    if (sp[4] > 0) sp[4] -= dt * 0.8;
    // the wind shakes fruit and leaves loose now and then
    if (blow > 0.5 && this.chance() < (dt * 0.25) * 65536) this.knockFrom(0, info.apples.length);
    if (phase === K.Inhale && this.chance() < (dt * 3) * 65536) this.shake(info.spring, 1);
    if (blow > 0.5 && this.chance() < (dt * 2) * 65536) this.shake(info.spring, 1);
    this.shakeAmount = sp[4];
    this.shakeCanopy(info.spring, 0);

    // ---- Grandpa Momiji
    au[1] += dt;
    let gp = au[0] | 0;
    if (au[1] >= G_TIME[gp]) {
      au[1] = 0;
      gp = (gp + 1) % 6;
      au[0] = gp;
      if (gp === G.Inhale || gp === G.Hold || gp === G.Sneeze) {
        sfx.a[0] = info.autumn.cx;
        sfx.a[1] = info.autumn.cy;
        sfx.a[2] = 1;
        sfx.push(gp === G.Inhale ? Sfx.MomijiInhale : gp === G.Hold ? Sfx.MomijiHold : Sfx.MomijiSneeze);
      }
      if (gp === G.Sneeze) {
        au[2] = 1.4;
        // chestnuts fly, the piles scatter (through the sneeze wind), a few leaves shake loose
        const a0 = info.apples.length;
        for (let n = 0; n < 2; n++) this.knockFrom(a0, this.fruitCount);
        this.shake(info.autumn, 6);
        const pa = this.sparks.a;
        for (let k = 0; k < 14; k++) {
          const a = this.rand() * 6.283;
          pa[0] = info.autumn.cx + info.autumn.tx * 1.8;
          pa[1] = info.autumn.cy + info.autumn.ty * 1.8;
          pa[2] = info.autumn.tx * 6 + Math.cos(a) * 2;
          pa[3] = info.autumn.ty * 6 + Math.sin(a) * 2;
          pa[4] = 0.5;
          pa[5] = 0.1;
          pa[6] = 220;
          pa[7] = 240;
          pa[8] = 255;
          this.sparks.emit();
        }
      }
      if (gp === G.Inhale) au[2] = 0.6;
    }
    const tg = au[1] / G_TIME[gp];
    const inhale = gp === G.Inhale ? Math.min(1, tg * 4) * Math.min(1, (1 - tg) * 6) : 0;
    const sneeze = gp === G.Sneeze ? Math.min(1, (1 - tg) * 2.5) : 0;
    {
      const wa = this.wa;
      wa[0] = 1;
      wa[1] = 0.85;
      wa[2] = 0;
      wa[3] = inhale;
      this.setWind(this.windInhale, info.autumn);
    }
    {
      const wa = this.wa;
      wa[0] = 1;
      wa[1] = 0.85;
      wa[2] = 0.2;
      wa[3] = sneeze;
      this.setWind(this.windSneeze, info.autumn);
    }
    if (au[2] > 0) au[2] -= dt;
    this.shakeAmount = au[2] > 0 ? au[2] : gp === G.Hold ? 0.3 : 0;
    this.shakeCanopy(info.autumn, 1);
    // sap drips while he sleeps
    info.sap.enabled = gp === G.Snore || gp === G.Drowsy;
    // snores
    if (gp === G.Snore) {
      this.zTimer += dt;
      if (this.zTimer > 1.1) {
        this.zTimer = 0;
        sfx.a[0] = info.autumn.cx;
        sfx.a[1] = info.autumn.cy;
        sfx.a[2] = 1;
        sfx.push(Sfx.MomijiSnore);
        const o = this.nextZ * 4;
        this.nextZ = (this.nextZ + 1) % ZZZ;
        this.zzz[o] = info.autumn.cx + info.autumn.tx * 1.4 + info.autumn.upx * 0.6;
        this.zzz[o + 1] = info.autumn.cy + info.autumn.ty * 1.4 + info.autumn.upy * 0.6;
        this.zzz[o + 2] = 2.4;
        this.zzz[o + 3] = 0;
      }
    }
    for (let i = 0; i < ZZZ; i++) {
      const o = i * 4;
      if (this.zzz[o + 2] <= 0) continue;
      this.zzz[o + 2] -= dt;
      this.zzz[o] += (info.autumn.upx * 0.45 + info.autumn.tx * 0.25) * dt;
      this.zzz[o + 1] += (info.autumn.upy * 0.45 + info.autumn.ty * 0.25) * dt;
      this.zzz[o + 3] += dt;
    }
  }

  private shakeAmount = 0;

  /** wobble a canopy by this.shakeAmount */
  private shakeCanopy(tree: TreeInfo, k: number): void {
    const amount = this.shakeAmount;
    const rec = tree.canopy;
    const time = clock[2];
    const a = tree.theta - Math.PI / 2 + (amount > 0 ? amount * 0.05 * Math.sin(time * 27 + k) : 0)
      + 0.012 * Math.sin(time * 1.3 + k * 2);
    const r = this.physics.r;
    r[0] = tree.cx;
    r[1] = tree.cy;
    r[2] = Math.cos(a);
    r[3] = Math.sin(a);
    this.physics.b2.b2Body_SetTransformFrom(rec.id, this.physics.mem.args);
    const xf = this.physics.xf, o = 4 * rec.index;
    xf[o] = tree.cx;
    xf[o + 1] = tree.cy;
    xf[o + 2] = r[2];
    xf[o + 3] = r[3];
  }

  private cloudStep(): void {
    const dt = clock[1];
    const info = this.info;
    const P = info.planet;
    const R = LEVEL.weather.radius + LEVEL.weather.cloudHeight - 0.4;
    for (let k = 0; k < info.rain.length; k++) {
      const t = info.clouds[k] + dt * 0.035;
      info.clouds[k] = t;
      const e = info.rain[k];
      const c = Math.cos(t), s = Math.sin(t);
      e.x = P.cx + c * R;
      e.y = P.cy + s * R;
      e.dx = -c;
      e.dy = -s;
    }
  }

  /** the rain refills the column after the region was paused (its drops aged away meanwhile) */
  private refillRain(): void {
    const sys = this.system;
    const info = this.info;
    const P = info.planet;
    const want = info.rain[0].rate * info.rain.length * info.rain[0].lifetime;
    let missing = Math.min(1400, want - sys.count);
    const ea = sys.emitArgs;
    const R0 = LEVEL.weather.radius, H = LEVEL.weather.cloudHeight;
    while (missing-- > 0) {
      const k = (this.rand() * info.rain.length) | 0;
      const t = info.clouds[k] + (this.rand() - 0.5) * 0.18;
      const r = R0 + 0.6 + this.rand() * (H - 0.8);
      const c = Math.cos(t), s = Math.sin(t);
      ea[0] = P.cx + c * r;
      ea[1] = P.cy + s * r;
      ea[2] = -c * 6;
      ea[3] = -s * 6;
      ea[4] = 150;
      ea[5] = 200;
      ea[6] = 255;
      ea[7] = MAT_RAIN;
      ea[8] = sys.flags.b2_waterParticle | sys.flags.b2_tensileParticle;
      ea[9] = 0.5 + this.rand() * 3.5;
      if (!sys.emit()) break;
    }
  }

  /** drops that hit a body hard (Mizuha, trees, fruit, the ground) splash a little */
  private rainSplashes(): void {
    const sys = this.system;
    const mem = this.physics.mem;
    const i32 = mem.i32, u8 = mem.u8, f32 = mem.f32;
    const o = sys.offsetsIndex, S = sys.slot;
    const bodyContacts = i32[o + S.bodyContacts] >> 2;
    const bodyCount = i32[o + S.bodyContactCount];
    const BW = this.physics.b2.B2_PARTICLE_BODY_CONTACT_WORDS;
    const n = sys.count;
    // look at a few contacts spread over the list (cheap), not all of them
    const stride = bodyCount > 64 ? (bodyCount / 32) | 0 : 1;
    for (let c = (this.rand() * stride) | 0; c < bodyCount && this.splashBudget > 0; c += stride) {
      const k = bodyContacts + c * BW;
      const p = i32[k];
      if (p >= n || u8[sys.colors + (p << 2) + 3] !== MAT_RAIN) continue;
      const vx = f32[sys.velocities + 2 * p], vy = f32[sys.velocities + 2 * p + 1];
      if (vx * vx + vy * vy < 9) continue;
      this.splashBudget--;
      const x = f32[sys.positions + 2 * p], y = f32[sys.positions + 2 * p + 1];
      // drops on a body (Mizuha, fruit, a canopy) are a soft pluck
      const owner = this.physics.shapeOwner.get(i32[k + 1]);
      if (owner && owner.kind !== 0) {
        sfx.a[0] = x;
        sfx.a[1] = y;
        sfx.a[2] = 0.5;
        sfx.push(Sfx.Drip);
      }
      const ea = this.sparks.a;
      for (let j = 0; j < 2; j++) {
        ea[0] = x;
        ea[1] = y;
        ea[2] = -vx * 0.15 + (this.rand() - 0.5) * 2;
        ea[3] = -vy * 0.15 + (this.rand() - 0.5) * 2;
        ea[4] = 0.25;
        ea[5] = 0.05;
        ea[6] = 190;
        ea[7] = 225;
        ea[8] = 255;
        this.sparks.emit();
      }
    }
  }

  /**
   * rain that touches the mud turns muddy (its colour moves towards the mud's; the material code stays
   * rain, so it still drains away): read from the particle contacts of the step, a sample of them
   */
  private muddyRain(): void {
    const sys = this.system;
    const mem = this.physics.mem;
    const i32 = mem.i32, u8 = mem.u8;
    const o = sys.offsetsIndex, S = sys.slot;
    const contacts = i32[o + S.contacts] >> 2;
    const count = i32[o + S.contactCount];
    const W = this.physics.b2.B2_PARTICLE_CONTACT_WORDS;
    const n = sys.count;
    const stride = count > 600 ? (count / 300) | 0 : 1;
    let budget = 40;
    for (let c = (this.rand() * stride) | 0; c < count && budget > 0; c += stride) {
      const k = contacts + c * W;
      const a = i32[k], b = i32[k + 1];
      if (a >= n || b >= n) continue;
      const ma = u8[sys.colors + (a << 2) + 3], mb = u8[sys.colors + (b << 2) + 3];
      let rain = -1, mud = -1;
      if (ma === MAT_RAIN && mb === MAT_MUD) {
        rain = a;
        mud = b;
      } else if (mb === MAT_RAIN && ma === MAT_MUD) {
        rain = b;
        mud = a;
      } else continue;
      budget--;
      const cr = sys.colors + (rain << 2), cm = sys.colors + (mud << 2);
      u8[cr] = (u8[cr] + u8[cm] + 1) >> 1;
      u8[cr + 1] = (u8[cr + 1] + u8[cm + 1] + 1) >> 1;
      u8[cr + 2] = (u8[cr + 2] + u8[cm + 2] + 1) >> 1;
    }
  }

  // ------------------------------------------------------------------------------------ fruit
  private fruitRec(i: number) {
    const a = this.info.apples.length;
    return i < a ? this.info.apples[i] : this.info.chestnuts[i - a];
  }

  private hangPoint(i: number, out: Float64Array): void {
    const a = this.info.apples.length;
    const p = i < a ? this.info.spring.hang[i] : this.info.autumn.hang[CHESTNUT_HANG[i - a] ?? 0];
    out[0] = p[0];
    out[1] = p[1];
  }

  /** put fruit i back on its branch (kinematic, weightless) */
  private hang(i: number): void {
    const rec = this.fruitRec(i);
    const physics = this.physics;
    const b2 = physics.b2;
    b2.b2Body_SetType(rec.id, b2.b2BodyType.b2_kinematicBody);
    rec.gravity = false;
    this.hangPoint(i, this.v);
    const r = physics.r;
    r[0] = this.v[0];
    r[1] = this.v[1];
    r[2] = 1;
    r[3] = 0;
    physics.setTransform(rec);
    r[0] = 0;
    r[1] = 0;
    physics.setVelocity(rec.id);
    r[0] = 0;
    physics.setAngularVelocity(rec.id);
    this.fruitState[i] = F.Hanging;
    this.fruitTimer[i] = 0;
  }

  /** knock fruit i down (dynamic, with gravity) */
  knock(i: number): void {
    if (this.fruitState[i] !== F.Hanging) return;
    const rec = this.fruitRec(i);
    const physics = this.physics;
    const b2 = physics.b2;
    b2.b2Body_SetType(rec.id, b2.b2BodyType.b2_dynamicBody);
    rec.gravity = true;
    rec.awake = true;
    const tree = i < this.info.apples.length ? this.info.spring : this.info.autumn;
    const r = physics.r;
    const side = this.rand() - 0.5;
    const chestnut = i >= this.info.apples.length;
    // chestnuts are flung by the sneeze
    const kick = chestnut ? 4 + this.rand() * 3 : 0.6;
    r[0] = (tree.tx * (chestnut ? 1 : side) * kick + tree.upx * (chestnut ? 2 : 0.3)) * rec.mass;
    r[1] = (tree.ty * (chestnut ? 1 : side) * kick + tree.upy * (chestnut ? 2 : 0.3)) * rec.mass;
    physics.applyImpulse(rec.id, true);
    this.fruitState[i] = F.Fallen;
    this.fruitTimer[i] = 0;
    this.knocked++;
  }

  /** knock one hanging fruit in [from, to) (the first found from a random start) */
  private knockFrom(from: number, to: number): void {
    const n = to - from;
    if (n <= 0) return;
    const start = (this.rand() * n) | 0;
    for (let j = 0; j < n; j++) {
      const i = from + ((start + j) % n);
      if (this.fruitState[i] === F.Hanging) {
        this.knock(i);
        return;
      }
    }
  }

  /** a ground pound near a trunk knocks fruit and leaves loose (called by the game) */
  pound(x: number, y: number): void {
    const info = this.info;
    for (let t = 0; t < 2; t++) {
      const tree = t === 0 ? info.spring : info.autumn;
      const dx = x - tree.baseX, dy = y - tree.baseY;
      if (dx * dx + dy * dy < 4 * 4) {
        const a = info.apples.length;
        if (t === 0) {
          this.knockFrom(0, a);
          this.knockFrom(0, a);
        } else this.knockFrom(a, this.fruitCount);
        this.shake(tree, 8);
        if (t === 0) this.spring[4] = 1;
        else this.autumn[2] = 1;
      }
    }
    // leaves on the ground nearby jump up
    for (let i = 0; i < this.leafCount; i++) {
      if (!this.lrest[i]) continue;
      const dx = this.lx[i] - x, dy = this.ly[i] - y;
      if (dx * dx + dy * dy > 2.6 * 2.6) continue;
      this.liftLeaf(i, dx * 1.5, dy * 1.5);
    }
  }

  private fruitStep(): void {
    const dt = clock[1];
    const physics = this.physics;
    const field = physics.field;
    const w = this.witch;
    const info = this.info;
    const xf = physics.xf;
    const anyWind = field.winds[this.windBlow * WIND_STRIDE + Wind.ON] > 0 || field.winds[this.windInhale * WIND_STRIDE + Wind.ON] > 0
      || field.winds[this.windSneeze * WIND_STRIDE + Wind.ON] > 0;
    // Mizuha jumping up into a canopy knocks the nearest hanging fruit down and shakes leaves loose
    for (let t = 0; t < 2; t++) {
      const tree = t === 0 ? info.spring : info.autumn;
      const dx = w.x - tree.cx, dy = w.y - tree.cy;
      const r = tree.canopyR + 0.3;
      if (dx * dx + dy * dy < r * r && w.upSpeed > 2 && !w.onGround) {
        if (t === 0 && this.spring[4] <= 0.2) {
          this.spring[4] = 1;
          this.knockFrom(0, info.apples.length);
          this.shake(tree, 5);
        } else if (t === 1 && this.autumn[2] <= 0.2) {
          this.autumn[2] = 1;
          this.knockFrom(info.apples.length, this.fruitCount);
          this.shake(tree, 5);
        }
      }
    }
    for (let i = 0; i < this.fruitCount; i++) {
      const rec = this.fruitRec(i);
      const st = this.fruitState[i];
      const o = 4 * rec.index;
      if (st === F.Hanging) {
        // magic pulls hanging fruit off the branch
        if (physics.attractMode !== 0) {
          const dx = xf[o] - physics.attractX, dy = xf[o + 1] - physics.attractY;
          if (dx * dx + dy * dy < physics.attractRadius * physics.attractRadius) this.knock(i);
        }
        continue;
      }
      this.fruitTimer[i] += dt;
      if (st === F.Fallen) {
        // a sudden stop is a thunk (on the ground, a trunk, Mizuha)
        physics.velocity(rec, this.v);
        const sp = Math.sqrt(this.v[0] * this.v[0] + this.v[1] * this.v[1]);
        const prev = this.fruitSpeed[i];
        if (prev > 2 && prev - sp > 1.6) {
          sfx.a[0] = xf[o];
          sfx.a[1] = xf[o + 1];
          sfx.a[2] = prev / 8;
          sfx.push(i < info.apples.length ? Sfx.Apple : Sfx.Chestnut);
        }
        this.fruitSpeed[i] = sp;
        if (anyWind && rec.awake) {
          field.at[0] = xf[o];
          field.at[1] = xf[o + 1];
          field.windAt();
          if (field.wind[0] !== 0 || field.wind[1] !== 0) {
            const r = physics.r;
            r[0] = field.wind[0];
            r[1] = field.wind[1];
            r[2] = i < info.apples.length ? 1.6 : 1.2; // drag
            r[3] = 0.3; // lift
            physics.b2.b2Shape_ApplyWindFrom(rec.shapes[0], physics.mem.args, true);
          }
        }
        if (this.fruitTimer[i] > 28) {
          this.fruitState[i] = F.Fading;
          this.fruitTimer[i] = 0;
        }
      } else if (st === F.Fading) {
        this.fruitScale[i] = Math.max(0, 1 - this.fruitTimer[i]);
        if (this.fruitTimer[i] >= 1) {
          this.hang(i);
          this.fruitState[i] = F.Growing;
          this.fruitScale[i] = 0;
        }
      } else if (st === F.Growing) {
        this.fruitScale[i] = Math.min(1, this.fruitTimer[i] / 3);
        if (this.fruitTimer[i] >= 3) {
          this.fruitState[i] = F.Hanging;
          this.fruitScale[i] = 1;
        }
      }
    }
  }

  // ------------------------------------------------------------------------------------ leaves
  /** shake n leaves loose from a tree's canopy (recycling resting leaves, oldest first) */
  private shake(tree: TreeInfo, n: number): void {
    const spring = tree === this.info.spring;
    if (n >= 3) {
      sfx.a[0] = tree.cx;
      sfx.a[1] = tree.cy;
      sfx.a[2] = n / 8;
      sfx.push(Sfx.Leaves);
    }
    for (let j = 0; j < n; j++) {
      // the next resting leaf round the pool
      let i = -1;
      for (let s = 0; s < this.leafCount; s++) {
        const c = (this.nextLeaf + s) % this.leafCount;
        if (this.lrest[c]) {
          i = c;
          break;
        }
      }
      if (i < 0) return;
      this.nextLeaf = (i + 1) % this.leafCount;
      const a = this.rand() * 6.283, rr = Math.sqrt(this.rand()) * tree.canopyR * 0.85;
      this.lx[i] = tree.cx + Math.cos(a) * rr;
      this.ly[i] = tree.cy + Math.sin(a) * rr;
      this.lvx[i] = (this.rand() - 0.5) * 1.5;
      this.lvy[i] = (this.rand() - 0.5) * 1.5;
      this.lkind[i] = spring ? (this.rand() < 0.55 ? 1 : 0) : 2 + ((this.rand() * 3) | 0);
      this.lrest[i] = 0;
      this.lspin[i] = (this.rand() - 0.5) * 8;
    }
  }

  private liftLeaf(i: number, vx: number, vy: number): void {
    const P = this.info.planet;
    const dx = this.lx[i] - P.cx, dy = this.ly[i] - P.cy, d = Math.sqrt(dx * dx + dy * dy) || 1;
    this.lrest[i] = 0;
    this.lvx[i] = vx + (dx / d) * (1.5 + this.rand() * 1.5);
    this.lvy[i] = vy + (dy / d) * (1.5 + this.rand() * 1.5);
    this.lspin[i] = (this.rand() - 0.5) * 10;
  }

  private leafStep(): void {
    const dt = clock[1];
    const field = this.physics.field;
    const P = this.info.planet;
    const w = this.witch;
    const table = this.info.table;
    const tl = table.length - 1;
    const anyWind = field.winds[this.windBlow * WIND_STRIDE + Wind.ON] > 0 || field.winds[this.windInhale * WIND_STRIDE + Wind.ON] > 0
      || field.winds[this.windSneeze * WIND_STRIDE + Wind.ON] > 0;
    const feetX = w.x - w.upx * 0.85, feetY = w.y - w.upy * 0.85;
    const running = w.onGround && (w.vx * w.vx + w.vy * w.vy) > 6;
    const time = clock[2];
    const G = LEVEL.weather.gravity.g;
    for (let i = 0; i < this.leafCount; i++) {
      if (this.lrest[i]) {
        // kicked up when she runs through, lifted by a strong wind
        if (running) {
          const dx = this.lx[i] - feetX, dy = this.ly[i] - feetY;
          if (dx * dx + dy * dy < 0.5) {
            sfx.a[0] = feetX;
            sfx.a[1] = feetY;
            sfx.a[2] = 0.5;
            sfx.push(Sfx.Leaves);
            this.liftLeaf(i, w.vx * 0.6, w.vy * 0.6);
            continue;
          }
        }
        if (anyWind) {
          field.at[0] = this.lx[i];
          field.at[1] = this.ly[i];
          field.windAt();
          const wx = field.wind[0], wy = field.wind[1];
          if (wx * wx + wy * wy > 9 && this.chance() < (dt * 6) * 65536) this.liftLeaf(i, wx * 0.5, wy * 0.5);
        }
        continue;
      }
      // the field calls come first: no double local is live across a call (code V8 has not fully
      // optimized boxes such values)
      if (anyWind) {
        field.at[0] = this.lx[i];
        field.at[1] = this.ly[i];
        field.windAt();
      }
      let x = this.lx[i], y = this.ly[i];
      // the planet's own gravity, written inline (leaves stay well inside its full-strength shell)
      const gdx = x - P.cx, gdy = y - P.cy;
      const gd = Math.sqrt(gdx * gdx + gdy * gdy) || 1;
      const gx = -G * gdx / gd, gy = -G * gdy / gd;
      let ax = gx * 0.3, ay = gy * 0.3;
      let vx = this.lvx[i], vy = this.lvy[i];
      if (anyWind) {
        ax += (field.wind[0] - vx) * 2.4;
        ay += (field.wind[1] - vy) * 2.4;
      }
      // air drag (light leaves fall slowly) and a flutter across the fall direction
      ax -= vx * 0.9;
      ay -= vy * 0.9;
      const fl = Math.sin(time * 5 + i * 1.7) * 2.2;
      ax += -gy * 0.1 * fl;
      ay += gx * 0.1 * fl;
      vx += ax * dt;
      vy += ay * dt;
      x += vx * dt;
      y += vy * dt;
      this.la[i] += this.lspin[i] * dt;
      // settle on the ground
      const dx = x - P.cx, dy = y - P.cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      let u = (Math.atan2(dy, dx) + Math.PI) / 6.283185307179586;
      u -= Math.floor(u);
      const fu = u * tl;
      const iu = fu | 0;
      const ground = table[iu] + (table[iu + 1] - table[iu]) * (fu - iu) + 0.03;
      if (d < ground) {
        const k = (ground + ((i * 7) & 7) * 0.008) / d;
        x = P.cx + dx * k;
        y = P.cy + dy * k;
        const vn = (vx * dx + vy * dy) / d;
        if (vn < 0.6) {
          this.lrest[i] = 1;
          vx = 0;
          vy = 0;
        }
      } else if (d > P.radius + 25) {
        // blown off into space: back into a canopy
        this.lrest[i] = 1;
        this.lx[i] = x;
        this.ly[i] = y;
        this.shake(this.lkind[i] < 2 ? this.info.spring : this.info.autumn, 1);
        continue;
      }
      this.lx[i] = x;
      this.ly[i] = y;
      this.lvx[i] = vx;
      this.lvy[i] = vy;
    }
    this.streakStep();
  }

  /** wind streaks while the wind blows (pooled; a function of its own so its rarely taken branches do
   * not deoptimize the leaf loop) */
  private streakStep(): void {
    const dt = clock[1];
    const field = this.physics.field;
    this.streakTimer += dt;
    const W = field.winds;
    while (this.streakTimer > 0.03) {
      this.streakTimer -= 0.03;
      for (let s = 0; s < 3; s++) {
        const k = s === 0 ? this.windBlow : s === 1 ? this.windInhale : this.windSneeze;
        const o = k * WIND_STRIDE;
        const on = W[o + Wind.ON];
        if (on < 0.3 || this.rand() > on) continue;
        const range = W[o + Wind.RANGE];
        let sx: number, sy: number;
        if (W[o + Wind.SPEED] > 0) {
          const half = Math.acos(W[o + Wind.COS]);
          const a = Math.atan2(W[o + Wind.DY], W[o + Wind.DX]) + (this.rand() - 0.5) * 2 * half * 0.8;
          const d = 0.6 + this.rand() * range * 0.7;
          sx = W[o + Wind.X] + Math.cos(a) * d;
          sy = W[o + Wind.Y] + Math.sin(a) * d;
        } else {
          const a = this.rand() * 6.283, d = range * (0.35 + this.rand() * 0.45);
          sx = W[o + Wind.X] + Math.cos(a) * d;
          sy = W[o + Wind.Y] + Math.sin(a) * d;
        }
        const so = this.nextStreak * 5;
        this.nextStreak = (this.nextStreak + 1) % STREAKS;
        this.streaks[so] = sx;
        this.streaks[so + 1] = sy;
        this.streaks[so + 4] = 0.6;
      }
    }
    for (let s = 0; s < STREAKS; s++) {
      const so = s * 5;
      if (this.streaks[so + 4] <= 0) continue;
      this.streaks[so + 4] -= dt;
      field.at[0] = this.streaks[so];
      field.at[1] = this.streaks[so + 1];
      field.windAt();
      this.streaks[so + 2] = field.wind[0];
      this.streaks[so + 3] = field.wind[1];
      this.streaks[so] += field.wind[0] * dt;
      this.streaks[so + 1] += field.wind[1] * dt;
    }
  }

  // ------------------------------------------------------------------------------------ render
  /** fruit, leaves, the trees' faces, snores and wind streaks (world sprites) */
  render(b: SpriteBatch, atlas: Atlas): void {
    const parts = atlas.parts;
    const p = this.painter;
    const physics = this.physics;
    const xf = physics.xf;
    const time = clock[2];
    // fruit
    for (let i = 0; i < this.fruitCount; i++) {
      const rec = this.fruitRec(i);
      const o = 4 * rec.index;
      const apple = i < this.info.apples.length;
      const s = this.fruitScale[i];
      if (s <= 0.01) continue;
      const sway = this.fruitState[i] === F.Hanging || this.fruitState[i] === F.Growing ? 0.08 * Math.sin(time * 2 + i) : 0;
      p.r[0] = xf[o];
      p.r[1] = xf[o + 1];
      p.r[2] = xf[o + 2];
      p.r[3] = xf[o + 3];
      p.r[4] = 0;
      p.r[5] = 0;
      p.r[6] = sway;
      p.r[7] = p.r[8] = s;
      p.draw(b, apple ? parts['apple'] : parts['chestnut']);
    }
    // leaves and petals
    const leaf = parts['leaf'], petal = parts['petal'];
    for (let i = 0; i < this.leafCount; i++) {
      const kind = this.lkind[i];
      const c = LEAF_COLORS[kind];
      p.r[0] = this.lx[i];
      p.r[1] = this.ly[i];
      p.r[2] = Math.cos(this.la[i]);
      p.r[3] = Math.sin(this.la[i]);
      p.r[4] = 0;
      p.r[5] = 0;
      p.r[6] = 0;
      const flip = this.lrest[i] ? 1 : Math.cos(time * 6 + i);
      p.r[7] = 1.9 * (0.35 + 0.65 * Math.abs(flip));
      p.r[8] = 1.9;
      p.r[9] = c[0];
      p.r[10] = c[1];
      p.r[11] = c[2];
      p.r[12] = 255;
      p.tinted(b, kind === 1 ? petal : leaf);
    }
    this.drawSpringTree(b, parts);
    this.drawAutumnTree(b, parts);
    // snores
    const z = parts['zzz'];
    for (let i = 0; i < ZZZ; i++) {
      const o = i * 4;
      const life = this.zzz[o + 2];
      if (life <= 0) continue;
      const t = this.zzz[o + 3];
      const tree = this.info.autumn;
      p.frame(this.zzz[o], this.zzz[o + 1], tree.theta - Math.PI / 2 + 0.2 * Math.sin(t * 2));
      p.r[4] = 0;
      p.r[5] = 0;
      p.r[6] = 0;
      p.r[7] = p.r[8] = 2.0 + t * 1.1;
      p.r[9] = 230;
      p.r[10] = 240;
      p.r[11] = 255;
      p.r[12] = Math.min(255, life * 200) | 0;
      p.tinted(b, z);
    }
    // wind streaks
    for (let s = 0; s < STREAKS; s++) {
      const so = s * 5;
      const life = this.streaks[so + 4];
      if (life <= 0) continue;
      const vx = this.streaks[so + 2], vy = this.streaks[so + 3];
      const sp = Math.sqrt(vx * vx + vy * vy);
      if (sp < 0.5) continue;
      const q = b.args(SpriteMode.Glow, 235, 245, 255, (Math.min(1, life * 3) * Math.min(1, (0.6 - life) * 6) * 160) | 0);
      q[0] = this.streaks[so];
      q[1] = this.streaks[so + 1];
      q[2] = 0.25 + sp * 0.05;
      q[3] = 0.03;
      q[4] = Math.atan2(vy, vx);
      b.centred();
    }
  }

  /** eyes() arguments: face x, y, eye separation, scale */
  private readonly ea = new Float64Array(4);

  private eyes(b: SpriteBatch, parts: Record<string, Part>, tree: TreeInfo, mode: number): void {
    const fx = this.ea[0], fy = this.ea[1], sep = this.ea[2], scale = this.ea[3];
    // mode 0 open (tracking Mizuha), 1 shut (asleep / turning), 2 squeezed, 3 half lidded, 4 wide
    const p = this.painter;
    const w = this.witch;
    // where she is, in the face frame (x along the tangent, y up)
    const dx = w.x - tree.cx, dy = w.y - tree.cy;
    let ex = dx * tree.tx + dy * tree.ty, ey = dx * tree.upx + dy * tree.upy;
    const el = Math.sqrt(ex * ex + ey * ey) || 1;
    ex = -(ex / el) * 0.045 * scale;
    ey = (ey / el) * 0.04 * scale;
    for (let side = -1; side <= 1; side += 2) {
      p.r[4] = fx + side * sep;
      p.r[5] = fy;
      p.r[6] = mode === 2 ? side * -0.25 : 0;
      p.r[7] = p.r[8] = scale * (mode === 4 ? 1.2 : 1);
      if (mode === 1) p.draw(b, parts['eyeShut']);
      else if (mode === 2) p.draw(b, parts['eyeSqueeze']);
      else {
        p.draw(b, parts['eyeWhite']);
        p.r[4] = fx + side * sep + ex;
        p.r[5] = fy + ey;
        p.r[6] = 0;
        p.draw(b, parts['pupil']);
        if (mode === 3) {
          p.r[4] = fx + side * sep;
          p.r[5] = fy + 0.035 * scale;
          p.draw(b, parts['lid']);
        }
      }
    }
  }

  private drawSpringTree(b: SpriteBatch, parts: Record<string, Part>): void {
    const tree = this.info.spring;
    const sp = this.spring;
    const phase = sp[0] | 0;
    const t = sp[1] / K_TIME[phase];
    const p = this.painter;
    const xf = this.physics.xf, o = 4 * tree.canopy.index;
    p.r[0] = xf[o];
    p.r[1] = xf[o + 1];
    p.r[2] = xf[o + 2];
    p.r[3] = xf[o + 3];
    const face = sp[3];
    // (the canopy frame's x axis runs clockwise: the tree's tangent is -x)
    const fx = -face * tree.canopyR * 0.3, fy = 0.1;
    const squash = 1 - 0.35 * Math.abs(Math.sin(Math.PI * (phase === K.Turn ? t : 0)));
    const s = 3.0;
    // cheeks: puffed while inhaling, full while blowing
    const puff = phase === K.Inhale ? t : phase === K.Blow ? 1 - t * 0.6 : 0;
    for (let side = -1; side <= 1; side += 2) {
      p.r[4] = fx + side * 0.8 * squash;
      p.r[5] = fy - 0.38;
      p.r[6] = 0;
      p.r[7] = p.r[8] = 1.6 + puff * 1.3;
      p.draw(b, parts['cheek']);
    }
    {
      const ea = this.ea;
      ea[0] = fx;
      ea[1] = fy + 0.15;
      ea[2] = 0.52 * squash;
      ea[3] = s;
      this.eyes(b, parts, tree, phase === K.Turn ? 1 : phase === K.Inhale ? 4 : 0);
    }
    // leafy brows, raised while inhaling
    p.r[4] = fx;
    p.r[5] = fy + 0.62 + (phase === K.Inhale ? 0.1 : 0);
    p.r[6] = 0;
    p.r[7] = 2.8 * squash;
    p.r[8] = 2.6;
    p.r[9] = 90;
    p.r[10] = 160;
    p.r[11] = 70;
    p.r[12] = 255;
    p.tinted(b, parts['browsSoft']);
    // mouth: a pursed "o" pushed to the side he blows to
    p.r[4] = fx - (phase === K.Blow ? sp[2] * 0.32 : 0);
    p.r[5] = fy - 0.5;
    p.r[6] = 0;
    p.r[7] = p.r[8] = phase === K.Blow ? 3.2 : phase === K.Inhale ? 2.2 : 2.6;
    p.draw(b, phase === K.Blow ? parts['mouthBlow'] : phase === K.Inhale ? parts['mouthO'] : parts['mouthSmile']);
  }

  private drawAutumnTree(b: SpriteBatch, parts: Record<string, Part>): void {
    const tree = this.info.autumn;
    const au = this.autumn;
    const phase = au[0] | 0;
    const t = au[1] / G_TIME[phase];
    const p = this.painter;
    const xf = this.physics.xf, o = 4 * tree.canopy.index;
    p.r[0] = xf[o];
    p.r[1] = xf[o + 1];
    p.r[2] = xf[o + 2];
    p.r[3] = xf[o + 3];
    const fx = -0.45, fy = -0.05;
    const s = 2.5;
    // cheeks bulge while he holds his breath
    const bulge = phase === G.Inhale ? t * 0.8 : phase === G.Hold ? 0.8 + 0.25 * Math.sin(clock[2] * 18) * 0.3 + t * 0.4 : 0;
    for (let side = -1; side <= 1; side += 2) {
      p.r[4] = fx + side * 0.72;
      p.r[5] = fy - 0.38;
      p.r[6] = 0;
      p.r[7] = p.r[8] = 1.5 + bulge * 1.8;
      p.r[9] = 255;
      p.r[10] = 140;
      p.r[11] = 110;
      p.r[12] = 255;
      p.tinted(b, parts['cheek']);
    }
    const eyeMode = phase === G.Snore ? 1 : phase === G.Hold || phase === G.Sneeze ? 2 : phase === G.Inhale ? 4 : 3;
    {
      const ea = this.ea;
      ea[0] = fx;
      ea[1] = fy + 0.15;
      ea[2] = 0.48;
      ea[3] = s;
      this.eyes(b, parts, tree, eyeMode);
    }
    // bushy white brows
    p.r[4] = fx;
    p.r[5] = fy + 0.62;
    p.r[6] = 0;
    p.r[7] = 2.8;
    p.r[8] = 2.6;
    p.r[9] = 250;
    p.r[10] = 248;
    p.r[11] = 240;
    p.r[12] = 255;
    p.tinted(b, parts['browsSoft']);
    // mouth: snoring "o", a big round inhale, a sneeze
    const mouth = phase === G.Sneeze ? parts['mouthWide'] : phase === G.Inhale ? parts['mouthWide'] : phase === G.Hold ? parts['mouthGrumpy']
      : parts['mouthO'];
    p.r[4] = fx;
    p.r[5] = fy - 0.5;
    p.r[6] = 0;
    const snore = phase === G.Snore ? 1.4 + 0.5 * Math.sin(clock[2] * 2.8) : 1.8;
    p.r[7] = p.r[8] = phase === G.Inhale ? 1.6 + t * 0.8 : phase === G.Sneeze ? 2.6 : snore;
    p.draw(b, mouth);
    // a mossy moustache over it
    p.r[4] = fx;
    p.r[5] = fy - 0.3;
    p.r[6] = phase === G.Sneeze ? 0.15 * Math.sin(clock[2] * 40) : 0;
    p.r[7] = p.r[8] = 2.3;
    p.draw(b, parts['moustache']);
  }

  /** for the debug overlay and the stats */
  get springPhase(): number {
    return this.spring[0] | 0;
  }

  get autumnPhase(): number {
    return this.autumn[0] | 0;
  }

  /** world sprites under the clouds: the clouds themselves (soft puffs) */
  renderClouds(b: SpriteBatch): void {
    const info = this.info;
    const P = info.planet;
    const R = LEVEL.weather.radius + LEVEL.weather.cloudHeight;
    const time = clock[2];
    for (let k = 0; k < info.clouds.length; k++) {
      const t = info.clouds[k];
      // a grey rain cloud: a row of puffs, bigger in the middle, the top ones lighter
      for (let j = -3; j <= 3; j++) {
        const a = t + j * 0.045;
        const top = (j & 1) === 0 ? 0.35 : 0;
        const rr = R + top + 0.12 * Math.sin(time * 0.5 + k + j);
        const shade = 150 + top * 120 + 10 * Math.sin(k * 3.1 + j);
        const q = b.args(SpriteMode.Cloud, shade | 0, (shade + 8) | 0, (shade + 22) | 0, 235);
        q[0] = P.cx + Math.cos(a) * rr;
        q[1] = P.cy + Math.sin(a) * rr;
        q[2] = q[3] = 0.75 + 0.45 * Math.cos(j * 0.45);
        q[4] = 0;
        b.centred();
      }
    }
  }
}
