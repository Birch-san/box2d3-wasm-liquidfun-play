export const TAU = Math.PI * 2;

/** wrap an angle into (-pi, pi] */
export function wrapAngle(a: number): number {
  a = a % TAU;
  if (a <= -Math.PI) a += TAU;
  else if (a > Math.PI) a -= TAU;
  return a;
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** deterministic PRNG (mulberry32) so level dressing is the same every load */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Critically damped spring, integrated exactly for any dt (frame-rate independent).
 * State lives in the object, so stepping it allocates nothing.
 */
export class Spring {
  /** x, v, target, omega in a typed array: double stores into it never allocate */
  private readonly s = new Float64Array(4);
  constructor(x = 0, v = 0) {
    this.s[0] = x;
    this.s[1] = v;
    this.s[3] = 1;
  }
  get x(): number { return this.s[0]; }
  set x(value: number) { this.s[0] = value; }
  get v(): number { return this.s[1]; }
  set v(value: number) { this.s[1] = value; }
  get target(): number { return this.s[2]; }
  set target(value: number) { this.s[2] = value; }
  get omega(): number { return this.s[3]; }
  set omega(value: number) { this.s[3] = value; }

  /** advance by the frame dt (clock[0]) towards target with angular frequency omega */
  step(): void {
    const s = this.s;
    const dt = clock[0], target = s[2], omega = s[3];
    const delta = s[0] - target;
    const e = Math.exp(-omega * dt);
    const tmp = (s[1] + omega * delta) * dt;
    s[1] = (s[1] - omega * tmp) * e;
    s[0] = target + (delta + tmp) * e;
  }
}

/**
 * Shared "registers" for values that would otherwise be passed as double arguments every frame or
 * step: V8 boxes doubles passed to functions it does not inline, which is garbage.
 * [0] frame dt (s), [1] step dt (s), [2] simulated time (s)
 */
export const clock = new Float64Array(3);
