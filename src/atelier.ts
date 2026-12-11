// The toy atelier's behaviour: thick paint, rubber toys, and a spring hammock beside an elastic bridge.
//
// - Paint: b2_viscousParticle | b2_colorMixingParticle | b2_adhesiveParticle (thick, mixing where colours
//   meet, a little sticky: it clings to the canvas, the pen walls and her boots and creeps off them).
//   The wand's water spell sprays the selected colour here (the system's burst style); E at a vat (or the
//   paint button) picks its colour. Paint that leaves the vats gets a lifetime (so the count stays
//   bounded) and the spouts top the vats up again.
// - Rubber: elastic solid groups (triads restore their shape; solid groups push each other apart), so
//   the balls and blocks squash and spring back and bounce off each other. Mizuha bounces off them: when
//   she comes down onto rubber (rubber particles under her feet), she is sent back up with 0.75 of her
//   speed (so the bounces die down), and jump works while she stands on a toy. Each toy boings when it
//   stops short.
// - The spring hammock: b2_springParticle pairs (only between neighbours closer than a particle
//   diameter: a square lattice without diagonals, so it shears and hangs like a net) anchored by wall
//   particles at its ends, beside an elastic bridge of the same span (b2_elasticParticle triads, which
//   keep its shape: it stays straight). The spring pairs are drawn as copper wires; a plucked hammock
//   twangs.
import type { b2ParticleGroupId } from 'liquidfun3-wasm';
import type { Physics } from './physics/physics';
import type { Particles } from './physics/particles';
import type { Witch, CharacterInput } from './physics/character';
import { fillAtelier, paintFlags, type AtelierInfo } from './level/buildAtelier';
import { MAT_PAINT_THICK, MAT_RUBBER, MAT_SPRING, Surface } from './physics/materials';
import { SpriteMode, type SpriteBatch } from './render/batches';
import type { Sparkles } from './render/effects';
import { clock } from './math';
import { MATERIALS } from './level/labLevel';
import { Sfx, sfx } from './audio/events';

const PAINT_NAMES = ['red', 'yellow', 'blue'];
const PROMPTS = ['E / ✋ pick red paint', 'E / ✋ pick yellow paint', 'E / ✋ pick blue paint'];

export class Atelier {
  /** Surface.Rubber while she stands on a toy, else 0 (the footsteps) */
  underfoot = 0;
  /** the colour the wand's water spell sprays here (0 red, 1 yellow, 2 blue) */
  paint = 0;
  /** paint in each vat after the last step */
  readonly vatCount = new Int32Array(3);
  strayPaint = 0;
  bounces = 0;
  /** rubber under her feet, its mean speed along her up */
  private rubberFeet = 0;
  private rubberVn = 0.5;
  private toys: (b2ParticleGroupId | null)[] = [];
  private readonly toySpeed: Float32Array;
  private scan = 0;
  private bounceCooldown = 0.5;
  /** the hammock: drawn wires, the stretch measure (0..1) and its peak since the last twang */
  wires = 0;
  stretch = 0.5;
  private stretchPeak = 0.5;
  private nearVat = -1;

  constructor(private readonly physics: Physics, private readonly sys: Particles, readonly info: AtelierInfo,
    private readonly witch: Witch, private readonly sparkles: Sparkles) {
    sys.trackLifetimes = true;
    // (thick paint: the water spell sprays less of it than water)
    sys.burstScale = 0.4;
    this.toys = fillAtelier(physics.b2, sys, info);
    this.toySpeed = new Float32Array(this.toys.length);
    this.stretch = 0;
    this.stretchPeak = 0;
    this.rubberVn = 0;
    this.bounceCooldown = 0;
    this.spoutAcc = 0;
    this.setPaint(0, false);
    sys.onStep = () => this.postStep();
  }

  /** called when the colour changes (the HUD's paint button) */
  onPaint: (() => void) | null = null;

