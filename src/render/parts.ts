// Drawing atlas parts in a moving frame, with the arguments in registers (no double arguments, so no
// boxed numbers in code V8 has not optimized). Shared by the tree characters, fruit, leaves, meteors.
import { SpriteMode, type SpriteBatch } from './batches';
import type { Part } from './art';

export class PartPainter {
  /**
   * registers: 0-3 frame x, y, cos, sin; 4 lx, 5 ly (pivot in the frame), 6 rotation, 7 scale x,
   * 8 scale y, 9-12 colour r, g, b, a (Tinted mode when not all 255)
   */
  readonly r = new Float64Array(13);

  /** set the frame (registers 0-3) from a position and an angle */
  frame(x: number, y: number, angle: number): void {
    const r = this.r;
    r[0] = x;
    r[1] = y;
    r[2] = Math.cos(angle);
    r[3] = Math.sin(angle);
  }

  /** part at local (lx, ly) = r[4], r[5], rotated r[6], scaled r[7], r[8], untinted */
  draw(batch: SpriteBatch, p: Part): void {
    const R = this.r;
    R[9] = 255;
    R[10] = 255;
    R[11] = 255;
    R[12] = 255;
    this.tinted(batch, p);
  }

  /** as draw(), multiplied by the colour in r[9..12] */
  tinted(batch: SpriteBatch, p: Part): void {
    const R = this.r;
    const x = R[0], y = R[1], c = R[2], s = R[3], lx = R[4], ly = R[5], rot = R[6], scaleX = R[7], scaleY = R[8];
    const w = p.w * scaleX, h = p.h * scaleY;
    const cr = Math.cos(rot), sr = Math.sin(rot);
    const ox = -p.px * scaleX, oy = -p.py * scaleY;
    const cx = lx + cr * ox - sr * oy, cy = ly + sr * ox + cr * oy;
    const ax = cr * w, ay = sr * w, bx = -sr * h, by = cr * h;
    const plain = R[9] === 255 && R[10] === 255 && R[11] === 255 && R[12] === 255;
    const q = batch.args(plain ? SpriteMode.Texture : SpriteMode.Tinted, R[9], R[10], R[11], R[12]);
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
