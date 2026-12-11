// Variable gravity. World gravity is zero; every particle and dynamic body gets g(position) from the
// level's field sources before each physics step.
//
// Sources are stored in one flat Float64Array (no objects in the hot loop). The field direction comes
// from idealised smooth shapes, never from the bumpy collision outlines, so "up" is smooth:
// - a circle (the planet body), optionally unioned with a capsule (a protrusion such as the tomato's
//   stalk) through a polynomial smooth-min of the two distance fields, so the direction blends
//   smoothly at the junction and you can walk up the stalk, over its tip and down the other side;
// - full strength in a shell up to `inner` metres above the idealised surface, then a smoothstep fade
//   to zero at `outer`;
// - an "Escher" source adds a tangential (swirl) component, which is non-conservative: going round
//   the planet gains energy, which is what drives the perpetual waterfall.
//
// Several sources are combined by *dominance*: weights w = falloff * exp(-height / tau), so the field
// of the planet you are closest to (by height above its surface) wins, with a smooth hand-over a few
// tenths of a metre wide where two planets come close. Standing on one planet you never feel the
// next one; jumping across the hand-over line (at a launch point) gets you captured by the other.
//
// The per-particle pass also implements the analytic ocean for particle water (neutral buoyancy near
// the ocean surface) and for jellies (they float), the surf that washes waves up the beach, the
// witch's magic attractor at the mouse, and accumulates per-jelly moments and per-planet particle
// counts, all in one tight loop over the zero-copy position/velocity/colour views.

import { clock } from '../math';
import {
  MAT_DRAG, MAT_FOAM, MAT_GOO, MAT_GRAVITY, MAT_GUM, MAT_JELLY0, MAT_JELLY_COUNT, MAT_LAVA, MAT_MUD, MAT_REST, MAT_SAND, isWaterLike,
} from './materials';
import { GravityZones } from './zones';

// layout of one source in the flat array
const CX = 0, CY = 1, R = 2, AX = 3, AY = 4, BX = 5, BY = 6, CR = 7, SMOOTH = 8, G0 = 9, INNER = 10, OUTER = 11,
  SWIRL = 12, DRAG = 13, OCEAN = 14, SURF_AMP = 15, SURF_ANGLE = 16, SURF_HALF = 17, SURF_PERIOD = 18, REACH2 = 19;
// a union of two rounded boxes instead of the circle (the L-shaped planet): kind, then per box centre,
// half extents, rotation (cos, sin), corner radius; the smooth-min radius of the union
const KIND = 20, BOX0 = 21, BOX_STRIDE = 7, BOX_SMOOTH = 35;
const KIND_BOXES = 2;
const STRIDE = 36;
const MAX_SOURCES = 16;

// wind sources (a tree blowing, or inhaling): mouth x, y, direction x, y, cos of the cone half angle,
// range, speed (m/s, negative: a sink towards the mouth), swirl (m/s, tangential part of a sink),
// strength 0..1 (animated), planet centre x, y (the wind follows the planet's curvature)
export const enum Wind {
  X = 0, Y = 1, DX = 2, DY = 3, COS = 4, RANGE = 5, SPEED = 6, SWIRL = 7, ON = 8, PX = 9, PY = 10,
}
const W_X = Wind.X, W_Y = Wind.Y, W_DX = Wind.DX, W_DY = Wind.DY, W_COS = Wind.COS, W_RANGE = Wind.RANGE,
  W_SPEED = Wind.SPEED, W_SWIRL = Wind.SWIRL, W_ON = Wind.ON, W_PX = Wind.PX, W_PY = Wind.PY;
export const WIND_STRIDE = 11;
const MAX_WINDS = 6;
/** how fast particles take on the wind's velocity (1/s) */
const WIND_GRIP = 2.2;
/** dominance length scale (m): how sharply the nearest planet takes over */
const TAU = 0.6;
/** metres of advantage for the home planet in Mizuha's own field samples */
const HOME_BIAS = 2.6;

export interface SourceDef {
  x: number;
  y: number;
  /** surface radius of the idealised circle */
  radius: number;
  /** optional capsule (protrusion) unioned with the circle: segment a-b and radius */
  capsule?: { ax: number; ay: number; bx: number; by: number; radius: number; smooth: number };
  /** surface gravity, m/s^2 */
  g: number;
  /** full strength up to this height above the surface */
  inner: number;
  /** zero beyond this height above the surface */
  outer: number;
  /** tangential acceleration (counter-clockwise positive), scaled by the same falloff */
  swirl?: number;
  /** linear drag (1/s) for particles inside this field */
  drag?: number;
  /** analytic ocean surface radius (0: none) */
  ocean?: number;
  /** surf: tangential push amplitude (m/s^2), sector centre angle, sector half width, period (s) */
  surfAmp?: number;
  surfAngle?: number;
  surfHalf?: number;
  surfPeriod?: number;
  /**
   * a union of two rounded boxes (centre, half extents, angle, corner radius), smooth-min'ed with
   * `smooth`, instead of the circle: flat faces with uniform gravity (the L-shaped planet). `radius`
   * then only sizes nearest() and the dominance range.
   */
  boxes?: { boxes: { cx: number; cy: number; hx: number; hy: number; angle: number; round: number }[]; smooth: number };
}