  /** the wand sprays this colour on the atelier (and a chime) */
  setPaint(k: number, chime = true): void {
    this.paint = k;
    if (this.onPaint) this.onPaint();
    const c = this.info.vatColors[k], bs = this.sys.burstStyle;
    bs[0] = c[0];
    bs[1] = c[1];
    bs[2] = c[2];
    bs[3] = MAT_PAINT_THICK;
    bs[4] = paintFlags(this.sys.flags);
    if (!chime) return;
    const a = sfx.a;
    a[0] = this.witch.x;
    a[1] = this.witch.y;
    a[2] = 1;
    a[3] = 10 + k;
    sfx.push(Sfx.PaintSplat);
  }

  /** the paint button's label */
  paintLabel(): string {
    return '🎨 Paint: ' + PAINT_NAMES[this.paint];
  }

  /** E / ✋ at a vat: pick its colour; true if used */
  use(): boolean {
    if (this.nearVat < 0) return false;
    this.setPaint(this.nearVat);
    return true;
  }

  /** what E would do here ('' for nothing; constant strings) */
  prompt(): string {
    return this.nearVat >= 0 ? PROMPTS[this.nearVat] : '';
  }

  /** everything back as it was (the context button) */
  reset(): void {
    const b2 = this.physics.b2, id = this.sys.systemId;
    const n = b2.b2ParticleSystem_GetParticleCount(id);
    for (let i = 0; i < n; i++) b2.b2ParticleSystem_DestroyParticle(id, i);
    this.toys = fillAtelier(b2, this.sys, this.info);
    const a = sfx.a;
    a[0] = this.info.planet.cx;
    a[1] = this.info.planet.cy;
    a[2] = 1;
    sfx.push(Sfx.Refill);
  }

  /** before the step (before she moves): bounces off rubber, jumping off a toy, the vats' spouts */
  step(ci: CharacterInput): void {
    const sys = this.sys;
    if (sys.paused) {
      this.underfoot = 0;
      this.nearVat = -1;
      return;
    }
    const dt = clock[1], w = this.witch;
    if (this.bounceCooldown > 0) this.bounceCooldown -= dt;
    // which vat she stands by or under (E picks its colour)
    this.nearVat = -1;
    const v = this.info.vats;
    for (let k = 0; k < 3; k++) {
      const o = 6 * k, dx = w.x - v[o], dy = w.y - v[o + 1];
      const lx = dx * v[o + 2] + dy * v[o + 3], ly = dx * v[o + 4] + dy * v[o + 5];
      if (lx > -0.72 && lx < 0.72 && ly > -0.5 && ly < 3) this.nearVat = k;
    }
    // rubber under her: bounce back up when she comes down onto it; jump works on it
    if (this.rubberFeet >= 5 && !w.onGround && this.bounceCooldown <= 0) {
      const vn = w.upSpeed - this.rubberVn;
      if (vn < -2.6) {
        const out = -vn * 0.75 + this.rubberVn;
        // (whole m/s: the field starts as a small integer, and a fraction stored into it would change its
        // representation and deoptimise her controller)
        w.bounceQueued = out > 13 ? 13 : (out + 0.5) | 0;
        this.bounceCooldown = 0.25;
        this.bounces++;
        const a = sfx.a;
        a[0] = w.x - w.upx * 0.8;
        a[1] = w.y - w.upy * 0.8;
        a[2] = -vn / 10;
        a[3] = this.bounces & 3;
        sfx.push(Sfx.Boing);
        this.puff();
      } else if (ci.jumpPressed) {
        w.bounceQueued = 10;
        this.bounceCooldown = 0.25;
        w.jumps++;
      }
    }
    // the spouts top the vats up
    for (let k = 0; k < 3; k++) {
      if (this.vatCount[k] < this.info.vatTarget * 0.72) this.spout(k, dt);
    }
    this.toysStep();
  }

