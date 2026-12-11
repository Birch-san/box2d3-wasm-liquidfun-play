// Draws the heroine from atlas parts with a little procedural animation: walk cycle and bob, jump,
// fall, flight and ground-pound poses, hair / cape / ribbon / hat lag (springs), blinking, a wand arm
// that points at the cursor while casting, and a skid pose when she turns round at speed (leaning
// back against her motion, front foot planted ahead, arms thrown back, hair, skirt, ribbon and cape
// swinging forward); the turn itself is a one-frame snap of her facing, as in classic platformers.
//
// Two skins share one skeleton: the magical girl (default) and the original witch (?skin=witch or
// the settings menu). A skin is data: an ordered list of slots (part, attachment point, which
// animated angle drives it). Drawing is allocation free: per-frame values live in typed arrays and
// part() reads its arguments from registers (doubles passed as arguments would be boxed).
import type { Atlas, Part } from './art';
import type { SpriteBatch } from './batches';
import type { Witch } from '../physics/character';
import { Spring, clamp, clock } from '../math';

// animated angles (indices into anim[])
const A_NONE = 0, A_HAIR = 1, A_CAPE = 2, A_LEG_B = 3, A_ARM_B = 4, A_DRESS = 5, A_LEG_F = 6, A_HEAD = 7,
  A_HAT = 8, A_ARM_F = 9, A_WAND = 10, A_RIBBON = 11;

interface Slot {
  part: string;
  /** attachment point in the body frame (facing right, y up, origin at the body centre) */
  x: number;
  y: number;
  angle: number;
  /** extra constant rotation */
  rot?: number;
  bob?: boolean;
  shade?: number;
  /** head variants: part name + Blink / Surprised */
  head?: boolean;
  /** attach to the front hand (the wand) */
  hand?: boolean;
  /** hat: follows the head's tilt with an offset */
  hat?: boolean;
}

export type SkinName = 'magical' | 'witch';

const SKINS: Record<SkinName, Slot[]> = {
  witch: [
    { part: 'hairBack', x: -0.04, y: 0.42, angle: A_HAIR, bob: true },
    { part: 'cape', x: 0, y: 0.09, angle: A_CAPE, bob: true },
    { part: 'leg', x: -0.06, y: -0.36, angle: A_LEG_B, shade: 0.85 },
    { part: 'arm', x: -0.1, y: 0.05, angle: A_ARM_B, bob: true, shade: 0.85 },
    { part: 'dress', x: 0, y: -0.12, angle: A_DRESS, bob: true },
    { part: 'leg', x: 0.05, y: -0.36, angle: A_LEG_F },
    { part: 'head', x: 0.02, y: 0.06, angle: A_HEAD, bob: true, head: true },
    { part: 'hat', x: 0, y: 0.47, angle: A_HAT, rot: -0.12, bob: true, hat: true },
    { part: 'arm', x: 0.11, y: 0.05, angle: A_ARM_F, bob: true },
    { part: 'wand', x: 0, y: 0, angle: A_WAND, hand: true },
  ],
  magical: [
    { part: 'mg.tails', x: -0.03, y: 0.43, angle: A_HAIR, bob: true },
    { part: 'mg.bow', x: -0.13, y: -0.06, angle: A_RIBBON, bob: true },
    { part: 'mg.leg', x: -0.06, y: -0.36, angle: A_LEG_B, shade: 0.86 },
    { part: 'mg.arm', x: -0.1, y: 0.06, angle: A_ARM_B, bob: true, shade: 0.86 },
    { part: 'mg.dress', x: 0, y: -0.12, angle: A_DRESS, bob: true },
    { part: 'mg.leg', x: 0.05, y: -0.36, angle: A_LEG_F },
    { part: 'mg.head', x: 0.02, y: 0.06, angle: A_HEAD, bob: true, head: true },
    { part: 'mg.beret', x: -0.04, y: 0.5, angle: A_HAT, rot: 0.2, bob: true, hat: true },
    { part: 'mg.arm', x: 0.11, y: 0.06, angle: A_ARM_F, bob: true },
    { part: 'mg.wand', x: 0, y: 0, angle: A_WAND, hand: true },
  ],
};

export class WitchAnimator {
  skin: SkinName = 'magical';
  /** walk / swim cycle phase (a footstep or a stroke every pi) */
  phase = 0;
  private flip = 1;
  /** skid lean (radians, eased in and out over a few frames) */
  private lean = 0;
  private wasSkid = false;
  private readonly cape = new Spring();
  private readonly hair = new Spring();
  private readonly hat = new Spring();
  private readonly ribbon = new Spring();
  private readonly armAim = new Spring();
  private blink = 2;
  private readonly anim = new Float64Array(12);
  // world-space wand tip and feet, for the sparkles
  wandX = 0;
  wandY = 0;
  footX = 0;
  footY = 0;

