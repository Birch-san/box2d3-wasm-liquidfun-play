// The soft-play planet: a pit of foam cubes (light dynamic boxes) under a padded climbing tower.
//
// - The high-jump problem: the tower's top is 8 m up, where an ordinary planet's field already fades,
//   and a jump from it would drift off. The tower and the pit stand in a column of gravity (GravityZones'
//   column) that keeps full strength up to 22 m, and above the tower's top it also leans towards the
//   pit's axis (a lens): any jump off the top comes down in the pit. The column is drawn as a faint
//   veil of falling motes, so the strong field is visible.
// - Her ground probe passes through the cubes (their shapes have their own category), so she sinks
//   into the heap down to the pit's floor, pushing cubes aside; falling into it, the cubes and a little
//   extra drag take her speed (a soft landing). She walks or jumps out (the pit's sides are walkable).
// - Cubes thud when they land (by how much speed they lost), scatter from a ground pound, and a tidy-up
//   charm draws cubes that ended up outside the pit back along the ground into it.
import type { Physics } from './physics/physics';
import type { SoftplayInfo } from './level/buildEast';
import type { Witch } from './physics/character';
import { SpriteMode, type SpriteBatch } from './render/batches';
import { Sfx, sfx } from './audio/events';
import { clock } from './math';
import { EAST } from './level/east';

/** tangential pull (m/s^2) on cubes outside the pit, back towards it */
const TIDY = 5;

export class Softplay {
  /** she is in the pit (below the rim, inside its width) */
  inPit = false;
  /** cubes outside the pit right now (the checks watch this settle back) */
  outside = 0;
  private readonly speed: Float32Array;
  private readonly v = new Float64Array(2);
  private wakeTimer = 0.5;
  private time = 0.5;

  constructor(private readonly physics: Physics, readonly info: SoftplayInfo, private readonly witch: Witch) {
    this.speed = new Float32Array(info.cubes.length);
    // (fractions at first, zeroed here: a field first stored as a small integer and later as a
    // fraction changes representation, which deoptimises the code using it)
    this.wakeTimer = 0;
    this.time = 0;
  }

  /** the angle of (v[0], v[1]) from the pit's axis (signed, wrapped) and the radius, into v (a register) */
  private polar(): void {
    const p = this.info.planet;
    const dx = this.v[0] - p.cx, dy = this.v[1] - p.cy;
    let a = Math.atan2(dy, dx) - this.info.pitAngle;
    a = a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a;
    this.v[0] = a;
    this.v[1] = Math.sqrt(dx * dx + dy * dy);
  }

  step(): void {
    const dt = clock[1];
    this.time += dt;
    const w = this.witch, s = this.info, p = s.planet;
    const physics = this.physics;
    // ---- her: a soft landing in the heap
    this.v[0] = w.x;
    this.v[1] = w.y;
    this.polar();
    const a = this.v[0], r = this.v[1];
    this.inPit = (a < 0 ? -a : a) < s.pitHalf * 0.95 && r < p.radius + 0.6 && r > p.radius - s.pitDepth - 0.5;
    if (this.inPit && !w.onGround) {
      const vn = w.vx * w.upx + w.vy * w.upy;
      if (vn < -1.5) {
        // falling into the cubes: they take her speed over about a metre
        const k = w.rec.mass * -vn * 3.2 * dt;
        const rr = physics.r;
        rr[0] = w.upx * k;
        rr[1] = w.upy * k;
        physics.applyImpulse(w.rec.id, true);
      }
    }
    // ---- the cubes: thuds, the tidy-up charm
    const cubes = s.cubes;
    const xf = physics.xf;
    this.wakeTimer -= dt;
    const wake = this.wakeTimer < 0;
    if (wake) this.wakeTimer = 1.5;
    let outside = 0;
    for (let i = 0; i < cubes.length; i++) {
      const c = cubes[i];
      const o = 4 * c.index;
      this.v[0] = xf[o];
      this.v[1] = xf[o + 1];
      this.polar();
      const ca = this.v[0], cr = this.v[1];
      const out = (ca < 0 ? -ca : ca) > s.pitHalf + 0.06 && cr < p.radius + 2.5;
      if (out) outside++;
      if (!c.awake) {
        this.speed[i] = 0;
        if (out && wake) physics.b2.b2Body_SetAwake(c.id, true);
        continue;
      }
      physics.velocity(c, this.v);
      const sp = Math.sqrt(this.v[0] * this.v[0] + this.v[1] * this.v[1]);
      const lost = this.speed[i] - sp;
      this.speed[i] = sp;
      if (lost > 2.5) {
        const e = sfx.a;
        e[0] = xf[o];
        e[1] = xf[o + 1];
        e[2] = lost / 10;
        sfx.push(Sfx.CubeThud);
      }
      if (out) {
        // along the ground towards the pit
        const dx = xf[o] - p.cx, dy = xf[o + 1] - p.cy;
        const l = Math.sqrt(dx * dx + dy * dy) || 1;
        const dir = ca > 0 ? -1 : 1;
        const f = c.mass * TIDY * dir / l;
        const rr = physics.r;
        rr[0] = -dy * f;
        rr[1] = dx * f;
        physics.applyForce(c.id, true);
      }
    }
    this.outside = outside;
  }