  private spoutAcc = 0.5;
  /** a dribble of paint from vat k's spout */
  private spout(k: number, dt: number): void {
    this.spoutAcc += dt * 30;
    if (this.spoutAcc < 1) return;
    this.spoutAcc -= 1;
    const s = this.info.spouts, c = this.info.vatColors[k], ea = this.sys.emitArgs;
    ea[0] = s[4 * k] + (Math.random() - 0.5) * 0.08;
    ea[1] = s[4 * k + 1];
    ea[2] = s[4 * k + 2] * 1.5;
    ea[3] = s[4 * k + 3] * 1.5;
    ea[4] = c[0];
    ea[5] = c[1];
    ea[6] = c[2];
    ea[7] = MAT_PAINT_THICK;
    ea[8] = paintFlags(this.sys.flags);
    ea[9] = 0;
    this.sys.emit();
  }

  /** a toy that stops short (a bounce off the floor, a wall, another toy) boings */
  private toysStep(): void {
    const b2 = this.physics.b2, mem = this.physics.mem, f = mem.f64, s = mem.s;
    for (let k = 0; k < this.toys.length; k++) {
      const g = this.toys[k];
      if (g === null || !b2.b2ParticleGroup_IsValid(g)) continue;
      b2.b2ParticleGroup_GetStateInto(g, mem.scratch);
      const vx = f[s + 2], vy = f[s + 3];
      const sp = Math.sqrt(vx * vx + vy * vy);
      const prev = this.toySpeed[k];
      if (prev > 2.4 && sp < prev * 0.55) {
        const a = sfx.a;
        a[0] = f[s];
        a[1] = f[s + 1];
        a[2] = prev / 12;
        a[3] = k;
        sfx.push(Sfx.Boing);
      }
      this.toySpeed[k] = sp;
    }
  }

  /** a little puff of paint-coloured sparkles under her feet */
  private puff(): void {
    const w = this.witch;
    for (let j = 0; j < 10; j++) {
      const a = (j / 10 - 0.5) * 2.6;
      const e = this.sparkles.a;
      e[0] = w.x - w.upx * 0.85;
      e[1] = w.y - w.upy * 0.85;
      e[2] = (w.upx * Math.cos(a) - w.upy * Math.sin(a)) * 2.5;
      e[3] = (w.upy * Math.cos(a) + w.upx * Math.sin(a)) * 2.5;
      e[4] = 0.45;
      e[5] = 0.09;
      e[6] = 255;
      e[7] = 200 + (j & 3) * 10;
      e[8] = 140 + (j & 1) * 80;
      this.sparkles.emit();
    }
  }