export interface Attractor {
  x: number;
  y: number;
  /** +1 attract, -1 repel, 0 off */
  mode: number;
  radius: number;
  strength: number;
}

export class GravityField {
  readonly data = new Float64Array(MAX_SOURCES * STRIDE);
  count = 0;
  /** local fields that override the blend inside their regions (bridge, gravity train, bend, column) */
  readonly zones = new GravityZones();
  /** time used by the surf oscillation */
  time = 0;

  /** input of sample() and nearest(): the position (a register, so no double arguments get boxed) */
  readonly at = new Float64Array(2);
  // outputs of sample()
  gx = 0;
  gy = 0;
  /** index of the dominant source at the last sample, -1 if none */
  dominant = -1;
  /** a source favoured by sample() (Mizuha's home planet; -1 for everything else) */
  home = -1;
  /** outputs of nearest(): unit direction towards the nearest planet surface, and its height */
  readonly near = new Float64Array(3);

  // per-source evaluation registers: outward normal x, y, height, falloff
  private readonly ev = new Float64Array(4);

  /** swimming probe (x, y, radius^2), set before the particle pass; outputs: water particles near it */
  readonly probe = new Float64Array(3);
  probeCount = 0;
  probeVx = 0;
  probeVy = 0;

  /** wind sources (WIND_STRIDE values each), animated by their owners every step */
  readonly winds = new Float64Array(MAX_WINDS * WIND_STRIDE);
  windCount = 0;
  private readonly activeWinds = new Int32Array(MAX_WINDS);
  /** output of windAt(): the wind velocity at `at` */
  readonly wind = new Float64Array(2);

  /** lava particles near the probe in the last pass (Mizuha gets bounced out of lava) */
  probeLava = 0;
  /** mud and foam particles near the probe in the last pass (foam also counts in probeCount) */
  probeMud = 0;
  probeFoam = 0;
  /** gum particles near the probe in the last pass */
  probeGum = 0;
  private gumAcc = 0;
  private mudAcc = 0;
  private foamAcc = 0;
  /**
   * The bubble bath: foam under its still-water line rises (buoyant), above it it is light. Planet
   * centre x, y, water line radius, cos of the tub's half angle, tub direction x, y, active (0 / 1).
   */
  readonly bath = new Float64Array(7);
  private pcAcc = 0;
  private pvxAcc = 0;
  private pvyAcc = 0;
  private lavaAcc = 0;

  // outputs of the particle pass
  readonly sourceCounts = new Int32Array(MAX_SOURCES);
  readonly jellySums = new Float64Array(MAX_JELLY_SUMS);
  particlePassMs = 0;

  add(def: SourceDef): number {
    if (this.count >= MAX_SOURCES) throw new Error('too many gravity sources');
    const o = this.count * STRIDE;
    const d = this.data;
    d[o + CX] = def.x;
    d[o + CY] = def.y;
    d[o + R] = def.radius;
    const c = def.capsule;
    d[o + AX] = c ? c.ax : def.x;
    d[o + AY] = c ? c.ay : def.y;
    d[o + BX] = c ? c.bx : def.x;
    d[o + BY] = c ? c.by : def.y;
    d[o + CR] = c ? c.radius : 0;
    d[o + SMOOTH] = c ? c.smooth : 1;
    d[o + G0] = def.g;
    d[o + INNER] = def.inner;
    d[o + OUTER] = def.outer;
    d[o + SWIRL] = def.swirl ?? 0;
    d[o + DRAG] = def.drag ?? 0;
    d[o + OCEAN] = def.ocean ?? 0;
    d[o + SURF_AMP] = def.surfAmp ?? 0;
    d[o + SURF_ANGLE] = def.surfAngle ?? 0;
    d[o + SURF_HALF] = def.surfHalf ?? 0;
    d[o + SURF_PERIOD] = def.surfPeriod ?? 1;
    let reach = def.radius + def.outer;
    if (c) {
      reach = Math.max(reach, Math.hypot(c.ax - def.x, c.ay - def.y) + c.radius + def.outer + c.smooth,
        Math.hypot(c.bx - def.x, c.by - def.y) + c.radius + def.outer + c.smooth);
    }
    const bx = def.boxes;
    d[o + KIND] = bx ? KIND_BOXES : 0;
    if (bx) {
      for (let k = 0; k < 2; k++) {
        const b = bx.boxes[k], q = o + BOX0 + k * BOX_STRIDE;
        d[q] = b.cx;
        d[q + 1] = b.cy;
        d[q + 2] = b.hx;
        d[q + 3] = b.hy;
        d[q + 4] = Math.cos(b.angle);
        d[q + 5] = Math.sin(b.angle);
        d[q + 6] = b.round;
        reach = Math.max(reach, Math.hypot(b.cx - def.x, b.cy - def.y) + Math.hypot(b.hx, b.hy) + def.outer + bx.smooth);
      }
      d[o + BOX_SMOOTH] = bx.smooth;
    }
    d[o + REACH2] = reach * reach;
    return this.count++;
  }

