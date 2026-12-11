// Jelly characters: elastic particle groups with faces, outfits and a tiny hopping brain.
//
// Everything per step and per frame is allocation free:
// - centre, mean velocity and the second moments of each jelly come for free from the gravity pass
//   over the particle views (GravityField.jellySums), so no embind getters are needed for them;
// - the rotation is integrated from the group's angular velocity (b2ParticleGroup_GetStateInto writes
//   it into the scratch block);
// - hops use b2ParticleGroup_ApplyLinearImpulseFrom (impulse in the Physics.r argument block);
// - timers live in typed arrays, randomness comes from a seeded PRNG.
import type { Physics } from './physics/physics';
import type { JellyInfo } from './level/build';
import type { Witch } from './physics/character';
import { JELLY_STRIDE } from './physics/gravity';
import { MAT_JELLY0 } from './physics/materials';
import { clock, wrapAngle } from './math';
import type { SpriteBatch } from './render/batches';
import type { Atlas, Part } from './render/art';
import type { Sparkles } from './render/effects';
import { Sfx, sfx } from './audio/events';

const enum F {
  X = 0, Y, VX, VY, UPX, UPY, ANGLE, SX, SY, HOP_TIMER, GROUNDED, BLINK, MOOD, MOOD_T, EYE_X, EYE_Y,
  SITTING, SIP, SQUASH, HOME_X, HOME_Y, AIR, SPEED, IN_SEA, COUNT,
}
const STRIDE = F.COUNT;

const MOOD_HAPPY = 0, MOOD_SURPRISED = 1, MOOD_GRUMPY = 2;

export class Jellies {
  readonly state: Float64Array;
  private readonly age: Float64Array;

  constructor(private readonly physics: Physics, readonly infos: JellyInfo[]) {
    this.state = new Float64Array(infos.length * STRIDE);
    this.age = new Float64Array(infos.length);
    for (let k = 0; k < infos.length; k++) {
      const o = k * STRIDE;
      this.state[o + F.SX] = 1;
      this.state[o + F.SY] = 1;
      this.state[o + F.UPY] = 1;
      this.state[o + F.HOP_TIMER] = 2 + Math.random() * 4;
      this.state[o + F.BLINK] = Math.random() * 4;
      this.state[o + F.SITTING] = infos[k].place === 'chair' ? 1 : 0;
      this.state[o + F.HOME_X] = NaN;
    }
  }