  /** a ground pound near the cubes scatters them */
  pound(x: number, y: number): void {
    const cubes = this.info.cubes, xf = this.physics.xf, r = this.physics.r;
    for (let i = 0; i < cubes.length; i++) {
      const c = cubes[i];
      const o = 4 * c.index;
      const dx = xf[o] - x, dy = xf[o + 1] - y;
      const d2 = dx * dx + dy * dy;
      if (d2 > 2.8 * 2.8) continue;
      const d = Math.sqrt(d2) || 0.1;
      const k = c.mass * 5.5 * (1 - d / 2.8) / d;
      r[0] = dx * k + this.witch.upx * c.mass * 3;
      r[1] = dy * k + this.witch.upy * c.mass * 3;
      this.physics.applyImpulse(c.id, true);
    }
  }

  /** the column of strong gravity over the pit and the tower: a veil of motes falling into the pit */
  render(b: SpriteBatch): void {
    const s = this.info, p = s.planet;
    const t = this.time;
    for (let k = 0; k < 26; k++) {
      // each mote falls from 20 m down to the rim on its own line, drifting towards the pit's axis
      const ph = (t * 0.11 + k * 0.6180339) % 1;
      const lane = ((k * 0.381966) % 1) * 2 - 1;
      const h = 21 - ph * 19;
      // (converging while the lens acts on them, then straight down)
      const conv = h > 9.8 ? 1 - 0.5 * (21 - h) / 11.2 : 0.5;
      const ang = EAST.softplay.column.angle + lane * 0.9 * conv;
      const rr = p.radius + h;
      const q = b.args(SpriteMode.Glow, 255, 215, 150, (150 * Math.sin(ph * Math.PI)) | 0);
      q[0] = p.cx + Math.cos(ang) * rr;
      q[1] = p.cy + Math.sin(ang) * rr;
      q[2] = q[3] = 0.45;
      q[4] = 0;
      b.centred();
    }
    // the diving board's tip
    const q = b.args(SpriteMode.Sparkle, 255, 235, 160, 160);
    q[0] = s.boardTip[0];
    q[1] = s.boardTip[1] - 0;
    q[2] = q[3] = 0.35 + 0.08 * Math.sin(t * 3);
    q[4] = t;
    b.centred();
  }

  /** debug overlay: the column's edges and where its lens starts */
  drawDebug(b: SpriteBatch): void {
    const s = this.info, p = s.planet;
    for (let side = -1; side <= 1; side += 2) {
      for (let i = 0; i < 24; i++) {
        const rr = p.radius - 1.5 + (i / 23) * 23.5;
        const ang = EAST.softplay.column.angle + side * EAST.softplay.column.half;
        const q = b.args(SpriteMode.Glow, 255, 200, 120, 200);
        q[0] = p.cx + Math.cos(ang) * rr;
        q[1] = p.cy + Math.sin(ang) * rr;
        q[2] = q[3] = 0.1;
        q[4] = 0;
        b.centred();
      }
    }
  }
}
