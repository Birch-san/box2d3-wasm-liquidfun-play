// The gum planet's behaviour: blobs that cling under the wafer ledge, the gumball machine, stray gum
// that wears off, and the gum's strings (drawn) and their creaks and snaps (for the sound).
//
// Gum is b2_gumParticle | b2_adhesiveParticle (+ viscous): the library bonds touching gum particles
// with plastic springs that break when stretched past gumBreakStretch and re-form wherever gum touches
// gum, and sticks adhesive particles to the shapes they touch with a bounded force. Everything else
// here is upkeep and presentation:
// - Blobs: when the gum under the ledge runs low, a blob is created a little below it and thrown up
//   at it (a blob only sticks when it arrives at a surface); it clings, sags and drips in strings.
// - Gum that ends up anywhere but a puddle or under the ledge (dripped, carried on her boots or a
//   jawbreaker) gets a lifetime: it wears off after a while, and the ledge is refilled.
// - Jawbreakers: a fixed pool of bouncy balls (restitution 0.75 on the candy) the machine shoots out
//   now and then; they bounce off the candy and stick in the gum. A ball that has been out for a
//   while goes back into the pool.
// - Strings: every frame the bonds (b2ParticleSystem_GetBufferOffsets' gumBonds slot, read in place)
//   that are stretched beyond a particle's diameter are drawn as thin strands over the fluid pass;
//   the same pass measures how stretched the gum is (the creak) and how many stretched bonds
//   vanished since the last frame (the snaps).
import type { Physics } from './physics/physics';
import type { Particles } from './physics/particles';
import type { GumInfo } from './level/buildGum';
import { SpriteMode, type SpriteBatch } from './render/batches';
import { MAT_GUM, gumFlags } from './physics/materials';
import { clock } from './math';
import { LEVEL } from './level/level';
import { Sfx, sfx } from './audio/events';

const BLOB_POINTS = 64;
const MAX_STRINGS = 2600;

export class Gum {
  /** gum under the ledge, in the puddles and elsewhere after the last step */
  ledgeGum = 0;
  puddleGum = 0;
  strayGum = 0;
  /** strings drawn last frame, and the stretch measure for the creak (0..1) and where it is */
  strings = 0;
  stretch = 0;
  stretchX = 0;
  stretchY = 0;
  private stretchedPrev = 0;
  snaps = 0;
  private blobTimer = 3;
  private blobIndex = 0;
  private ballTimer = 2;
  private readonly ballAge: Float32Array;
  private readonly ballOut: Uint8Array;
  private readonly ballPrevSpeed: Float32Array;
  private seed = 9001;
  private scan = 0;
  private readonly v = new Float64Array(2);
  /** blob shape (local points, a disc), reused */
  private readonly blob = new Float32Array(BLOB_POINTS * 2);
  private blobCount = 0;

  constructor(private readonly physics: Physics, private readonly system: Particles, readonly info: GumInfo) {
    this.ballAge = new Float32Array(info.balls.length);
    this.ballOut = new Uint8Array(info.balls.length);
    this.ballPrevSpeed = new Float32Array(info.balls.length);
    system.onStep = () => this.gumStep();
    // a flattened blob (an ellipse, 2.4 : 1) of points at the particle stride: a wide top, so plenty
    // of it touches the ledge when it arrives
    const s = system.stride;
    let n = 0;
    for (let y = -3; y <= 3 && n < BLOB_POINTS; y++) {
      for (let x = -5; x <= 5 && n < BLOB_POINTS; x++) {
        // (a teardrop: wide at the top, narrow below)
        const half = 5.5 - (3 - y) * 0.55;
        if (x * x > half * half || (y < -2 && x * x > 4)) continue;
        this.blob[2 * n] = x * s;
        this.blob[2 * n + 1] = y * s;
        n++;
      }
    }
    this.blobCount = n;
  }