  /** per physics step, after the gravity pass (which filled field.jellySums) and before the step */
  update(witch: Witch): void {
    const dt = clock[1];
    const b2 = this.physics.b2;
    const sums = this.physics.field.jellySums;
    const field = this.physics.field;
    const st = this.state;
    for (let k = 0; k < this.infos.length; k++) {
      const info = this.infos[k];
      const o = k * STRIDE;
      const j = (info.material - MAT_JELLY0) * JELLY_STRIDE;
      const n = sums[j + 2];
      if (n < 4) continue;
      const x = sums[j] / n, y = sums[j + 1] / n;
      const vx = sums[j + 3] / n, vy = sums[j + 4] / n;
      st[o + F.X] = x;
      st[o + F.Y] = y;
      st[o + F.VX] = vx;
      st[o + F.VY] = vy;
      // home (and the chair seat) is wherever the jelly has settled after the first 1.5 s
      this.age[k] += dt;
      if (this.age[k] < 1.5) {
        st[o + F.HOME_X] = x;
        st[o + F.HOME_Y] = y;
      }
      field.at[0] = x;
      field.at[1] = y;
      field.sample();
      const g = Math.sqrt(field.gx * field.gx + field.gy * field.gy);
      if (g > 0.5) {
        st[o + F.UPX] = -field.gx / g;
        st[o + F.UPY] = -field.gy / g;
      }
      const ux = st[o + F.UPX], uy = st[o + F.UPY];
      const tx = uy, ty = -ux;
      // squash and stretch from the particle spread along the tangent and up (a square of edge L has
      // variance L^2 / 12 along each axis)
      const cxx = sums[j + 5] / n - x * x, cyy = sums[j + 6] / n - y * y, cxy = sums[j + 7] / n - x * y;
      const vt = tx * tx * cxx + 2 * tx * ty * cxy + ty * ty * cyy;
      const vu = ux * ux * cxx + 2 * ux * uy * cxy + uy * uy * cyy;
      const L = info.size;
      st[o + F.SX] += (Math.sqrt(Math.max(1e-4, 12 * vt)) / L - st[o + F.SX]) * 0.5;
      st[o + F.SY] += (Math.sqrt(Math.max(1e-4, 12 * vu)) / L - st[o + F.SY]) * 0.5;
      // rotation: integrate the group's angular velocity; settle on a flat side when resting
      // [center x, y, linear velocity x, y, angular velocity, mass, inertia]
      b2.b2ParticleGroup_GetStateInto(info.group, this.physics.mem.scratch);
      const w = this.physics.mem.f64[this.physics.mem.s + 4];
      let angle = st[o + F.ANGLE] + w * dt;
      if (this.age[k] <= dt * 1.5) angle = Math.atan2(-ux, uy); // start upright
      const vn = vx * ux + vy * uy;
      const speed = Math.sqrt(vx * vx + vy * vy);
      const up = Math.atan2(-ux, uy);
      const floating = this.inSea(k);
      if (floating || (Math.abs(vn) < 0.6 && Math.abs(w) < 1)) {
        // resting: settle on the nearest flat side; floating: bob back upright
        const rel = wrapAngle(angle - up);
        const snap = floating ? 0 : Math.round(rel / (Math.PI / 2)) * (Math.PI / 2);
        angle += (snap - rel) * Math.min(1, dt * 4);
      }
      st[o + F.ANGLE] = angle;

      // grounded heuristic: slow along up, low speed, and not floating
      const inSea = floating;
      const grounded = !inSea && Math.abs(vn) < 0.5 && speed < 1.2 && g > 2;
      // a landing after a proper hop or a fall: squish
      if (grounded && st[o + F.GROUNDED] === 0 && st[o + F.AIR] > 0.2) {
        sfx.a[0] = x;
        sfx.a[1] = y;
        sfx.a[2] = Math.min(1, st[o + F.AIR]);
        sfx.push(Sfx.JellySquish);
      }
      st[o + F.GROUNDED] = grounded ? st[o + F.GROUNDED] + dt : 0;
      st[o + F.AIR] = !grounded && Math.abs(vn) > 1.5 ? st[o + F.AIR] + dt : 0;
      st[o + F.SPEED] = speed;
      st[o + F.IN_SEA] = inSea ? 1 : 0;
      st[o + F.MOOD_T] -= dt;
      st[o + F.HOP_TIMER] -= dt;
      if (st[o + F.SITTING] > 0) st[o + F.SIP] += dt;
      // rare events live in their own small functions, so this hot loop keeps stable type feedback
      // (a deoptimised loop would box every double it touches)
      this.events(k, witch);
    }
  }

  /** mood, the chair, hops: reads and writes the state arrays only (k is a small integer) */
  private events(k: number, witch: Witch): void {
    const st = this.state;
    const o = k * STRIDE;
    const info = this.infos[k];
    const speed = st[o + F.SPEED];
    if (st[o + F.MOOD_T] <= 0 && st[o + F.MOOD] !== MOOD_HAPPY) st[o + F.MOOD] = MOOD_HAPPY;
    if ((speed > 3.5 || st[o + F.AIR] > 0.25) && st[o + F.MOOD] !== MOOD_GRUMPY) {
      st[o + F.MOOD] = MOOD_SURPRISED;
      st[o + F.MOOD_T] = 0.8;
    }
    // the chair jelly: sits and sips until disturbed, then drops the drink and sulks
    if (st[o + F.SITTING] > 0) {
      const dx = st[o + F.X] - st[o + F.HOME_X], dy = st[o + F.Y] - st[o + F.HOME_Y];
      if (this.age[k] >= 1.5 && (dx * dx + dy * dy > 0.5 * 0.5 || speed > 2.2)) {
        st[o + F.SITTING] = 0;
        st[o + F.MOOD] = MOOD_GRUMPY;
        st[o + F.MOOD_T] = 7;
        st[o + F.HOP_TIMER] = 6;
        this.dropDrink(k);
      }
      return;
    }
    const grounded = st[o + F.GROUNDED] > 0;
    if (st[o + F.HOP_TIMER] < 0.18 && grounded) st[o + F.SQUASH] = 1 - st[o + F.HOP_TIMER] / 0.18;
    if (st[o + F.HOP_TIMER] > 0) return;
    st[o + F.SQUASH] = 0;
    st[o + F.HOP_TIMER] = 2.5 + Math.random() * 4.5;
    const x = st[o + F.X], y = st[o + F.Y];
    const ux = st[o + F.UPX], uy = st[o + F.UPY];
    const tx = uy, ty = -ux;
    const m = info.mass;
    if (grounded && st[o + F.GROUNDED] > 0.3) {
      let dir = Math.random() < 0.5 ? -1 : 1;
      const wx = witch.x - x, wy = witch.y - y;
      const d2 = wx * wx + wy * wy;
      if (d2 < 25) {
        // curious: hop towards the witch, but away if she comes running
        const side = wx * tx + wy * ty > 0 ? 1 : -1;
        const approach = -(witch.vx * wx + witch.vy * wy) / Math.sqrt(d2 + 1e-6);
        dir = approach > 3 ? -side : Math.random() < 0.7 ? side : -side;
      }
      // stay near home so they don't wander off the beach
      const hx = st[o + F.HOME_X] - x, hy = st[o + F.HOME_Y] - y;
      const homeT = hx * tx + hy * ty;
      if (Math.abs(homeT) > 3) dir = homeT > 0 ? 1 : -1;
      this.physics.r[0] = m * (tx * dir * 1.7 + ux * 4.6);
      this.physics.r[1] = m * (ty * dir * 1.7 + uy * 4.6);
      this.impulse(k);
      sfx.a[0] = x;
      sfx.a[1] = y;
      sfx.a[2] = 1;
      sfx.a[3] = k;
      sfx.push(Sfx.JellyHop);
    } else if (st[o + F.IN_SEA] > 0 && Math.random() < 0.5) {
      // paddle a little
      const dir = Math.random() < 0.5 ? -1 : 1;
      this.physics.r[0] = m * (tx * dir * 1.2 + ux * 1.5);
      this.physics.r[1] = m * (ty * dir * 1.2 + uy * 1.5);
      this.impulse(k);
    }
  }