  /** after the step: paint per vat, stray paint wears off, rubber under her feet */
  private postStep(): void {
    const sys = this.sys, mem = this.physics.mem, f32 = mem.f32, u8 = mem.u8, i32 = mem.i32;
    const w = this.witch, v = this.info.vats;
    const fx = w.x - w.upx * 0.87, fy = w.y - w.upy * 0.87;
    const n = sys.count;
    let c0 = 0, c1 = 0, c2 = 0, stray = 0, marked = 0, rub = 0, rvn = 0;
    const slice = (n >> 3) + 1;
    const end = this.scan + slice > n ? n : this.scan + slice;
    const exp = sys.expirations;
    const lo = MATERIALS.atelier.vats.height - 0.05, hi = lo + MATERIALS.atelier.vats.depth + 0.4, hw = MATERIALS.atelier.vats.half + 0.12;
    for (let i = 0; i < n; i++) {
      const mat = u8[sys.colors + (i << 2) + 3];
      const x = f32[sys.positions + 2 * i], y = f32[sys.positions + 2 * i + 1];
      if (mat === MAT_RUBBER) {
        const dx = x - fx, dy = y - fy;
        if (dx * dx + dy * dy < 0.5 * 0.5) {
          rub++;
          rvn += f32[sys.velocities + 2 * i] * w.upx + f32[sys.velocities + 2 * i + 1] * w.upy;
        }
        continue;
      }
      if (mat !== MAT_PAINT_THICK) continue;
      // in a vat (its local frame: across, up)
      let vat = -1;
      for (let k = 0; k < 3; k++) {
        const o = 6 * k, dx = x - v[o], dy = y - v[o + 1];
        const lx = dx * v[o + 2] + dy * v[o + 3], ly = dx * v[o + 4] + dy * v[o + 5];
        if (lx > -hw && lx < hw && ly > lo && ly < hi) { vat = k; break; }
      }
      if (vat === 0) { c0++; continue; }
      if (vat === 1) { c1++; continue; }
      if (vat === 2) { c2++; continue; }
      stray++;
      if (i >= this.scan && i < end && marked < 40 && exp > 0 && i32[exp + i] <= 0) {
        this.physics.b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 18 + (i & 15));
        marked++;
      }
    }
    this.scan = end >= n ? 0 : end;
    this.vatCount[0] = c0;
    this.vatCount[1] = c1;
    this.vatCount[2] = c2;
    this.strayPaint = stray;
    this.rubberFeet = rub;
    this.rubberVn = rub > 0 ? rvn / rub : 0;
    this.underfoot = rub >= 5 ? Surface.Rubber : 0;
  }

  /** the hammock's spring pairs as copper wires (over the fluid pass); its stretch and twang */
  render(batch: SpriteBatch): void {
    const sys = this.sys;
    if (sys.paused || sys.pairCount === 0) {
      this.stretch = 0;
      return;
    }
    const mem = this.physics.mem, i32 = mem.i32, f32 = mem.f32, u8 = mem.u8;
    const n = sys.count, pr = sys.pairs, count = sys.pairCount, pos = sys.positions;
    let drawn = 0, sum = 0;
    for (let k = 0; k < count; k++) {
      const o = pr + k * 5;
      const a = i32[o], b = i32[o + 1];
      if (a >= n || b >= n || u8[sys.colors + (a << 2) + 3] !== MAT_SPRING) continue;
      const ax = f32[pos + 2 * a], ay = f32[pos + 2 * a + 1], bx = f32[pos + 2 * b], by = f32[pos + 2 * b + 1];
      const dx = bx - ax, dy = by - ay;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-4) continue;
      const rest = f32[o + 4];
      const ratio = rest > 1e-4 ? len / rest : 1;
      if (ratio > 1.05) sum += ratio - 1;
      drawn++;
      // a wire: brighter (and thinner) the more it is stretched
      const hot = ratio > 1.6 ? 1 : ratio > 1 ? (ratio - 1) / 0.6 : 0;
      const wd = 0.035 * (1.2 - 0.5 * hot);
      const q = batch.args(SpriteMode.Strand, 205 + (hot * 50) | 0, 135 + (hot * 80) | 0, 60 + (hot * 60) | 0, 235);
      const nx = -dy / len * wd, ny = dx / len * wd;
      q[0] = ax - nx * 0.5;
      q[1] = ay - ny * 0.5;
      q[2] = dx;
      q[3] = dy;
      q[4] = nx;
      q[5] = ny;
      batch.quad();
    }
    this.wires = drawn;
    const st = drawn > 0 ? sum / (drawn * 0.08) : 0;
    this.stretch = st > 1 ? 1 : st;
    // a twang when a stretch is let go (the stretch falls well below its peak)
    if (this.stretch > this.stretchPeak) this.stretchPeak = this.stretch;
    else if (this.stretchPeak > 0.45 && this.stretch < this.stretchPeak * 0.4) {
      const a = sfx.a;
      a[0] = this.info.planet.cx + Math.cos(this.info.springAngle) * (this.info.planet.radius + 2);
      a[1] = this.info.planet.cy + Math.sin(this.info.springAngle) * (this.info.planet.radius + 2);
      a[2] = this.stretchPeak;
      sfx.push(Sfx.Twang);
      this.stretchPeak = this.stretch;
    } else this.stretchPeak -= (this.stretchPeak - this.stretch) * 0.02;
  }
}
