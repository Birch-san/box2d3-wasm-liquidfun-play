// The rope bridge between the tunnel planet and the well planet: a chain of planks on revolute joints
// that sags in the bridge's own field (gravity across the chord, see GravityZones' strip), sways and
// gives under Mizuha's weight (the pogo joint pushes on the plank she stands on) and bounces when she
// ground pounds on it.
//
// - Every step the joints' constraint forces are read without garbage (b2Joint_GetConstraintForceInto
//   into the scratch block), as the boat's mooring rope does. The force is averaged over ~0.12 s; what
//   exceeds the bridge's working load accumulates as fatigue in that joint, and fatigue recovers slowly.
//   Walking, running and jumping stay well below the working load; a ground pound overloads the joints
//   next to where she lands, and a few pounds in quick succession (or a long magic pull on a plank)
//   snap one: the joint is destroyed and both halves dangle from their posts.
// - "Re-tie bridge" (HUD context button, or E at either post while it is broken) puts the planks back
//   and re-creates the joints (the only allocation, on that rare event).
// - The handrails are drawn, not simulated: a rope from post to post through points above the planks
//   (so they sway with the deck), with suspender cords down to every other plank.
import type { b2JointId } from 'liquidfun3-wasm';
import type { Physics } from './physics/physics';
import type { BridgeInfo } from './level/buildEast';
import type { Level } from './level/build';
import type { Witch } from './physics/character';
import type { Sparkles } from './render/effects';
import { SpriteMode, type SpriteBatch } from './render/batches';
import { Sfx, sfx } from './audio/events';
import { clock } from './math';

/** averaged joint force (N) the bridge carries without tiring */
export const WORKING_LOAD = 320;
/** accumulated overload (N s) that snaps a joint; it recovers at FATIGUE_RECOVERY per second */
export const SNAP_FATIGUE = 40;
const FATIGUE_RECOVERY = 0.22;
const AVERAGE_TIME = 0.12;

export class Bridge {
  readonly info: BridgeInfo;
  readonly attached: Uint8Array;
  private readonly avg: Float32Array;
  /** per joint: accumulated overload (N s) */
  readonly fatigue: Float32Array;
  /** -1 while whole, else the joint that snapped */
  brokeAt = -1;
  /** snaps and re-ties so far (the sound director and the checks watch these) */
  snaps = 0;
  reties = 0;
  /** largest averaged joint force in the last step, and since the last re-tie (for tuning) */
  load = 0.5;
  maxLoad = 0.5;
  maxFatigue = 0.5;
  /** 0..1: how hard the bridge is working right now (creaks) */
  strain = 0.5;
  /** where it is working hardest (x, y) */
  readonly strainAt = new Float64Array(2);
  /** a creak is due (raised by the sway and the load), consumed by step() into an sfx event */
  private creakTimer = 0.5;
  private readonly p = new Float64Array(2);

  constructor(private readonly physics: Physics, private readonly level: Level, private readonly witch: Witch,
    private readonly sparks: Sparkles) {
    this.info = level.east.bridge;
    const n = this.info.joints.length;
    this.attached = new Uint8Array(n).fill(1);
    this.avg = new Float32Array(n);
    this.fatigue = new Float32Array(n);
    // (fractions at first, zeroed here: a field first stored as a small integer and later as a
    // fraction changes representation, which deoptimises the code using it)
    this.load = 0;
    this.maxLoad = 0;
    this.maxFatigue = 0;
    this.strain = 0;
    this.creakTimer = 0;
  }

  get whole(): boolean {
    return this.brokeAt < 0;
  }

  /** near either end post (re-tie with E while broken) */
  nearPost(): boolean {
    const w = this.witch, b = this.info;
    const dax = w.x - b.ax, day = w.y - b.ay, dbx = w.x - b.bx, dby = w.y - b.by;
    return dax * dax + day * day < 2.6 * 2.6 || dbx * dbx + dby * dby < 2.6 * 2.6;
  }

  /** is the plank she stands on part of this bridge */
  private onBridge(): boolean {
    const s = this.witch.standingOn;
    return s !== null && s.name === 'plank';
  }

