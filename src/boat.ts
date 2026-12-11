// The beach boat: a mooring rope that can snap, an untie at the post, and sailing round the sea.
//
// - The rope is a chain of capsule links on revolute joints (post -> links -> boat). Every step the
//   joints' constraint forces are read without garbage (b2Joint_GetConstraintForceInto into the
//   scratch block). A link breaks when its tension stays above a threshold for a short while (an
//   accumulator: a single spike from a wave or a landing does not snap it): that one joint is
//   destroyed between steps, both halves stay as dangling physical rope, and a pooled twang puff plays.
//   Deliberate effort snaps it: a sustained magic pull on the boat, a ground pound on its seaward end,
//   sailing off hard while moored, or a big shove.
// - The gentle way: stand by the mooring post and press E (or the hand button) to untie it.
// - Sailing: once she stands aboard, left/right drive the boat along the sea (a little enchanted sail,
//   a modest thrust capped at a cruising speed) instead of walking her off the deck; it heels gently
//   into the turn, rights itself towards the local up, and leaves a wake of ripples on the analytic
//   ocean. Jump to get off. The shallow-draft hull beaches softly and backs off again.
// - Re-mooring (HUD button, or full reset) puts the boat and the pooled rope links back and re-creates
//   the joints (the only allocation, on that rare event).
import type { b2JointId } from 'liquidfun3-wasm';
import type { Physics } from './physics/physics';
import type { Level, RopeInfo } from './level/build';
import type { Witch } from './physics/character';
import type { Ripples, Sparkles } from './render/effects';
import { clock } from './math';

/** sustained tension (N) that snaps the rope, and for how long (s) */
export const SNAP_FORCE = 25;
const SNAP_TIME = 0.18;
/** sailing: thrust (m/s^2 on the boat + rider) and cruising speed (m/s) */
const THRUST = 3.2;
/** sailing away while moored: she pushes off hard (enough to part the rope if she keeps at it) */
const THRUST_MOORED = 9;
const CRUISE = 5.5;

export class Boat {
  readonly rope: RopeInfo;
  /** per joint: still attached */
  readonly attached: Uint8Array;
  /** per joint: how long its tension has been above the threshold */
  private readonly strain: Float32Array;
  /** tension that snaps the rope when sustained (N) */
  snapForce = SNAP_FORCE;
  /** largest tension seen on any link since the last reset (for tuning and the checks) */
  maxForce = 0;
  /** largest averaged (sustained) tension since the last reset */
  maxSustained = 0;
  /** largest tension in the last step */
  force = 0;
  /** -1 while moored, else the joint index where it broke (or 0 when untied at the post) */
  brokeAt = -1;
  untied = false;
  /** seconds she has been standing aboard */
  aboard = 0;
  /** -1..1: sailing input, read by the game (her own walking is off while she sails) */
  sailing = 0;
  private wakeTimer = 0;
  private pushTime = 0;
  private magicTime = 0;
  private readonly v = new Float64Array(2);

  constructor(private readonly physics: Physics, private readonly level: Level, private readonly witch: Witch,
    private readonly sparks: Sparkles, private readonly smoke: Sparkles, private readonly ripples: Ripples) {
    this.rope = level.rope;
    this.attached = new Uint8Array(this.rope.joints.length).fill(1);
    this.strain = new Float32Array(this.rope.joints.length);
  }

  get moored(): boolean {
    return this.brokeAt < 0;
  }

  /** near enough to the post to untie (or re-tie) the rope */
  nearPost(): boolean {
    const w = this.witch;
    const p = this.rope.postBase;
    const dx = w.x - p[0], dy = w.y - p[1];
    return dx * dx + dy * dy < 1.9 * 1.9;
  }

  /** the interact key at the post: untie */
  use(): boolean {
    if (!this.nearPost() || !this.moored) return false;
    this.breakAt(0, false);
    this.untied = true;
    return true;
  }