  private rand(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** before the step: the machine and its jawbreakers, a new blob when the ledge runs low */
  step(): void {
    if (this.system.paused) return;
    const dt = clock[1];
    this.ballsStep();
    this.ballTimer -= dt;
    if (this.ballTimer <= 0) {
      this.ballTimer = 5 + this.rand() * 4;
      for (let k = 0; k < this.info.balls.length; k++) {
        if (this.ballOut[k]) continue;
        this.shoot(k);
        break;
      }
    }
    this.blobTimer -= dt;
    if (this.blobTimer <= 0) {
      this.blobTimer = 4;
      const want = LEVEL.budget.gumBlobs * this.blobCount * 1.6;
      if (this.ledgeGum < want && this.system.count < this.system.maxCount - this.blobCount * 3) this.throwBlob();
    }
  }

  /**
   * the jawbreakers that are out: a clack when one stops suddenly (squared speeds, no square root),
   * back into the pool when old or lost (a small function of its own: per step code that stays in
   * V8's baseline tiers boxes every double it computes)
   */
  private ballsStep(): void {
    const info = this.info, physics = this.physics, xf = physics.xf, v = this.v;
    const cx = info.planet.cx, cy = info.planet.cy, dt = clock[1];
    for (let k = 0; k < info.balls.length; k++) {
      if (!this.ballOut[k]) continue;
      const rec = info.balls[k];
      this.ballAge[k] += dt;
      physics.velocity(rec, v);
      const sp2 = v[0] * v[0] + v[1] * v[1];
      const prev2 = this.ballPrevSpeed[k];
      // (a drop of more than ~2.2 m/s from a speed above it: prev2 > 4.84 and sp2 < 0.45 prev2)
      if (prev2 > 4.84 && sp2 < prev2 * 0.45) this.clack(k, prev2);
      this.ballPrevSpeed[k] = sp2;
      const o = 4 * rec.index;
      const dx = xf[o] - cx, dy = xf[o + 1] - cy;
      if (this.ballAge[k] > 40 || dx * dx + dy * dy > 900) this.retire(k);
    }
  }

  private clack(k: number, prev2: number): void {
    const rec = this.info.balls[k], xf = this.physics.xf, o = 4 * rec.index;
    const a = sfx.a;
    a[0] = xf[o];
    a[1] = xf[o + 1];
    a[2] = Math.sqrt(prev2) / 8;
    a[3] = k;
    sfx.push(Sfx.Jawbreaker);
  }

  private retire(k: number): void {
    const rec = this.info.balls[k];
    this.ballOut[k] = 0;
    this.physics.b2.b2Body_Disable(rec.id);
    this.physics.refreshBody(rec);
  }

  /** a jawbreaker out of the chute, towards the puddles */
  private shoot(k: number): void {
    const info = this.info, physics = this.physics, rec = info.balls[k];
    const r = physics.r;
    r[0] = info.spoutX;
    r[1] = info.spoutY;
    r[2] = 1;
    r[3] = 0;
    physics.b2.b2Body_Enable(rec.id);
    physics.setTransform(rec);
    // up and counter-clockwise along the surface
    const ux = info.spoutUx, uy = info.spoutUy, tx = -uy, ty = ux;
    const along = 4 + this.rand() * 3, up = 3 + this.rand() * 3;
    r[0] = tx * along + ux * up;
    r[1] = ty * along + uy * up;
    physics.setVelocity(rec.id);
    rec.awake = true;
    this.ballOut[k] = 1;
    this.ballAge[k] = 0;
    this.ballPrevSpeed[k] = along * along + up * up;
    const a = sfx.a;
    a[0] = info.spoutX;
    a[1] = info.spoutY;
    a[2] = 0.6;
    a[3] = -1;
    sfx.push(Sfx.Jawbreaker);
  }

  /** a gum blob thrown up at the ledge's underside (it sticks when it arrives) */
  private throwBlob(): void {
    const info = this.info, P = info.planet;
    // two spots: new gum fuses into what already hangs there, until the drop grows too heavy and
    // stretches down into a string and drips
    const t = info.ledgeAngle + ((this.blobIndex & 1) * 2 - 1) * info.ledgeHalf * 0.45 + (this.rand() - 0.5) * 0.04;
    const r = info.ledgeR - 0.55;
    const ux = Math.cos(t), uy = Math.sin(t), tx = -uy, ty = ux;
    const cx = P.cx + ux * r, cy = P.cy + uy * r;
    const n = this.blobCount, pts = new Float32Array(n * 2); // (a rare event: a few seconds apart)
    for (let i = 0; i < n; i++) {
      const lx = this.blob[2 * i], ly = this.blob[2 * i + 1];
      pts[2 * i] = cx + tx * lx + ux * ly;
      pts[2 * i + 1] = cy + ty * lx + uy * ly;
    }
    const c = info.blobColors[this.blobIndex++ % info.blobColors.length];
    this.system.createGroup(pts, {
      flags: gumFlags(this.system.flags), color: c, material: MAT_GUM, jitter: 8, vx: ux * 4.5, vy: uy * 4.5,
    });
    const a = sfx.a;
    a[0] = cx;
    a[1] = cy;
    a[2] = 0.7;
    sfx.push(Sfx.GumSplat);
  }

  /** after the step: count the gum where it belongs; stray gum gets a lifetime (it wears off) */
  private gumStep(): void {
    const sys = this.system, info = this.info, P = info.planet;
    const mem = this.physics.mem;
    const u8 = mem.u8, f32 = mem.f32;
    const n = sys.count;
    const pd = info.puddles;
    const np = pd.length / 3;
    const lc = Math.cos(info.ledgeAngle), ls = Math.sin(info.ledgeAngle), lcos = Math.cos(info.ledgeHalf + 0.05);
    const lr0 = (info.ledgeR - 1.6) * (info.ledgeR - 1.6), lr1 = (info.ledgeR + 0.2) * (info.ledgeR + 0.2);
    let ledge = 0, puddle = 0, stray = 0, marked = 0;
    const slice = (n / 8 | 0) + 1;
    const end = this.scan + slice > n ? n : this.scan + slice;
    for (let i = 0; i < n; i++) {
      const co = sys.colors + (i << 2);
      if (u8[co + 3] !== MAT_GUM) continue;
      const x = f32[sys.positions + 2 * i] - P.cx, y = f32[sys.positions + 2 * i + 1] - P.cy;
      const d2 = x * x + y * y, d = Math.sqrt(d2);
      if (d2 > lr0 && d2 < lr1 && x * lc + y * ls > lcos * d) {
        ledge++;
        continue;
      }
      let inPuddle = false;
      for (let k = 0; k < np; k++) {
        const a = pd[3 * k], half = pd[3 * k + 1], brim = pd[3 * k + 2];
        if (d > brim + 0.5) continue;
        if (x * Math.cos(a) + y * Math.sin(a) > Math.cos(half + 0.06) * d) {
          inPuddle = true;
          break;
        }
      }
      if (inPuddle) {
        puddle++;
        continue;
      }
      stray++;
      if (i >= this.scan && i < end && marked < 40 && (u8[co] & 1) === 0) {
        u8[co] |= 1;
        this.physics.b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 6 + ((i * 29) & 7) * 0.6);
        marked++;
      }
    }
    this.scan = end >= n ? 0 : end;
    this.ledgeGum = ledge;
    this.puddleGum = puddle;
    this.strayGum = stray;
  }