  /** signed distance and outward normal of rounded box q at (at[0], at[1]), into bev (no double arguments) */
  private readonly bev = new Float64Array(3);
  private box(q: number): void {
    const d = this.data, bev = this.bev;
    const x = this.at[0], y = this.at[1];
    const c = d[q + 4], s = d[q + 5], rr = d[q + 6];
    const rx = x - d[q], ry = y - d[q + 1];
    const lx = c * rx + s * ry, ly = -s * rx + c * ry;
    const ax = lx < 0 ? -lx : lx, ay = ly < 0 ? -ly : ly;
    const ex = ax - (d[q + 2] - rr), ey = ay - (d[q + 3] - rr);
    let nx = 0, ny = 0, h = 0;
    if (ex > 0 && ey > 0) {
      const l = Math.sqrt(ex * ex + ey * ey);
      h = l - rr;
      nx = ex / l;
      ny = ey / l;
    } else if (ex > ey) {
      h = ex - rr;
      nx = 1;
    } else {
      h = ey - rr;
      ny = 1;
    }
    if (lx < 0) nx = -nx;
    if (ly < 0) ny = -ny;
    bev[0] = h;
    bev[1] = c * nx - s * ny;
    bev[2] = s * nx + c * ny;
  }

  /** the boxes' union (evaluate()'s first half for KIND_BOXES): ev[0..2] = normal, height */
  private evaluateBoxes(o: number): void {
    const d = this.data, ev = this.ev, bev = this.bev;
    this.box(o + BOX0);
    const h1 = bev[0], n1x = bev[1], n1y = bev[2];
    this.box(o + BOX0 + BOX_STRIDE);
    const h2 = bev[0], n2x = bev[1], n2y = bev[2];
    const k = d[o + BOX_SMOOTH];
    let m = 0.5 + 0.5 * (h2 - h1) / k;
    m = m < 0 ? 0 : m > 1 ? 1 : m;
    let nx = n2x * (1 - m) + n1x * m, ny = n2y * (1 - m) + n1y * m;
    const nl = Math.sqrt(nx * nx + ny * ny);
    if (nl > 1e-6) {
      nx /= nl;
      ny /= nl;
    } else {
      nx = n1x;
      ny = n1y;
    }
    ev[0] = nx;
    ev[1] = ny;
    ev[2] = h2 * (1 - m) + h1 * m - k * m * (1 - m);
  }