  /** before each step: rope tension, sailing, self-righting, wake */
  step(throttle: number): void {
    const dt = clock[1];
    const physics = this.physics;
    const b2 = physics.b2;
    const rope = this.rope;
    const f = physics.mem.f64, s = physics.mem.s;
    // ---- rope tension (only while moored: afterwards the halves just dangle)
    let maxF = 0, maxAvg = 0;
    if (this.moored) {
      for (let j = 0; j < rope.joints.length; j++) {
        if (!this.attached[j]) continue;
        b2.b2Joint_GetConstraintForceInto(rope.joints[j], physics.mem.scratch);
        const fx = f[s], fy = f[s + 1];
        const F = Math.sqrt(fx * fx + fy * fy);
        if (F > maxF) maxF = F;
        // the tension averaged over ~SNAP_TIME: a single spike (a wave, a landing) does not snap it
        const k = dt / SNAP_TIME;
        const avg = this.strain[j] + (F - this.strain[j]) * (k < 1 ? k : 1);
        this.strain[j] = avg;
        if (avg > maxAvg) maxAvg = avg;
        if (avg > this.snapForce) {
          // a rope under tension is strained all along: it parts at the most strained link away from
          // its two knots, so both halves dangle (one from the post, one from the bow)
          let jb = 2;
          for (let q = 3; q < rope.joints.length - 2; q++) if (this.strain[q] > this.strain[jb]) jb = q;
          this.breakAt(jb, true);
          break;
        }
      }
    }
    this.force = maxF;
    if (maxF > this.maxForce) this.maxForce = maxF;
    if (maxAvg > this.maxSustained) this.maxSustained = maxAvg;

    // ---- aboard?
    const boat = rope.boat;
    const w = this.witch;
    if (w.standingOn === boat) this.aboard += dt;
    else this.aboard = 0;
    const o = 4 * boat.index;
    const xf = physics.xf;
    const bx = xf[o], by = xf[o + 1];
    const angle = Math.atan2(xf[o + 3], xf[o + 2]);
    const field = physics.field;
    field.at[0] = bx;
    field.at[1] = by;
    field.sample();
    const gm = Math.sqrt(field.gx * field.gx + field.gy * field.gy);
    if (gm < 0.5) return;
    const upx = -field.gx / gm, upy = -field.gy / gm;
    const tx = upy, ty = -upx;
    physics.velocity(boat, this.v);
    const vt = this.v[0] * tx + this.v[1] * ty;
    // ---- sailing: thrust along the sea towards the cruising speed (while she is aboard)
    this.sailing = this.aboard > 0.25 ? throttle : 0;
    const total = boat.mass + (this.aboard > 0 ? w.rec.mass : 0);
    const r = physics.r;
    if (this.sailing === 0) this.pushTime = 0;
    if (this.sailing !== 0) {
      const want = this.sailing * CRUISE;
      let a = (want - vt) * 2;
      // against the rope she digs in over a second and a half (a tap does not snap it)
      this.pushTime = this.moored ? this.pushTime + dt : 0;
      const ramp = this.pushTime > 1.5 ? 1 : this.pushTime / 1.5;
      const cap = this.moored ? THRUST + (THRUST_MOORED - THRUST) * ramp : THRUST;
      a = a > cap ? cap : a < -cap ? -cap : a;
      r[0] = tx * a * total;
      r[1] = ty * a * total;
      physics.applyForce(boat.id, true);
    }
    // ---- magic: the enchanted sail answers the wand more than a crate would (a sustained pull can
    // part the rope)
    let magic = false;
    if (physics.attractMode > 0) {
      const dx = physics.attractX - bx, dy = physics.attractY - by;
      const d2 = dx * dx + dy * dy;
      if (d2 < 36 && d2 > 0.01) {
        magic = true;
        this.magicTime += dt;
        const d = Math.sqrt(d2);
        // the spell builds up over a second
        const pull = 34 * (1 - d / 6) / d * (this.magicTime > 1 ? 1 : this.magicTime);
        r[0] = dx * pull;
        r[1] = dy * pull;
        physics.applyForce(boat.id, true);
      }
    }
    if (!magic) this.magicTime = 0;
    // ---- heel into the thrust, and right itself towards the local up (never capsizes for good)
    const target = Math.atan2(-upx, upy) - 0.12 * this.sailing;
    // (wrapped inline: a call with a double argument would box it)
    let err = target - angle;
    while (err > Math.PI) err -= 2 * Math.PI;
    while (err < -Math.PI) err += 2 * Math.PI;
    physics.b2.b2Body_GetStateInto(boat.id, physics.mem.scratch);
    const w0 = f[s + 6];
    r[0] = (err * 9 - w0 * 2.2) * boat.mass * 1.6;
    physics.b2.b2Body_ApplyTorqueFrom(boat.id, physics.mem.args, true);
    // ---- wake: ripples behind the stern while it moves
    const speed = Math.abs(vt);
    if (speed > 1) {
      this.wakeTimer += dt;
      if (this.wakeTimer > 0.22 && physics.oceans.length > 0) {
        this.wakeTimer = 0;
        const back = vt > 0 ? -1 : 1;
        const sx = bx + tx * back * 1.9, sy = by + ty * back * 1.9;
        this.ripples.spawn(sx, sy, Math.min(0.12, 0.04 + speed * 0.015));
        const ea = this.sparks.a;
        for (let k = 0; k < 3; k++) {
          ea[0] = sx + (Math.random() - 0.5) * 0.4;
          ea[1] = sy + (Math.random() - 0.5) * 0.4;
          ea[2] = tx * back * 1.5 + upx * (1 + Math.random());
          ea[3] = ty * back * 1.5 + upy * (1 + Math.random());
          ea[4] = 0.5;
          ea[5] = 0.07;
          ea[6] = 220;
          ea[7] = 240;
          ea[8] = 255;
          this.sparks.emit();
        }
      }
    }
  }