  /**
   * the strings: stretched bonds as thin strands (over the fluid pass); also the stretch measure and
   * the snaps for the sound
   */
  render(batch: SpriteBatch): void {
    const sys = this.system;
    if (sys.paused || sys.gumBondCount === 0) {
      this.stretch = 0;
      return;
    }
    const mem = this.physics.mem, i32 = mem.i32, f32 = mem.f32, u8 = mem.u8;
    const n = sys.count, gb = sys.gumBonds, count = sys.gumBondCount;
    const pos = sys.positions;
    const dia = sys.radius * 2;
    let drawn = 0, stretched = 0, sx = 0, sy = 0, sum = 0;
    for (let k = 0; k < count; k++) {
      const o = gb + k * 5;
      const a = i32[o], b = i32[o + 1];
      if (a >= n || b >= n) continue;
      const ax = f32[pos + 2 * a], ay = f32[pos + 2 * a + 1], bx = f32[pos + 2 * b], by = f32[pos + 2 * b + 1];
      const dx = bx - ax, dy = by - ay;
      const len = Math.sqrt(dx * dx + dy * dy);
      // (shorter bonds are inside the gum the fluid pass already draws; strands fade in from 1.3 to 1.7
      // diameters, where the fluid pass breaks a chain of particles into beads)
      if (len < dia * 1.3) continue;
      const rest = f32[o + 4];
      const ratio = rest > 1e-4 ? len / rest : 1;
      if (ratio > 1.35) {
        stretched++;
        sx += ax;
        sy += ay;
        sum += ratio > 2.35 ? 1 : ratio - 1.35;
      }
      if (drawn >= MAX_STRINGS) continue;
      drawn++;
      // a strand: thinner the more it is stretched, in the gum's own colour, slightly lighter
      const w = 0.06 * Math.sqrt(rest > 1e-4 ? rest / len : 1);
      const co = sys.colors + (a << 2);
      const fade = (len - dia * 1.3) / (dia * 0.4);
      const q = batch.args(SpriteMode.Strand, u8[co] + ((255 - u8[co]) >> 2), u8[co + 1] + ((255 - u8[co + 1]) >> 2),
        u8[co + 2] + ((255 - u8[co + 2]) >> 2), fade >= 1 ? 235 : (235 * fade) | 0);
      const nx = -dy / len * w, ny = dx / len * w;
      q[0] = ax - nx * 0.5;
      q[1] = ay - ny * 0.5;
      q[2] = dx;
      q[3] = dy;
      q[4] = nx;
      q[5] = ny;
      batch.quad();
    }
    this.strings = drawn;
    const s = sum / 8;
    this.stretch = s > 1 ? 1 : s;
    if (stretched > 0) {
      this.stretchX = sx / stretched;
      this.stretchY = sy / stretched;
    }
    // snaps: stretched bonds that are gone (broken) since the last frame
    const lost = this.stretchedPrev - stretched;
    if (lost >= 2 && this.stretchedPrev >= 3) {
      this.snaps++;
      const e = sfx.a;
      e[0] = this.stretchX;
      e[1] = this.stretchY;
      e[2] = lost / 12;
      sfx.push(Sfx.GumSnap);
    }
    this.stretchedPrev = stretched;
  }

