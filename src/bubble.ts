// The bubble-bath planet's behaviour: the trampoline, the tub's upkeep and the soap bubbles.
//
// Trampoline: the bed is a row of kinematic segments over a pit, driven by a one-dimensional
// spring-damper model of its deflection d (positive down) at the point where Mizuha stands (the bed's
// shape is a soft V between the two ends with its tip under her). She stands on the segments like on
// any ground (the pogo joint and the ground ray see them; the segments' velocities are set every step,
// so her jump and the ground velocity under her are right). Landing hands her downward speed to the
// bed; the bed carries her down and back up; on the way up, past its rest point, she is launched with
// the bed's speed (bounceQueued, the same path as the lava bounce). Holding (or pressing) jump while
// the bed is loaded pumps it: each bounce gains a little, up to a cap that keeps the peak inside the
// planet's full-strength gravity shell; without pumping the bounces die down and she ends up standing.
// A particle membrane was considered, but the ground ray and the pogo joint only see shapes, and a
// fast fall tunnels through a thin layer of particles: the kinematic bed is the reliable choice. The
// bed's segments do push the foam, the water and the ducks.
//
// Tub: bath water and foam in one light particle system. The foam's lightness and its floating on the
// water come from the field pass (GravityField.bath). What is splashed out of the tub is given a
// lifetime (it pops / soaks away) and the golden tap tops the tub up to its starting counts.
//
// Soap bubbles: a small pool of sprites that rise from the foam, wobble and pop (when old, when she
// touches them, or under the magic).
//
// Everything lives in typed arrays and preallocated bodies: nothing is allocated per step.
import type { Physics } from './physics/physics';
import type { Particles } from './physics/particles';
import type { Witch, CharacterInput } from './physics/character';
import type { BubbleInfo } from './level/buildBubble';
import type { Sparkles } from './render/effects';
import { SpriteMode, type SpriteBatch } from './render/batches';
import { MAT_FOAM, MAT_WATER } from './physics/materials';
import { clock } from './math';
import { Sfx, sfx } from './audio/events';

const K_LOADED = 80;
const K_FREE = 420;
const MAX_BOUNCE = 15.5;
const BUBBLES = 28;

export class Bubble {
  /** bed deflection (m, down) and its rate */
  d = 0;
  vd = 0;
  /** where along the bed the dip is (arc metres from the centre) */
  uc = 0;
  /** she stands on the bed */
  on = false;
  private pumped = false;
  /** successive bounces (the sound climbs an arpeggio) */
  bounces = 0;
  private sinceBounce = 99;
  /** her downward speed in the previous step (the pogo has already slowed her by the step she is on) */
  private fall = 0;
  /** seconds since the last launch (she still reads as standing on the bed for a step or two) */
  private sinceLaunch = 99;
  private wasCalm = false;
  lastLaunch = 0;
  /** the faucet's state for the HUD / debug: water and foam in the tub after the last step */
  water = 0;
  foam = 0;
  spilled = 0;
  private readonly segSet = new Int32Array(64);
  private seed = 4711;
  // soap bubbles: x, y, vx, vy, age, life, size
  private readonly bub = new Float32Array(BUBBLES * 7);
  private bubTimer = 0;
  /** scan position for the spill check (a slice of the particles per step) */
  private scan = 0;

  constructor(private readonly physics: Physics, private readonly system: Particles, readonly info: BubbleInfo,
    private readonly witch: Witch, private readonly sparks: Sparkles) {
    for (let i = 0; i < info.bed.length; i++) this.segSet[i] = info.bed[i].index;
    system.onStep = () => this.tubStep();
  }