  step(active: boolean): void {
    const dt = clock[1];
    const physics = this.physics;
    const b2 = physics.b2;
    const b = this.info;
    const f = physics.mem.f64, s = physics.mem.s;
    let maxAvg = 0, maxJ = 0, maxF = 0;
    const k = dt / AVERAGE_TIME;
    for (let j = 0; j < b.joints.length; j++) {
      if (!this.attached[j]) continue;
      // (while out of view and nobody on it, the planks sleep: nothing to read)
      if (!active) {
        this.avg[j] = 0;
        continue;
      }
      b2.b2Joint_GetConstraintForceInto(b.joints[j], physics.mem.scratch);
      const fx = f[s], fy = f[s + 1];
      const F = Math.sqrt(fx * fx + fy * fy);
      const a = this.avg[j] + (F - this.avg[j]) * (k < 1 ? k : 1);
      this.avg[j] = a;
      if (a > maxAvg) {
        maxAvg = a;
        maxJ = j;
      }
      let fat = this.fatigue[j];
      if (a > WORKING_LOAD) fat += (a - WORKING_LOAD) * dt;
      fat -= fat * FATIGUE_RECOVERY * dt;
      this.fatigue[j] = fat;
      if (fat > maxF) maxF = fat;
      if (fat > SNAP_FATIGUE && this.whole) {
        // the tension along a rope is nearly the same everywhere (it peaks at the posts): it gives way
        // under her, where the pounding was, so both halves dangle and she drops through the gap
        this.snap(this.nearestJoint());
        break;
      }
    }
    this.load = maxAvg;
    if (maxAvg > this.maxLoad) this.maxLoad = maxAvg;
    if (maxF > this.maxFatigue) this.maxFatigue = maxF;
    // creaks: by the load above the bridge's own weight, and while she walks on it
    const st = (maxAvg - 170) / (WORKING_LOAD - 170);
    this.strain = st < 0 ? 0 : st > 1.5 ? 1.5 : st;
    if (active && this.whole) {
      this.jointPoint(maxJ);
      this.strainAt[0] = this.p[0];
      this.strainAt[1] = this.p[1];
      const walking = this.onBridge() && Math.abs(this.witch.walkSpeed) > 0.8;
      this.creakTimer -= dt * (walking ? 1.6 : 0) + dt * this.strain * 4;
      if (this.creakTimer < 0) {
        this.creakTimer = 0.55 + ((this.snaps * 7 + b.joints.length + maxJ * 13) % 10) * 0.05;
        const e = sfx.a;
        e[0] = this.p[0];
        e[1] = this.p[1];
        e[2] = 0.25 + 0.6 * (this.strain > 1 ? 1 : this.strain);
        e[3] = maxJ;
        sfx.push(Sfx.BridgeCreak);
      }
    }
  }

  /** the current world position of joint j (the left end of its plank B, or the right end of A) into p */
  private jointPoint(j: number): void {
    const b = this.info;
    const xf = this.physics.xf;
    const useB = j < b.planks.length;
    const rec = useB ? b.planks[j] : b.planks[b.planks.length - 1];
    const o = 4 * rec.index;
    const c = xf[o + 2], sn = xf[o + 3];
    const lx = useB ? -b.plankHalf : b.plankHalf, ly = 0.065;
    this.p[0] = xf[o] + c * lx - sn * ly;
    this.p[1] = xf[o + 1] + sn * lx + c * ly;
  }