  /**
   * Distance field of source o at (at[0], at[1]): ev = outward unit normal, height above the
   * idealised surface, falloff. Returns false when out of range. No arguments boxed, no allocation.
   */
  private evaluate(o: number): boolean {
    const d = this.data, ev = this.ev;
    const x = this.at[0], y = this.at[1];
    const dx = x - d[o + CX], dy = y - d[o + CY];
    const r2 = dx * dx + dy * dy;
    if (r2 > d[o + REACH2]) return false;
    const r = Math.sqrt(r2);
    let h = r - d[o + R];
    let nx = r > 1e-6 ? dx / r : 0, ny = r > 1e-6 ? dy / r : 1;
    const cr = d[o + CR];
    if (d[o + KIND] === KIND_BOXES) {
      this.evaluateBoxes(o);
      nx = ev[0];
      ny = ev[1];
      h = ev[2];
    } else if (cr > 0) {
      const ax = d[o + AX], ay = d[o + AY];
      const ex = d[o + BX] - ax, ey = d[o + BY] - ay;
      let t = ((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = x - ax - ex * t, qy = y - ay - ey * t;
      const ql = Math.sqrt(qx * qx + qy * qy);
      const h2 = ql - cr;
      // polynomial smooth minimum of the two distances, normals blended with the same weight
      const k = d[o + SMOOTH];
      let m = 0.5 + 0.5 * (h2 - h) / k;
      m = m < 0 ? 0 : m > 1 ? 1 : m;
      const n2x = ql > 1e-6 ? qx / ql : nx, n2y = ql > 1e-6 ? qy / ql : ny;
      h = h2 * (1 - m) + h * m - k * m * (1 - m);
      nx = n2x * (1 - m) + nx * m;
      ny = n2y * (1 - m) + ny * m;
      const nl = Math.sqrt(nx * nx + ny * ny);
      if (nl > 1e-6) {
        nx /= nl;
        ny /= nl;
      }
    }
    const outer = d[o + OUTER];
    if (h >= outer) return false;
    const inner = d[o + INNER];
    let f = 1;
    if (h > inner) {
      const s = (h - inner) / (outer - inner);
      f = 1 - s * s * (3 - 2 * s);
    }
    if (r < 1) f *= r;
    ev[0] = nx;
    ev[1] = ny;
    ev[2] = h;
    ev[3] = f;
    return true;
  }

  /** evaluates the field at (at[0], at[1]) into gx, gy (and dominant). Allocation free. */
  sample(): void {
    const d = this.data, ev = this.ev;
    let gx = 0, gy = 0, wsum = 0, best = 0, fmax = 0;
    this.dominant = -1;
    const home = this.home;
    for (let s = 0, o = 0; s < this.count; s++, o += STRIDE) {
      if (!this.evaluate(o)) continue;
      const nx = ev[0], ny = ev[1], h = ev[2], f = ev[3];
      // the home planet (Mizuha's) counts as if she were HOME_BIAS metres closer to it: hysteresis,
      // so an ordinary jump does not hand her over to a planet that hangs close overhead
      const w = f * Math.exp(-((h > -3 ? h : -3) - (s === home ? HOME_BIAS : 0)) / TAU);
      const g = d[o + G0] * f, sw = d[o + SWIRL] * f;
      gx += w * (-nx * g - ny * sw);
      gy += w * (-ny * g + nx * sw);
      wsum += w;
      if (f > fmax) fmax = f;
      if (w > best) {
        best = w;
        this.dominant = s;
      }
    }
    if (wsum > 0) {
      gx /= wsum;
      gy /= wsum;
    }
    const x = this.at[0], y = this.at[1];
    const r2 = x * x + y * y;
    if (r2 > GALACTIC_INNER * GALACTIC_INNER) {
      const r = Math.sqrt(r2);
      let t = (r - GALACTIC_INNER) / (GALACTIC_OUTER - GALACTIC_INNER);
      t = t > 1 ? 1 : t;
      // (only between the planets: under a planet's field it fades out, for the far planets in the west)
      const g = GALACTIC_G * t * t * (3 - 2 * t) * (1 - fmax) / r;
      gx -= x * g;
      gy -= y * g;
    }
    const zones = this.zones, zb = zones.box;
    if (zones.count > 0 && x > zb[0] && x < zb[2] && y > zb[1] && y < zb[3]) {
      const io = zones.io;
      io[0] = x;
      io[1] = y;
      io[2] = gx;
      io[3] = gy;
      if (zones.apply()) {
        gx = io[2];
        gy = io[3];
      }
    }
    this.gx = gx;
    this.gy = gy;
  }

  addWind(x: number, y: number, range: number, halfAngle: number, speed: number, swirl: number, px: number, py: number): number {
    const o = this.windCount * WIND_STRIDE;
    const w = this.winds;
    w[o + W_X] = x;
    w[o + W_Y] = y;
    w[o + W_DX] = 1;
    w[o + W_DY] = 0;
    w[o + W_COS] = Math.cos(halfAngle);
    w[o + W_RANGE] = range;
    w[o + W_SPEED] = speed;
    w[o + W_SWIRL] = swirl;
    w[o + W_ON] = 0;
    w[o + W_PX] = px;
    w[o + W_PY] = py;
    return this.windCount++;
  }

  /**
   * Wind velocity at (at[0], at[1]) into wind[0..1] (zero outside every active cone). The same field
   * acts on particles (in the pass), on light bodies (b2Shape_ApplyWindFrom) and on Mizuha.
   */
  windAt(): void {
    // (the position is read here, not passed: double arguments of a call V8 does not inline get boxed)
    const x = this.at[0], y = this.at[1];
    let wx = 0, wy = 0;
    const W = this.winds;
    for (let k = 0, o = 0; k < this.windCount; k++, o += WIND_STRIDE) {
      const on = W[o + W_ON];
      if (on <= 0) continue;
      const dx = x - W[o + W_X], dy = y - W[o + W_Y];
      const d2 = dx * dx + dy * dy;
      const range = W[o + W_RANGE];
      if (d2 > range * range || d2 < 1e-4) continue;
      const d = Math.sqrt(d2);
      const speed = W[o + W_SPEED];
      if (speed >= 0) {
        // a cone in front of the mouth: falls off with distance and angle
        const c = (dx * W[o + W_DX] + dy * W[o + W_DY]) / d;
        const cosHalf = W[o + W_COS];
        if (c < cosHalf) continue;
        let a = (c - cosHalf) / (1 - cosHalf);
        a = a > 0.5 ? 1 : a * 2;
        const f = on * a * (1 - d / range) * speed;
        // along the planet's curvature: the tangent at the point, oriented like the blow direction
        const qx = x - W[o + W_PX], qy = y - W[o + W_PY];
        const ql = Math.sqrt(qx * qx + qy * qy) || 1;
        let tx = -qy / ql, ty = qx / ql;
        if (tx * W[o + W_DX] + ty * W[o + W_DY] < 0) {
          tx = -tx;
          ty = -ty;
        }
        wx += (0.45 * dx / d + 0.75 * tx) * f;
        wy += (0.45 * dy / d + 0.75 * ty) * f;
      } else {
        // a sink (inhaling) with a swirl around the mouth, fading to calm right at the mouth so what it
        // catches circles there instead of piling up
        const near = d < 1.2 ? d / 1.2 : 1;
        const f = on * (1 - d / range) * near;
        wx += (speed * dx / d - W[o + W_SWIRL] * dy / d) * f;
        wy += (speed * dy / d + W[o + W_SWIRL] * dx / d) * f;
      }
    }
    this.wind[0] = wx;
    this.wind[1] = wy;
  }

  /** reset the per-step accumulators (before the systems' passes) */
  beginPass(): void {
    this.sourceCounts.fill(0);
    this.jellySums.fill(0);
    this.pcAcc = 0;
    this.pvxAcc = 0;
    this.pvyAcc = 0;
    this.lavaAcc = 0;
    this.mudAcc = 0;
    this.foamAcc = 0;
    this.gumAcc = 0;
    this.particlePassMs = 0;
  }

  /** after all systems' passes: the swimming probe's results */
  endPass(): void {
    const pc = this.pcAcc;
    this.probeCount = pc;
    this.probeVx = pc > 0 ? this.pvxAcc / pc : 0;
    this.probeVy = pc > 0 ? this.pvyAcc / pc : 0;
    this.probeLava = this.lavaAcc;
    this.probeMud = this.mudAcc;
    this.probeFoam = this.foamAcc;
    this.probeGum = this.gumAcc;
  }

  /**
   * Direction towards the nearest planet surface from (at[0], at[1]), ignoring field ranges (used by
   * the ground pound to get back from orbit): near = (dx, dy, height).
   */
  nearest(): void {
    const d = this.data;
    const x = this.at[0], y = this.at[1];
    let best = Infinity;
    this.near[0] = 0;
    this.near[1] = -1;
    for (let s = 0, o = 0; s < this.count; s++, o += STRIDE) {
      const dx = x - d[o + CX], dy = y - d[o + CY];
      const r = Math.sqrt(dx * dx + dy * dy);
      const h = r - d[o + R];
      if (h < best && r > 1e-6) {
        best = h;
        this.near[0] = -dx / r;
        this.near[1] = -dy / r;
        this.near[2] = h;
      }
    }
  }

  /**
   * One pass over all particles: v += g(p) dt (plus ocean, surf, drag and the mouse attractor).
   * The buffers are read in place in wasm memory: `f32` and `u8` are views over the whole heap,
   * `positions` and `velocities` (mutable) float32 indices and `colors` the byte index of the buffers,
   * fresh from this step (b2ParticleSystem_GetBufferOffsets).
   */
  applyToParticles(f32: Float32Array, positions: number, velocities: number, u8: Uint8Array, colors: number, count: number,
    mouse: Attractor, weights = 0): void {
    const dt = clock[1];
    const t0 = performance.now();
    const d = this.data, ev = this.ev, at = this.at;
    const n = this.count;
    const counts = this.sourceCounts;
    const jelly = this.jellySums;
    const time = this.time;
    // the active wind sources (their maths is written inline in the loop below: a call per particle
    // with double arguments would box them)
    let nWind = 0;
    const active = this.activeWinds, W = this.winds;
    for (let k = 0; k < this.windCount; k++) if (W[k * WIND_STRIDE + W_ON] > 0) active[nWind++] = k * WIND_STRIDE;
    let lc = 0;
    const mMode = mouse.mode, mx = mouse.x, my = mouse.y, mR = mouse.radius, mR2 = mR * mR, mS = mouse.strength;
    const px0 = this.probe[0], py0 = this.probe[1], pr2 = this.probe[2];
    let pc = 0, pvx = 0, pvy = 0, mc = 0, fc = 0, gc = 0;
    const zones = this.zones, zio = zones.io, nZones = zones.count;
    const zb0 = zones.box[0], zb1 = zones.box[1], zb2 = zones.box[2], zb3 = zones.box[3];
    const bath = this.bath;
    const bathOn = bath[6] > 0, bcx = bath[0], bcy = bath[1], bLevel2 = bath[2] * bath[2], bCos = bath[3],
      bdx = bath[4], bdy = bath[5];

    for (let i = 0; i < count; i++) {
      const i2 = i + i;
      const p2 = positions + i2, v2 = velocities + i2;
      const x = f32[p2], y = f32[p2 + 1];
      at[0] = x;
      at[1] = y;
      let vx = f32[v2], vy = f32[v2 + 1];
      const mat = u8[colors + (i << 2) + 3];
      const waterLike = isWaterLike(mat);
      const isJelly = mat >= MAT_JELLY0 && mat < MAT_JELLY0 + MAT_JELLY_COUNT;
      let gx = 0, gy = 0, drag = 0, wsum = 0;
      // the dominance weights only matter where two fields overlap: the first contribution is kept
      // unweighted (h1, f1) and only weighted (one exp) when a second source shows up
      let contributions = 0, h1 = 0, f1 = 0, fmax = 0;

      for (let s = 0, o = 0; s < n; s++, o += STRIDE) {
        // cheap bounding-circle rejection inline, before the (non-trivial) distance field
        const bx = x - d[o + CX], by = y - d[o + CY];
        if (bx * bx + by * by > d[o + REACH2]) continue;
        if (!this.evaluate(o)) continue;
        counts[s]++;
        const nx = ev[0], ny = ev[1], h = ev[2], f = ev[3];
        if (f > fmax) fmax = f;
        let g = d[o + G0] * f;
        let tx = 0, ty = 0;
        const ocean = d[o + OCEAN];
        if (ocean > 0) {
          const dist = h + d[o + R];
          if (waterLike) {
            if (dist < ocean + 0.5) {
              // neutrally buoyant at the analytic ocean surface: a soft spring towards it
              let k = (dist - ocean) * 2.0;
              k = k > 1 ? 1 : k < -1 ? -1 : k;
              g = d[o + G0] * k;
              drag += 1.2;
              const surf = d[o + SURF_AMP];
              if (surf !== 0) {
                // waves: a periodic push towards the beach inside a sector of the ocean
                let a = Math.atan2(ny, nx) - d[o + SURF_ANGLE];
                a = a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a;
                const half = d[o + SURF_HALF];
                if (a > -half && a < half) {
                  const w = 1 - (a / half) * (a / half);
                  const ph = Math.sin(6.283185307 * time / d[o + SURF_PERIOD]);
                  const push = surf * w * (ph > 0 ? ph * ph : -0.15 * ph * ph);
                  tx -= ny * push;
                  ty += nx * push;
                }
              }
            }
          } else if (isJelly) {
            // jellies float about 65% submerged: submerged particles get an upward acceleration
            // (the same travelling waves as the ocean shader make them bob)
            const theta = Math.atan2(ny, nx);
            WAVE[0] = theta * ocean;
            WAVE[1] = time;
            oceanWaves();
            const surface = ocean + WAVE[2];
            const depth = surface - dist;
            if (depth > 0) {
              const sub = depth > 0.25 ? 1 : depth * 4;
              g -= d[o + G0] * 1.55 * sub;
              drag += 0.9 * sub;
              // a weak drift back towards the beach so they are not lost at sea
              let a = theta - d[o + SURF_ANGLE] + d[o + SURF_HALF];
              a = a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a;
              const drift = a > 0.15 ? -0.35 : a < -0.15 ? 0.35 : 0;
              tx -= ny * drift;
              ty += nx * drift;
            }
          } else if (mat === MAT_SAND && dist < ocean) {
            g *= 0.5;
            drag += 2.0;
          }
        }
        const sw = d[o + SWIRL] * f;
        const cx = -nx * g - ny * sw + tx, cy = -ny * g + nx * sw + ty;
        drag += d[o + DRAG] * f;
        if (contributions === 0) {
          gx = cx;
          gy = cy;
          h1 = h;
          f1 = f;
          contributions = 1;
          continue;
        }
        if (contributions === 1) {
          const w1 = f1 * Math.exp(-(h1 > -3 ? h1 : -3) / TAU);
          gx *= w1;
          gy *= w1;
          wsum = w1;
          contributions = 2;
        }
        const w = f * Math.exp(-(h > -3 ? h : -3) / TAU);
        gx += w * cx;
        gy += w * cy;
        wsum += w;
      }
      if (contributions > 1 && wsum > 0) {
        gx /= wsum;
        gy /= wsum;
      }

      const r2 = x * x + y * y;
      if (r2 > GALACTIC_INNER * GALACTIC_INNER) {
        const r = Math.sqrt(r2);
        let t = (r - GALACTIC_INNER) / (GALACTIC_OUTER - GALACTIC_INNER);
        t = t > 1 ? 1 : t;
        const g = GALACTIC_G * t * t * (3 - 2 * t) * (1 - fmax) / r;
        gx -= x * g;
        gy -= y * g;
      }
      if (nZones > 0 && x > zb0 && x < zb2 && y > zb1 && y < zb3) {
        zio[0] = x;
        zio[1] = y;
        zio[2] = gx;
        zio[3] = gy;
        if (zones.apply()) {
          gx = zio[2];
          gy = zio[3];
        }
      }

      if (mat === MAT_FOAM) {
        // foam is light (a fraction of the gravity) and slowed by the air; under the bath's still-water
        // line it rises instead, so it floats on the bath water as a layer
        let k = 0.3;
        if (bathOn) {
          const bx = x - bcx, by = y - bcy;
          const br2 = bx * bx + by * by;
          if (br2 < bLevel2 && (bx * bdx + by * bdy) > bCos * Math.sqrt(br2)) {
            k = -0.7;
            drag += 1.5;
          }
        }
        gx *= k;
        gy *= k;
        drag += 1.1;
      } else if (mat === MAT_MUD) {
        // mud: heavy and sluggish
        gx *= 1.15;
        gy *= 1.15;
        drag += 0.9;
      } else if (mat === MAT_GUM) {
        // gum: heavy for its bonds, so what hangs sags and drips in strings
        gx *= 1.7;
        gy *= 1.7;
      } else {
        // the materials showcase: effective density (a gravity scale: oil floats on water, mercury and
        // gold sink, gases rise), air drag, and static friction for settled grains (a pile, weight above
        // REST_WEIGHT, moving slower than its rest speed is held: gravel keeps its slope until shoved)
        const k = MAT_GRAVITY[mat];
        gx *= k;
        gy *= k;
        drag += MAT_DRAG[mat];
        const rest = MAT_REST[mat];
        if (rest > 0 && weights > 0 && vx * vx + vy * vy < rest * rest && f32[weights + i] > REST_WEIGHT) drag += REST_DRAG;
      }

      let wsx = 0, wsy = 0, windHit = false;
      for (let k = 0; k < nWind; k++) {
        // (same field as windAt())
        const o = active[k];
        const dx = x - W[o + W_X], dy = y - W[o + W_Y];
        const d2 = dx * dx + dy * dy;
        const range = W[o + W_RANGE];
        if (d2 > range * range || d2 < 1e-4) continue;
        const dd = Math.sqrt(d2);
        const speed = W[o + W_SPEED], on = W[o + W_ON];
        let wx = 0, wy = 0;
        if (speed >= 0) {
          const c = (dx * W[o + W_DX] + dy * W[o + W_DY]) / dd;
          const cosHalf = W[o + W_COS];
          if (c < cosHalf) continue;
          let a = (c - cosHalf) / (1 - cosHalf);
          a = a > 0.5 ? 1 : a * 2;
          const f = on * a * (1 - dd / range) * speed;
          const qx = x - W[o + W_PX], qy = y - W[o + W_PY];
          const ql = Math.sqrt(qx * qx + qy * qy) || 1;
          let tx = -qy / ql, ty = qx / ql;
          if (tx * W[o + W_DX] + ty * W[o + W_DY] < 0) {
            tx = -tx;
            ty = -ty;
          }
          wx = (0.45 * dx / dd + 0.75 * tx) * f;
          wy = (0.45 * dy / dd + 0.75 * ty) * f;
        } else {
          const near = dd < 1.2 ? dd / 1.2 : 1;
          const f = on * (1 - dd / range) * near;
          wx = (speed * dx / dd - W[o + W_SWIRL] * dy / dd) * f;
          wy = (speed * dy / dd + W[o + W_SWIRL] * dx / dd) * f;
        }
        wsx += wx;
        wsy += wy;
        windHit = true;
      }
      if (windHit) {
        const grip = mat === MAT_GOO || mat === MAT_LAVA || mat === MAT_MUD || mat === MAT_GUM ? 0.15 : WIND_GRIP;
        gx += (wsx - vx) * grip;
        gy += (wsy - vy) * grip;
      }

      if (mMode !== 0 && mat === MAT_GUM) {
        // gum: the wand grabs only what is close to it (the rest stays stuck and bonded), so pulling
        // away stretches strings until they snap
        const dx = mx - x, dy = my - y;
        const dist2 = dx * dx + dy * dy;
        if (dist2 < GUM_GRAB * GUM_GRAB && dist2 > 1e-6) {
          // a stiff, damped spring to the wand tip (it holds a handful against the bonds that pull it
          // back, so the strands stretch; repel pushes it away instead)
          const dist = Math.sqrt(dist2);
          const w = dist < GUM_GRAB * 0.6 ? 1 : (GUM_GRAB - dist) / (GUM_GRAB * 0.4);
          if (mMode > 0) {
            gx += (dx * 1500 - vx * 45) * w;
            gy += (dy * 1500 - vy * 45) * w;
          } else {
            gx -= dx * (mS * 3 / dist) * w;
            gy -= dy * (mS * 3 / dist) * w;
          }
        }
      } else if (mMode !== 0) {
        const dx = mx - x, dy = my - y;
        const dist2 = dx * dx + dy * dy;
        if (dist2 < mR2 && dist2 > 1e-6) {
          const dist = Math.sqrt(dist2);
          const w = 1 - dist / mR;
          // capped for jellies so the magic stretches them without shredding the shape
          const cap = isJelly ? 0.45 : 1;
          if (mMode > 0) {
            // attract and calm down, so the water gathers into a wobbling orb
            const a = mS * cap * (0.35 + w) / dist;
            gx += dx * a;
            gy += dy * a;
            drag += 4 * w;
          } else {
            const a = -mS * cap * 1.4 * w / dist;
            gx += dx * a;
            gy += dy * a;
          }
        }
      }

      vx += gx * dt;
      vy += gy * dt;
      if (drag > 0) {
        const k = 1 - drag * dt;
        const kk = k > 0 ? k : 0;
        vx *= kk;
        vy *= kk;
      }
      f32[v2] = vx;
      f32[v2 + 1] = vy;

      if (mat >= MAT_GOO) {
        const dx = x - px0, dy = y - py0;
        if (dx * dx + dy * dy < pr2) {
          pc++;
          pvx += vx;
          pvy += vy;
          if (mat === MAT_FOAM) fc++;
        }
      } else if (mat === MAT_LAVA) {
        const dx = x - px0, dy = y - py0;
        if (dx * dx + dy * dy < pr2) lc++;
      } else if (mat === MAT_MUD) {
        const dx = x - px0, dy = y - py0;
        if (dx * dx + dy * dy < pr2) mc++;
      } else if (mat === MAT_GUM) {
        const dx = x - px0, dy = y - py0;
        if (dx * dx + dy * dy < pr2) gc++;
      }
      if (isJelly) {
        const j = (mat - MAT_JELLY0) * JELLY_STRIDE;
        jelly[j] += x;
        jelly[j + 1] += y;
        jelly[j + 2] += 1;
        jelly[j + 3] += vx;
        jelly[j + 4] += vy;
        jelly[j + 5] += x * x;
        jelly[j + 6] += y * y;
        jelly[j + 7] += x * y;
      }
    }
    this.pcAcc += pc;
    this.pvxAcc += pvx;
    this.pvyAcc += pvy;
    this.lavaAcc += lc;
    this.mudAcc += mc;
    this.foamAcc += fc;
    this.gumAcc += gc;
    this.particlePassMs += performance.now() - t0;
  }

  /**
   * a short radial impulse on particles around a point (the ground pound splash); buffers as in
   * applyToParticles
   */
  splash(f32: Float32Array, positions: number, velocities: number, count: number, x: number, y: number, radius: number, speed: number): void {
    const r2 = radius * radius;
    for (let i = 0; i < count; i++) {
      const dx = f32[positions + 2 * i] - x, dy = f32[positions + 2 * i + 1] - y;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2 || d2 < 1e-6) continue;
      const d = Math.sqrt(d2);
      const k = speed * (1 - d / radius) / d;
      f32[velocities + 2 * i] += dx * k;
      f32[velocities + 2 * i + 1] += dy * k;
    }
  }
}

/** per jelly: sum x, sum y, count, sum vx, sum vy, sum xx, sum yy, sum xy */
export const JELLY_STRIDE = 8;
const MAX_JELLY_SUMS = MAT_JELLY_COUNT * JELLY_STRIDE;

/**
 * The analytic ocean's surface displacement; keep in sync with waves() in OCEAN_FS.
 * Arguments and result go through WAVE (s, t -> h): a function V8 does not inline would box doubles
 * passed to it and returned from it.
 */
export const WAVE = new Float64Array(3);
export function oceanWaves(): void {
  const s = WAVE[0], t = WAVE[1];
  let h = 0.16 * (1 - Math.abs(Math.sin(0.55 * s - 1.1 * t))) - 0.08;
  h += 0.07 * Math.sin(1.3 * s + 1.7 * t + 1.0);
  h += 0.035 * Math.sin(2.9 * s - 2.3 * t + 2.0);
  h += 0.015 * Math.sin(6.1 * s + 3.1 * t);
  WAVE[2] = h;
}

/** static friction of settled grains (MAT_REST): drag (1/s) and the particle weight that counts as a pile */
const REST_DRAG = 40;
const REST_WEIGHT = 0.4;
/** the wand's reach on gum (m): it grabs a handful, not the whole puddle */
const GUM_GRAB = 0.5;
// (beyond the eastern geography at x 65..120: the bridge planets and the soft-play planet)
const GALACTIC_INNER = 135;
const GALACTIC_OUTER = 155;
const GALACTIC_G = 3;