  /** destroy joint j (between steps); `snap`: with a twang */
  private breakAt(j: number, snap: boolean): void {
    const b2 = this.physics.b2;
    const id: b2JointId = this.rope.joints[j];
    if (b2.b2Joint_IsValid(id)) b2.b2DestroyJoint(id);
    this.attached[j] = 0;
    this.brokeAt = j;
    // wake the halves so they fall and swing
    for (const rec of this.rope.links) b2.b2Body_SetAwake(rec.id, true);
    const x = this.rope.anchors[2 * j], y = this.rope.anchors[2 * j + 1];
    const xa = this.jointPoint(j);
    const px = xa ? this.v[0] : x, py = xa ? this.v[1] : y;
    const ea = this.sparks.a;
    for (let k = 0; k < (snap ? 22 : 10); k++) {
      const a = Math.random() * 6.283;
      ea[0] = px;
      ea[1] = py;
      ea[2] = Math.cos(a) * (snap ? 4 : 1.5);
      ea[3] = Math.sin(a) * (snap ? 4 : 1.5);
      ea[4] = 0.45;
      ea[5] = snap ? 0.12 : 0.08;
      ea[6] = 255;
      ea[7] = snap ? 235 : 220;
      ea[8] = snap ? 160 : 200;
      this.sparks.emit();
    }
    if (snap) {
      for (let k = 0; k < 8; k++) {
        const ea2 = this.smoke.a;
        ea2[0] = px + (Math.random() - 0.5) * 0.3;
        ea2[1] = py + (Math.random() - 0.5) * 0.3;
        ea2[2] = (Math.random() - 0.5) * 1.2;
        ea2[3] = (Math.random() - 0.5) * 1.2;
        ea2[4] = 0.7;
        ea2[5] = 0.3;
        ea2[6] = 230;
        ea2[7] = 215;
        ea2[8] = 170;
        this.smoke.emit();
      }
    }
  }

  /** the current world position of joint j (its body B's end), into v; false if unknown */
  private jointPoint(j: number): boolean {
    const rec = this.rope.bodyB[j];
    const o = 4 * rec.index;
    this.v[0] = this.physics.xf[o];
    this.v[1] = this.physics.xf[o + 1];
    return true;
  }

  /** put the boat and the rope back at the post, re-creating the joints */
  remoor(): void {
    const physics = this.physics;
    const b2 = physics.b2;
    const rope = this.rope;
    for (let j = 0; j < rope.joints.length; j++) {
      if (this.attached[j] && b2.b2Joint_IsValid(rope.joints[j])) b2.b2DestroyJoint(rope.joints[j]);
    }
    const bodies = [...rope.links, rope.boat];
    const r = physics.r;
    for (let i = 0; i < bodies.length; i++) {
      r[0] = rope.rest[4 * i];
      r[1] = rope.rest[4 * i + 1];
      r[2] = rope.rest[4 * i + 2];
      r[3] = rope.rest[4 * i + 3];
      physics.setTransform(bodies[i]);
      r[0] = 0;
      r[1] = 0;
      physics.setVelocity(bodies[i].id);
      r[0] = 0;
      physics.setAngularVelocity(bodies[i].id);
    }
    for (let j = 0; j < rope.joints.length; j++) {
      rope.joints[j] = this.level.revolute(rope.bodyA[j], rope.bodyB[j], rope.anchors[2 * j], rope.anchors[2 * j + 1]);
      this.attached[j] = 1;
      this.strain[j] = 0;
    }
    this.brokeAt = -1;
    this.untied = false;
    this.maxForce = 0;
    this.maxSustained = 0;
  }
}