  update(w: Witch): void {
    const dt = clock[0];
    const speed = Math.abs(w.walkSpeed);
    if (w.swimming) this.phase += dt * (4 + speed * 1.5);
    else if (w.onGround) this.phase += speed * dt * 2.6;
    else this.phase += dt * 2;
    // the turn is a snap (no mirroring animation): during a skid `facing` is still her old direction
    this.flip = w.facing;
    const skid = w.skidding && w.onGround;
    // The lean is relative to her facing, so it must not outlast the skid: easing it out after the
    // facing snap mirrored the leftover lean into a forward tip, a visible rock at every turn. In
    // (two or three frames) is quick; out is instant, with the snap (as in classic platformers: the
    // skid frame, then straight into the run the other way).
    this.lean = skid ? this.lean + (0.3 - this.lean) * (1 - Math.exp(-dt * 45)) : 0;
    if (skid && !this.wasSkid) {
      // the brake throws what hangs loose forward at once (a skid lasts only ~0.1 s at full speed)
      this.hair.v = this.hair.v + 14;
      this.cape.v = this.cape.v + 14;
      this.ribbon.v = this.ribbon.v + 16;
      this.hat.v = this.hat.v + 6;
    }
    this.wasSkid = skid;
    // facing-relative motion: positive = forward
    const forward = w.walkSpeed * w.facing;
    // skidding, what hangs loose swings forward (her momentum carries it on)
    this.cape.target = w.swimming ? 0.7 : skid ? 0.6 : clamp(-forward * 0.1 + w.upSpeed * 0.06, -1.0, 0.35);
    this.cape.omega = skid ? 22 : 9;
    this.cape.step();
    this.ribbon.target = w.swimming ? 0.9 + 0.2 * Math.sin(this.phase * 0.7) : skid ? 0.75 : clamp(-forward * 0.13 + w.upSpeed * 0.08, -1.2, 0.5);
    this.ribbon.omega = skid ? 20 : 7;
    this.ribbon.step();
    this.hair.target = w.swimming ? 0.6 + 0.15 * Math.sin(this.phase) : skid ? 0.55 : clamp(-forward * 0.07 + w.upSpeed * 0.06, -0.8, 0.35);
    this.hair.omega = skid ? 24 : 10;
    this.hair.step();
    this.hat.target = skid ? 0.3 : clamp(-forward * 0.035 - w.upSpeed * 0.02, -0.35, 0.25);
    this.hat.omega = 12;
    this.hat.step();
    this.blink -= dt;
    if (this.blink < -0.12) this.blink = 2 + Math.random() * 3;
  }