  /** the debug overlay: the ledge zone and the puddles' brims */
  drawDebug(batch: SpriteBatch): void {
    const info = this.info, P = info.planet, pd = info.puddles;
    for (let k = 0; k < pd.length / 3; k++) {
      for (let i = 0; i <= 12; i++) {
        const t = pd[3 * k] - pd[3 * k + 1] + (2 * pd[3 * k + 1] * i) / 12;
        const q = batch.args(SpriteMode.Glow, 255, 120, 200, 200);
        q[0] = P.cx + Math.cos(t) * pd[3 * k + 2];
        q[1] = P.cy + Math.sin(t) * pd[3 * k + 2];
        q[2] = q[3] = 0.1;
        q[4] = 0;
        batch.centred();
      }
    }
    for (let i = 0; i <= 12; i++) {
      const t = info.ledgeAngle - info.ledgeHalf + (2 * info.ledgeHalf * i) / 12;
      const q = batch.args(SpriteMode.Glow, 255, 220, 120, 200);
      q[0] = P.cx + Math.cos(t) * (info.ledgeR - 1.6);
      q[1] = P.cy + Math.sin(t) * (info.ledgeR - 1.6);
      q[2] = q[3] = 0.1;
      q[4] = 0;
      batch.centred();
    }
  }
}