  /** b2ParticleGroup_ApplyLinearImpulseFrom on jelly k with the impulse in Physics.r[0], r[1] */
  private impulse(k: number): void {
    this.physics.b2.b2ParticleGroup_ApplyLinearImpulseFrom(this.infos[k].group, this.physics.mem.args);
  }

  /** push jellies near a point away from it (ground pound), and startle them */
  shove(x: number, y: number, radius: number): void {
    const st = this.state;
    for (let k = 0; k < this.infos.length; k++) {
      const o = k * STRIDE;
      const dx = st[o + F.X] - x, dy = st[o + F.Y] - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > radius || d < 1e-3) continue;
      const m = this.infos[k].mass * 5 * (1 - d / radius);
      this.physics.r[0] = (dx / d) * m + st[o + F.UPX] * m;
      this.physics.r[1] = (dy / d) * m + st[o + F.UPY] * m;
      this.impulse(k);
      if (st[o + F.MOOD] !== MOOD_GRUMPY) {
        st[o + F.MOOD] = MOOD_SURPRISED;
        st[o + F.MOOD_T] = 1.2;
      }
    }
  }

  private inSea(k: number): boolean {
    const x = this.state[k * STRIDE + F.X], y = this.state[k * STRIDE + F.Y];
    const oceans = this.physics.oceans;
    for (let i = 0; i < oceans.length; i++) {
      const oc = oceans[i];
      const dx = x - oc.cx, dy = y - oc.cy;
      if (dx * dx + dy * dy < (oc.radius + 0.15) * (oc.radius + 0.15)) return true;
    }
    return false;
  }

  private dropDrink(k: number): void {
    const st = this.state, o = k * STRIDE;
    const info = this.infos[k];
    const x = st[o + F.X], y = st[o + F.Y], vx = st[o + F.VX], vy = st[o + F.VY];
    const ux = st[o + F.UPX], uy = st[o + F.UPY], tx = uy, ty = -ux;
    const drink = info.drink;
    if (!drink) return;
    const physics = this.physics;
    const b2 = physics.b2;
    const r = physics.r;
    r[0] = x + tx * info.size * 0.6 + ux * info.size * 0.1;
    r[1] = y + ty * info.size * 0.6 + uy * info.size * 0.1;
    // a rare event: b2MakeRot's handle is fine here
    const rot = b2.b2MakeRot(Math.atan2(-ux, uy));
    r[2] = rot.c;
    r[3] = rot.s;
    rot.delete();
    physics.setTransform(drink);
    b2.b2Body_Enable(drink.id);
    physics.refreshBody(drink);
    r[0] = vx + tx * 1.5 + ux * 2;
    r[1] = vy + ty * 1.5 + uy * 2;
    physics.setVelocity(drink.id);
    b2.b2Body_SetAngularVelocity(drink.id, 4);
    this.drinkDropped = true;
  }

  drinkDropped = false;

  /** per frame */
  animate(witch: Witch, sparkles: Sparkles): void {
    const dt = clock[0];
    const st = this.state;
    for (let k = 0; k < this.infos.length; k++) {
      const o = k * STRIDE;
      st[o + F.BLINK] -= dt;
      if (st[o + F.BLINK] < -0.13) st[o + F.BLINK] = 1.5 + Math.random() * 4;
      // pupils ease towards the witch
      const ux = st[o + F.UPX], uy = st[o + F.UPY];
      const tx = uy, ty = -ux;
      let dx = witch.x - st[o + F.X], dy = witch.y - st[o + F.Y];
      const d = Math.sqrt(dx * dx + dy * dy) + 1e-6;
      dx /= d;
      dy /= d;
      const reach = d < 12 ? 1 : 0.2;
      const ex = (dx * tx + dy * ty) * reach, ey = (dx * ux + dy * uy) * reach;
      const e = 1 - Math.exp(-dt * 6);
      st[o + F.EYE_X] += (ex - st[o + F.EYE_X]) * e;
      st[o + F.EYE_Y] += (ey - st[o + F.EYE_Y]) * e;
      if (st[o + F.MOOD] === MOOD_GRUMPY && Math.random() < dt * 2) {
        const s = this.infos[k].size;
        {
          const ea = sparkles.a;
          ea[0] = st[o + F.X] + ux * s * 0.7;
          ea[1] = st[o + F.Y] + uy * s * 0.7;
          ea[2] = ux * 0.5;
          ea[3] = uy * 0.5;
          ea[4] = 0.6;
          ea[5] = 0.1;
          ea[6] = 255;
          ea[7] = 90;
          ea[8] = 90;
          sparkles.emit();
        }
      }
    }
  }

  render(batch: SpriteBatch, atlas: Atlas): void {
    const st = this.state;
    const parts = atlas.parts;
    for (let k = 0; k < this.infos.length; k++) {
      const info = this.infos[k];
      const o = k * STRIDE;
      const s = info.size;
      const x = st[o + F.X], y = st[o + F.Y];
      const angle = st[o + F.ANGLE];
      const c = Math.cos(angle), sn = Math.sin(angle);
      this.r[0] = x;
      this.r[1] = y;
      this.r[2] = c;
      this.r[3] = sn;
      // face frame: jelly local (fx, fy) -> world, scaled by the squash/stretch
      const sq = st[o + F.SQUASH];
      const sx = Math.min(1.5, Math.max(0.6, st[o + F.SX] * (1 + 0.15 * sq)));
      const sy = Math.min(1.5, Math.max(0.6, st[o + F.SY] * (1 - 0.2 * sq)));
      const mood = st[o + F.MOOD];
      const fy = 0.08 * s * sy;
      const eyeSep = 0.19 * s * sx;
      const blink = st[o + F.BLINK] < 0;
      const ex = st[o + F.EYE_X] * 0.045 * s, ey = st[o + F.EYE_Y] * 0.04 * s;
      const eyeScale = s * (mood === MOOD_SURPRISED ? 1.25 : 1);
      for (let side = -1; side <= 1; side += 2) {
        const lx = side * eyeSep, ly = fy;
        if (blink) {
          this.r[4] = lx;
          this.r[5] = ly;
          this.r[6] = 0;
          this.r[7] = eyeScale;
          this.r[8] = eyeScale;
          this.part(batch, parts['lid']);
        } else {
          this.r[4] = lx;
          this.r[5] = ly;
          this.r[6] = 0;
          this.r[7] = eyeScale;
          this.r[8] = eyeScale;
          this.part(batch, parts['eyeWhite']);
          this.r[4] = lx + ex;
          this.r[5] = ly + ey;
          this.r[6] = 0;
          this.r[7] = eyeScale;
          this.r[8] = eyeScale;
          this.part(batch, parts['pupil']);
        }
      }
      if (mood === MOOD_GRUMPY) {
        this.r[4] = 0;
        this.r[5] = fy + 0.15 * s;
        this.r[6] = 0;
        this.r[7] = s;
        this.r[8] = s;
        this.part(batch, parts['brows']);
      }
      const mouth = mood === MOOD_SURPRISED ? parts['mouthO'] : mood === MOOD_GRUMPY ? parts['mouthGrumpy'] : parts['mouthSmile'];
      this.r[4] = 0.02 * s;
      this.r[5] = fy - 0.17 * s * sy;
      this.r[6] = 0;
      this.r[7] = s;
      this.r[8] = s;
      this.part(batch, mouth);
      switch (info.outfit) {
        case 'sunglasses':
          if (st[o + F.SITTING] > 0 || mood !== MOOD_GRUMPY) {
            this.r[4] = 0;
            this.r[5] = fy + 0.02 * s;
            this.r[6] = 0;
            this.r[7] = s * sx * 0.95;
            this.r[8] = s;
            this.part(batch, parts['sunglasses']);
          }
          break;
        case 'goggles':
          this.r[4] = 0;
          this.r[5] = fy;
          this.r[6] = 0;
          this.r[7] = s * sx * 0.9;
          this.r[8] = s;
          this.part(batch, parts['goggles']);
          break;
        case 'swimsuit':
          this.r[4] = 0;
          this.r[5] = -0.3 * s * sy;
          this.r[6] = 0;
          this.r[7] = s * sx * 0.92;
          this.r[8] = s;
          this.part(batch, parts['swimsuit']);
          break;
        case 'ring':
          this.r[4] = 0;
          this.r[5] = -0.12 * s * sy;
          this.r[6] = 0;
          this.r[7] = s * sx * 0.95;
          this.r[8] = s;
          this.part(batch, parts['swimRing']);
          break;
      }
      if (st[o + F.SITTING] > 0) {
        // sip every few seconds: the glass rises to the mouth
        const t = st[o + F.SIP] % 5;
        const sip = t > 3.6 && t < 4.6 ? Math.sin(((t - 3.6) / 1.0) * Math.PI) : 0;
        this.r[4] = 0.5 * s - sip * 0.2 * s;
        this.r[5] = -0.35 * s + sip * 0.15 * s;
        this.r[6] = -0.2 - sip * 0.4;
        this.r[7] = s * 0.9;
        this.r[8] = s * 0.9;
        this.part(batch, parts['pinaColada']);
      }
    }
    // the dropped drink follows its body
    for (let k = 0; k < this.infos.length; k++) {
      const drink = this.infos[k].drink;
      if (!drink || !this.drinkDropped) continue;
      const xo = 4 * drink.index;
      const xf = this.physics.xf;
      const p = parts['pinaColada'];
      this.r[0] = xf[xo];
      this.r[1] = xf[xo + 1];
      this.r[2] = xf[xo + 2];
      this.r[3] = xf[xo + 3];
      this.r[4] = 0;
      this.r[5] = -0.18;
      this.r[6] = 0;
      this.r[7] = 0.75;
      this.r[8] = 0.75;
      this.part(batch, p);
    }
  }

  /** draw a part with its pivot at local (lx, ly) of a frame (x, y, c, s), rotated by `rot`, scaled */
  /** registers: 0-3 frame x, y, cos, sin; 4 lx, 5 ly, 6 rotation, 7 scale x, 8 scale y */
  private readonly r = new Float64Array(9);

  /** draw a part with its pivot at local (lx, ly) of the frame, rotated and scaled (see r) */
  private part(batch: SpriteBatch, p: Part): void {
    const R = this.r;
    const x = R[0], y = R[1], c = R[2], s = R[3], lx = R[4], ly = R[5], rot = R[6], scaleX = R[7], scaleY = R[8];
    const w = p.w * scaleX, h = p.h * scaleY;
    const cr = Math.cos(rot), sr = Math.sin(rot);
    // part corner relative to the pivot, in the jelly frame
    const ox = -p.px * scaleX, oy = -p.py * scaleY;
    const cx = lx + cr * ox - sr * oy, cy = ly + sr * ox + cr * oy;
    const ax = cr * w, ay = sr * w, bx = -sr * h, by = cr * h;
    const q = batch.args(0, 255, 255, 255, 255);
    q[0] = x + c * cx - s * cy;
    q[1] = y + s * cx + c * cy;
    q[2] = c * ax - s * ay;
    q[3] = s * ax + c * ay;
    q[4] = c * bx - s * by;
    q[5] = s * bx + c * by;
    q[6] = p.u0;
    q[7] = p.v0;
    q[8] = p.u1;
    q[9] = p.v1;
    batch.quad();
  }
}