  /** the joint nearest to her feet (not the knots at the posts) */
  private nearestJoint(): number {
    const w = this.witch;
    const fx = w.x - w.upx * 0.87, fy = w.y - w.upy * 0.87;
    let best = 1, bd = Infinity;
    for (let j = 1; j < this.info.joints.length - 1; j++) {
      this.jointPoint(j);
      const dx = this.p[0] - fx, dy = this.p[1] - fy;
      const d = dx * dx + dy * dy;
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    return best;
  }

  private snap(j: number): void {
    const b2 = this.physics.b2;
    const id: b2JointId = this.info.joints[j];
    this.jointPoint(j);
    if (b2.b2Joint_IsValid(id)) b2.b2DestroyJoint(id);
    this.attached[j] = 0;
    this.brokeAt = j;
    this.snaps++;
    for (const rec of this.info.planks) b2.b2Body_SetAwake(rec.id, true);
    const px = this.p[0], py = this.p[1];
    const ea = this.sparks.a;
    for (let k = 0; k < 26; k++) {
      const a = Math.random() * 6.283;
      ea[0] = px;
      ea[1] = py;
      ea[2] = Math.cos(a) * 4.5;
      ea[3] = Math.sin(a) * 4.5;
      ea[4] = 0.5;
      ea[5] = 0.12;
      ea[6] = 255;
      ea[7] = 225;
      ea[8] = 150;
      this.sparks.emit();
    }
    const e = sfx.a;
    e[0] = px;
    e[1] = py;
    e[2] = 1;
    sfx.push(Sfx.RopeSnap);
  }

  /** put the planks back and re-tie every joint */
  retie(): void {
    const physics = this.physics;
    const b2 = physics.b2;
    const b = this.info;
    for (let j = 0; j < b.joints.length; j++) {
      if (this.attached[j] && b2.b2Joint_IsValid(b.joints[j])) b2.b2DestroyJoint(b.joints[j]);
    }
    const r = physics.r;
    for (let i = 0; i < b.planks.length; i++) {
      r[0] = b.rest[4 * i];
      r[1] = b.rest[4 * i + 1];
      r[2] = b.rest[4 * i + 2];
      r[3] = b.rest[4 * i + 3];
      physics.setTransform(b.planks[i]);
      r[0] = 0;
      r[1] = 0;
      physics.setVelocity(b.planks[i].id);
      r[0] = 0;
      physics.setAngularVelocity(b.planks[i].id);
    }
    for (let j = 0; j < b.joints.length; j++) {
      b.joints[j] = this.level.revolute(b.bodyA[j], b.bodyB[j], b.anchors[2 * j], b.anchors[2 * j + 1]);
      this.attached[j] = 1;
      this.avg[j] = 0;
      this.fatigue[j] = 0;
    }
    this.brokeAt = -1;
    this.maxLoad = 0;
    this.maxFatigue = 0;
    this.reties++;
    const e = sfx.a;
    e[0] = this.witch.x;
    e[1] = this.witch.y;
    e[2] = 1;
    sfx.push(Sfx.Untie);
  }

  /** the handrails: a rope from post to post above the planks, and suspender cords */
  render(batch: SpriteBatch): void {
    const b = this.info;
    const xf = this.physics.xf;
    const n = b.planks.length;
    const H = 0.95;
    // rail points: above each joint (the posts at the ends)
    let px = b.postA[0], py = b.postA[1];
    for (let j = 1; j <= n; j++) {
      let qx: number, qy: number;
      if (j === n) {
        qx = b.postB[0];
        qy = b.postB[1];
      } else {
        this.jointPoint(j);
        // above the deck along the bridge's own up, leaning a little with the plank
        const o = 4 * b.planks[j].index;
        const ux = -xf[o + 3], uy = xf[o + 2];
        qx = this.p[0] + (b.nx * 0.6 + ux * 0.4) * H;
        qy = this.p[1] + (b.ny * 0.6 + uy * 0.4) * H;
        // a suspender cord to the deck, every other plank
        if ((j & 1) === 0) {
          const sg = this.seg;
          sg[0] = this.p[0];
          sg[1] = this.p[1];
          sg[2] = qx;
          sg[3] = qy;
          sg[4] = 0.025;
          this.strand(batch, 200);
        }
      }
      // (segment j hangs over plank j - 1: a broken rope parts where the deck did)
      if (this.attached[j] === 1 && (j !== 1 || this.attached[0] === 1)) {
        const sg = this.seg;
        sg[0] = px;
        sg[1] = py;
        sg[2] = qx;
        sg[3] = qy;
        sg[4] = 0.05;
        this.strand(batch, 235);
      }
      px = qx;
      py = qy;
    }
  }

  /** strand() arguments: from x, y, to x, y, width (a register: double arguments would be boxed) */
  private readonly seg = new Float64Array(5);

  private strand(batch: SpriteBatch, alpha: number): void {
    const sg = this.seg;
    const ax = sg[0], ay = sg[1], dx = sg[2] - ax, dy = sg[3] - ay, width = sg[4];
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1e-4) return;
    const q = batch.args(SpriteMode.Strand, 220, 196, 140, alpha);
    const nx = -dy / len * width, ny = dx / len * width;
    q[0] = ax - nx * 0.5;
    q[1] = ay - ny * 0.5;
    q[2] = dx;
    q[3] = dy;
    q[4] = nx;
    q[5] = ny;
    batch.quad();
  }
}