  /** cast: world position of the magic (cursor) */
  draw(batch: SpriteBatch, atlas: Atlas, w: Witch, cast: Float64Array, casting: boolean): void {
    const P = atlas.parts;
    const flip = this.flip;
    // the skid lean: the whole figure tips back against her motion about her feet (0.87 m below the
    // body centre), so the feet stay planted
    const la = w.angle + this.lean * flip;
    const c = Math.cos(la), s = Math.sin(la);
    const c0 = Math.cos(w.angle), s0 = Math.sin(w.angle);
    const ox = w.x + s0 * 0.87 - s * 0.87, oy = w.y - c0 * 0.87 + c * 0.87;
    const speed = Math.abs(w.walkSpeed);
    const k = w.onGround && !w.swimming ? clamp(speed / 3, 0, 1) : 0;
    const swing = Math.sin(this.phase) * 0.6 * k;
    const bob = Math.abs(Math.sin(this.phase)) * 0.045 * k;
    let legF = swing, legB = -swing, armF = -swing * 0.7, armB = swing * 0.7, dress = -swing * 0.04;
    if (w.skidding && w.onGround) {
      // skid: front foot braced ahead, back leg bent under her, both arms flung back for balance,
      // the skirt's hem swinging forward
      legF = 0.42; legB = -0.12; armF = -1.45; armB = -0.95; dress = 0.2;
    } else if (w.swimming && !w.onGround) {
      // paddling arms and kicking feet; skirt and hair float (springs above)
      const p = this.phase;
      armF = -1.6 + Math.sin(p) * 1.1;
      armB = -1.6 - Math.sin(p) * 1.1;
      legF = Math.sin(p * 1.5) * 0.45 - 0.2;
      legB = -Math.sin(p * 1.5) * 0.45 - 0.2;
    } else if (!w.onGround) {
      if (w.pounding) {
        legF = 0.9; legB = 0.6; armF = -2.8; armB = 2.8;
      } else if (w.levitating) {
        legF = -0.25; legB = -0.45; armF = -1.2; armB = 0.5;
      } else if (w.upSpeed > 0.5) {
        legF = 0.7; legB = -0.35; armF = -0.6; armB = 0.9;
      } else {
        legF = 0.35; legB = -0.2; armF = -2.4; armB = 2.2;
      }
    }
    // the casting arm points at the cursor (in the mirrored body frame)
    if (casting) {
      const dx = cast[0] - w.x, dy = cast[1] - w.y;
      const lx = (c * dx + s * dy) * Math.sign(flip), ly = -s * dx + c * dy;
      this.armAim.target = Math.atan2(ly, lx) + Math.PI / 2;
    } else {
      this.armAim.target = armF;
    }
    this.armAim.omega = 18;
    this.armAim.step();
    armF = this.armAim.x;

    const anim = this.anim;
    anim[A_NONE] = 0;
    anim[A_HAIR] = this.hair.x;
    anim[A_CAPE] = this.cape.x;
    anim[A_RIBBON] = this.ribbon.x;
    anim[A_LEG_B] = legB;
    anim[A_ARM_B] = armB;
    anim[A_DRESS] = dress;
    anim[A_LEG_F] = legF;
    anim[A_HEAD] = this.hair.x * 0.15;
    anim[A_HAT] = this.hat.x;
    anim[A_ARM_F] = armF;
    anim[A_WAND] = armF - Math.PI / 2;

    const R = this.r;
    R[7] = flip;
    R[8] = ox;
    R[9] = oy;
    R[10] = c;
    R[11] = s;
    const surprised = (!w.onGround && !w.swimming && w.upSpeed < -5) || w.pounding || w.diving > 0;
    const slots = SKINS[this.skin];
    // the front hand (end of the front arm), for the wand
    const handX = 0.11 + Math.sin(armF) * 0.29, handY = 0.05 + bob - Math.cos(armF) * 0.29;
    for (let i = 0; i < slots.length; i++) {
      const sl = slots[i];
      let part = P[sl.part];
      if (sl.head) part = this.blink < 0 ? P[sl.part + 'Blink'] : surprised ? P[sl.part + 'Surprised'] : part;
      if (sl.hand) {
        R[4] = handX;
        R[5] = handY;
      } else if (sl.hat) {
        R[4] = sl.x - Math.sin(this.hair.x * 0.15) * 0.4;
        R[5] = sl.y + bob;
      } else {
        R[4] = sl.x;
        R[5] = sl.y + (sl.bob ? bob : 0);
      }
      R[6] = anim[sl.angle] + (sl.rot ?? 0);
      R[12] = sl.shade ?? 1;
      this.part(batch, part);
    }
    // wand tip and feet in world space
    const wandA = anim[A_WAND];
    const tipLx = (handX + Math.cos(wandA) * 0.46) * flip, tipLy = handY + Math.sin(wandA) * 0.46;
    this.wandX = ox + c * tipLx - s * tipLy;
    this.wandY = oy + s * tipLx + c * tipLy;
    this.footX = w.x + s0 * 0.85;
    this.footY = w.y - c0 * 0.85;
  }

  /** registers: 4 lx, 5 ly, 6 rotation, 7 flip, 8 x, 9 y, 10 cos, 11 sin, 12 shade */
  private readonly r = new Float64Array(13);

  private part(batch: SpriteBatch, p: Part): void {
    const R = this.r;
    const lx = R[4], ly = R[5], r = R[6], flip = R[7], x = R[8], y = R[9], c = R[10], s = R[11];
    const cr = Math.cos(r), sr = Math.sin(r);
    const ox = -p.px, oy = -p.py;
    // corner in the body frame (unmirrored), then mirrored for the facing direction
    const qx = (lx + cr * ox - sr * oy) * flip;
    const qy = ly + sr * ox + cr * oy;
    const ax = cr * p.w * flip, ay = sr * p.w, bx = -sr * p.h * flip, by = cr * p.h;
    const g = Math.round(255 * R[12]);
    const q = batch.args(0, g, g, g, 255);
    q[0] = x + c * qx - s * qy;
    q[1] = y + s * qx + c * qy;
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