  private rand(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  private onBed(): boolean {
    const s = this.witch.standingOn;
    if (!s) return false;
    for (let i = 0; i < this.info.bed.length; i++) if (this.segSet[i] === s.index) return true;
    return false;
  }

  /** bed profile at arc coordinate u (0 at the ends, 1 under the dip) */
  private profile(u: number): number {
    const L = this.info.bedHalf, uc = this.uc;
    const a = (u + L) / (uc + L), b = (L - u) / (L - uc);
    const m = (a + b - Math.sqrt((a - b) * (a - b) + 0.06)) * 0.5 / 0.878;
    return m < 0 ? 0 : m > 1 ? 1 : m;
  }

  /** before the witch's update: the bed model, her bounce, then the segments' velocities */
  step(ci: CharacterInput): void {
    const dt = clock[1];
    const info = this.info, w = this.witch;
    const P = info.planet;
    this.sinceLaunch += dt;
    const on = this.sinceLaunch > 0.2 && this.onBed();
    this.sinceBounce += dt;
    if (this.sinceBounce > 2.5) this.bounces = 0;
    // her place along the bed
    const dx = w.x - P.cx, dy = w.y - P.cy;
    const r = Math.sqrt(dx * dx + dy * dy) || 1;
    let du = Math.atan2(dy, dx) - info.bedAngle;
    du -= Math.round(du / 6.283185307179586) * 6.283185307179586;
    const u = du * info.bedR;
    const lim = info.bedHalf - 0.45;
    // (insurance: the bed covers the pit, but should she ever end up under it, put her back on top)
    if (r < info.bedR - 0.6 && u > -info.bedHalf + 0.1 && u < info.bedHalf - 0.1) {
      const k = (info.bedR + 1.2) / r;
      w.teleport(P.cx + dx * k, P.cy + dy * k);
      return;
    }
    const g = 12.5;
    const dEq = g / K_LOADED;
    const fallNow = -(w.vx * dx + w.vy * dy) / r;
    if (on) {
      if (!this.on) {
        // landing: the bed takes her downward speed (from the step before the pogo caught her)
        const vi = this.fall > fallNow ? this.fall : fallNow;
        if (vi > 1.5) {
          if (vi * 0.95 > this.vd) this.vd = vi * 0.95;
          const a = sfx.a;
          a[0] = w.x;
          a[1] = w.y;
          a[2] = vi / 14;
          sfx.push(Sfx.TrampolineLand);
        }
        this.pumped = false;
      }
      this.uc += ((u < -lim ? -lim : u > lim ? lim : u) - this.uc) * 0.35;
      const loaded = this.vd > 1 || this.d > dEq + 0.2;
      if (loaded && (ci.jumpHeld || ci.jumpPressed)) this.pumped = true;
      // pressing jump in the middle of a bounce pumps it (no ordinary jump off a moving bed)
      if (loaded && ci.jumpPressed) ci.jumpPressed = false;
      else if (ci.jumpPressed) this.vd += 2; // jumping off a calm bed kicks it down a little
      // loaded oscillator: her weight sits on the bed
      this.vd += (g - K_LOADED * this.d - 0.8 * this.vd) * dt;
      this.d += this.vd * dt;
      if (this.d > 1.45) {
        this.d = 1.45;
        if (this.vd > 0) this.vd = 0;
      }
      // on the way up past the rest point: launch
      if (this.vd < -2.5 && this.d < dEq) {
        const vu = -this.vd;
        let out = vu * 0.95 + (this.pumped ? 3.6 : -0.8);
        if (out > MAX_BOUNCE) out = MAX_BOUNCE;
        if (out > 3) {
          if (out < vu) out = vu;
          w.launchUp = out;
          this.lastLaunch = out;
          this.sinceLaunch = 0;
          this.sinceBounce = 0;
          if (this.pumped) this.bounces++;
          const a = sfx.a;
          a[0] = w.x;
          a[1] = w.y;
          a[2] = this.lastLaunch / MAX_BOUNCE;
          a[3] = this.bounces;
          sfx.push(Sfx.TrampolineBounce);
          this.pumped = false;
        }
      }
    } else {
      // free bed: stiff and damped, a short wobble back to flat
      this.vd += (-K_FREE * this.d - 9 * this.vd) * dt;
      this.d += this.vd * dt;
    }
    this.on = on;
    this.fall = fallNow;
    // a calm, empty bed needs no driving (its segments rest where the last step left them)
    const calm = !on && this.d < 1e-3 && this.d > -1e-3 && this.vd < 1e-3 && this.vd > -1e-3;
    if (!calm) this.driveBed();
    else if (!this.wasCalm) this.stopBed();
    this.wasCalm = calm;
    this.bubbles();
  }

  /** profile values at u - h, u, u + h (the arguments and results stay in typed arrays: no boxing) */
  private readonly prof = new Float64Array(3);

  /** kinematic segments: velocities that bring them to the bed shape by the end of the step */
  private driveBed(): void {
    const info = this.info, P = info.planet, physics = this.physics, xf = physics.xf;
    const inv = 1 / clock[1];
    const r = physics.r;
    const L = info.bedHalf, uc = this.uc, ia = 1 / (uc + L), ib = 1 / (L - uc), d = this.d, prof = this.prof;
    const h = 0.06;
    for (let i = 0; i < info.bed.length; i++) {
      const rec = info.bed[i];
      const u = info.bedU[i];
      // the bed profile (a soft V, see profile()) written inline
      for (let j = 0; j < 3; j++) {
        const uu = u + (j - 1) * h;
        const a = (uu + L) * ia, b = (L - uu) * ib;
        const m = (a + b - Math.sqrt((a - b) * (a - b) + 0.06)) * 0.5 / 0.878;
        prof[j] = m < 0 ? 0 : m > 1 ? 1 : m;
      }
      const ta = info.bedAngle + (u - h) / info.bedR, tb = info.bedAngle + (u + h) / info.bedR, tm = info.bedAngle + u / info.bedR;
      const rm = info.bedR - 0.06 - d * prof[1];
      const x = P.cx + Math.cos(tm) * rm, y = P.cy + Math.sin(tm) * rm;
      const ra = info.bedR - d * prof[0], rb = info.bedR - d * prof[2];
      const angle = Math.atan2(P.cy + Math.sin(tb) * rb - (P.cy + Math.sin(ta) * ra), P.cx + Math.cos(tb) * rb - (P.cx + Math.cos(ta) * ra));
      const o = 4 * rec.index;
      r[0] = (x - xf[o]) * inv;
      r[1] = (y - xf[o + 1]) * inv;
      physics.setVelocity(rec.id);
      let da = angle - Math.atan2(xf[o + 3], xf[o + 2]);
      da -= Math.round(da / 6.283185307179586) * 6.283185307179586;
      r[0] = da * inv;
      physics.setAngularVelocity(rec.id);
    }
  }

  /** kinematic bodies keep their velocity: stop the segments once the bed is calm */
  private stopBed(): void {
    const r = this.physics.r;
    for (let i = 0; i < this.info.bed.length; i++) {
      r[0] = 0;
      r[1] = 0;
      this.physics.setVelocity(this.info.bed[i].id);
      r[0] = 0;
      this.physics.setAngularVelocity(this.info.bed[i].id);
    }
  }

  /** after the step (buffers fresh): count the tub, give spilled particles a lifetime, the tap */
  private tubStep(): void {
    const sys = this.system, info = this.info, P = info.planet;
    const mem = this.physics.mem;
    const u8 = mem.u8, f32 = mem.f32;
    const n = sys.count;
    const cosHalf = Math.cos(info.tubHalf + 0.04);
    const tx = Math.cos(info.tubAngle), ty = Math.sin(info.tubAngle);
    const top2 = (info.rimTop + 1.2) * (info.rimTop + 1.2);
    let water = 0, foam = 0, marked = 0;
    // a slice of the particles each step (all of them every ~6 steps)
    const slice = (n / 6 | 0) + 1;
    const end = this.scan + slice > n ? n : this.scan + slice;
    for (let i = 0; i < n; i++) {
      const co = sys.colors + (i << 2);
      const mat = u8[co + 3];
      const x = f32[sys.positions + 2 * i] - P.cx, y = f32[sys.positions + 2 * i + 1] - P.cy;
      const d2 = x * x + y * y;
      const inside = d2 < top2 && (x * tx + y * ty) > cosHalf * Math.sqrt(d2);
      if (inside) {
        if (mat === MAT_WATER) water++;
        else if (mat === MAT_FOAM) foam++;
      } else if (i >= this.scan && i < end && marked < 24 && (u8[co] & 1) === 0 && (mat === MAT_WATER || mat === MAT_FOAM)) {
        // spilled: soak away / pop after a few seconds (the odd red byte marks it as done)
        u8[co] |= 1;
        this.physics.b2.b2ParticleSystem_SetParticleLifetime(sys.systemId, i, 2.5 + ((i * 37) & 7) * 0.6);
        marked++;
        this.spilled++;
      }
    }
    this.scan = end >= n ? 0 : end;
    this.water = water;
    this.foam = foam;
    info.tapWater.rate = water < info.waterTarget * 0.96 ? 30 : 0;
    info.tapFoam.rate = foam < info.foamTarget * 0.95 ? 30 : 0;
  }

  // ------------------------------------------------------------------------------- soap bubbles
  private bubbles(): void {
    const dt = clock[1];
    const info = this.info, P = info.planet, w = this.witch, b = this.bub, physics = this.physics;
    if (this.system.paused) return;
    this.bubTimer += dt;
    if (this.bubTimer > 0.5) {
      this.bubTimer = 0;
      for (let k = 0; k < BUBBLES; k++) {
        const o = k * 7;
        if (b[o + 5] > 0) continue;
        const t = info.tubAngle + (this.rand() - 0.5) * info.tubHalf * 1.5;
        const rr = info.rimTop + 0.1;
        b[o] = P.cx + Math.cos(t) * rr;
        b[o + 1] = P.cy + Math.sin(t) * rr;
        b[o + 2] = 0;
        b[o + 3] = 0;
        b[o + 4] = 0;
        b[o + 5] = 4 + this.rand() * 6;
        b[o + 6] = 0.12 + this.rand() * 0.22;
        break;
      }
    }
    for (let k = 0; k < BUBBLES; k++) {
      const o = k * 7;
      if (b[o + 5] <= 0) continue;
      b[o + 4] += dt;
      const x = b[o], y = b[o + 1];
      const dx = x - P.cx, dy = y - P.cy, d = Math.sqrt(dx * dx + dy * dy) || 1;
      // rise gently along local up, wobble sideways, drift with the magic
      const wob = Math.sin(b[o + 4] * 2.3 + k) * 0.6;
      let ax = (dx / d) * 0.5 - (dy / d) * wob - b[o + 2] * 0.8;
      let ay = (dy / d) * 0.5 + (dx / d) * wob - b[o + 3] * 0.8;
      if (physics.attractMode !== 0) {
        const mx = physics.attractX - x, my = physics.attractY - y, m2 = mx * mx + my * my;
        if (m2 < 16 && m2 > 1e-4) {
          const k2 = physics.attractMode * 6 / Math.sqrt(m2);
          ax += mx * k2;
          ay += my * k2;
        }
      }
      b[o + 2] += ax * dt;
      b[o + 3] += ay * dt;
      b[o] += b[o + 2] * dt;
      b[o + 1] += b[o + 3] * dt;
      const wx = w.x - b[o], wy = w.y - b[o + 1];
      const touch = wx * wx + wy * wy < (0.55 + b[o + 6]) * (0.55 + b[o + 6]);
      if (b[o + 4] >= b[o + 5] || touch || d > P.radius + 12) this.pop(k);
    }
  }

  private pop(k: number): void {
    const o = k * 7, b = this.bub;
    b[o + 5] = 0;
    const s = b[o + 6];
    for (let j = 0; j < 8; j++) {
      const a = (j / 8) * 6.283;
      const ea = this.sparks.a;
      ea[0] = b[o] + Math.cos(a) * s;
      ea[1] = b[o + 1] + Math.sin(a) * s;
      ea[2] = Math.cos(a) * 1.4;
      ea[3] = Math.sin(a) * 1.4;
      ea[4] = 0.35;
      ea[5] = 0.06;
      ea[6] = 230;
      ea[7] = 245;
      ea[8] = 255;
      this.sparks.emit();
    }
    const a = sfx.a;
    a[0] = b[o];
    a[1] = b[o + 1];
    a[2] = s * 3;
    sfx.push(Sfx.BubblePop);
  }

  /** soap bubbles: iridescent sprites (drawn over the scene) */
  render(batch: SpriteBatch): void {
    if (this.system.paused) return;
    const b = this.bub;
    for (let k = 0; k < BUBBLES; k++) {
      const o = k * 7;
      if (b[o + 5] <= 0) continue;
      const grow = b[o + 4] < 0.4 ? b[o + 4] / 0.4 : 1;
      const q = batch.args(SpriteMode.Bubble, 255, 255, 255, 255);
      q[11] = (k * 0.37) % 1;
      q[0] = b[o];
      q[1] = b[o + 1];
      q[2] = q[3] = b[o + 6] * grow;
      q[4] = 0;
      batch.centred();
    }
  }

  /** the debug overlay: the bed's rest line and its dip, the tub's still-water line */
  drawDebug(batch: SpriteBatch): void {
    const info = this.info, P = info.planet;
    for (let i = 0; i <= 24; i++) {
      const u = -info.bedHalf + (2 * info.bedHalf * i) / 24;
      const t = info.bedAngle + u / info.bedR;
      for (let s = 0; s < 2; s++) {
        const rr = info.bedR - (s === 0 ? 0 : this.d * this.profile(u));
        const q = batch.args(SpriteMode.Glow, s === 0 ? 120 : 255, s === 0 ? 255 : 140, s === 0 ? 160 : 220, 200);
        q[0] = P.cx + Math.cos(t) * rr;
        q[1] = P.cy + Math.sin(t) * rr;
        q[2] = q[3] = 0.1;
        q[4] = 0;
        batch.centred();
      }
    }
    for (let i = 0; i <= 24; i++) {
      const t = info.tubAngle - info.tubHalf + (2 * info.tubHalf * i) / 24;
      const q = batch.args(SpriteMode.Glow, 120, 200, 255, 200);
      q[0] = P.cx + Math.cos(t) * info.waterLevel;
      q[1] = P.cy + Math.sin(t) * info.waterLevel;
      q[2] = q[3] = 0.1;
      q[4] = 0;
      batch.centred();
    }
  }
}
