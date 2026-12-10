import { clock } from '../math';
// Pooled visual effects (fixed-size typed arrays, no per-frame allocation).
import { SpriteMode, type SpriteBatch } from './batches';

const SP = 10; // x, y, vx, vy, life, maxLife, size, r, g, b

export class Sparkles {
  private readonly data: Float32Array;
  private next = 0;
  constructor(readonly capacity: number) {
    this.data = new Float32Array(capacity * SP);
  }

  /** argument registers for emit(): x, y, vx, vy, life, size, r, g, b (no boxed double arguments) */
  readonly a = new Float64Array(9);

  emit(): void {
    const o = this.next * SP;
    const d = this.data, a = this.a;
    d[o] = a[0];
    d[o + 1] = a[1];
    d[o + 2] = a[2];
    d[o + 3] = a[3];
    d[o + 4] = a[4];
    d[o + 5] = a[4];
    d[o + 6] = a[5];
    d[o + 7] = a[6];
    d[o + 8] = a[7];
    d[o + 9] = a[8];
    this.next = (this.next + 1) % this.capacity;
  }

  update(): void {
    const dt = clock[0];
    const d = this.data;
    const k = Math.exp(-dt * 1.5);
    for (let o = 0; o < d.length; o += SP) {
      if (d[o + 4] <= 0) continue;
      d[o + 4] -= dt;
      d[o] += d[o + 2] * dt;
      d[o + 1] += d[o + 3] * dt;
      d[o + 2] *= k;
      d[o + 3] *= k;
    }
  }

  draw(batch: SpriteBatch, timeRef: Float64Array, mode: number = SpriteMode.Sparkle): void {
    const time = timeRef[0];
    const d = this.data;
    for (let o = 0; o < d.length; o += SP) {
      const life = d[o + 4];
      if (life <= 0) continue;
      const t = life / d[o + 5];
      const size = d[o + 6] * (0.4 + 0.6 * t) * (0.8 + 0.2 * Math.sin(time * 20 + o));
      const q = batch.args(mode, d[o + 7], d[o + 8], d[o + 9], Math.round(255 * Math.min(1, t * 1.5)));
      q[0] = d[o];
      q[1] = d[o + 1];
      q[2] = q[3] = size;
      q[4] = time * 2 + o;
      batch.centred();
    }
  }
}

/** expanding ripples on the analytic ocean: x, y, age, amplitude for the ocean shader */
export class Ripples {
  readonly data = new Float32Array(16 * 4);
  private next = 0;

  spawn(x: number, y: number, amplitude: number): void {
    const o = this.next * 4;
    this.data[o] = x;
    this.data[o + 1] = y;
    this.data[o + 2] = 0;
    this.data[o + 3] = amplitude;
    this.next = (this.next + 1) % 16;
  }

  update(): void {
    const dt = clock[0];
    for (let o = 0; o < this.data.length; o += 4) {
      if (this.data[o + 3] <= 0) continue;
      this.data[o + 2] += dt;
      if (this.data[o + 2] > 4) this.data[o + 3] = 0;
    }
  }
}
