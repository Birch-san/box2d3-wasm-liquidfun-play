// Gravity zones: local fields that override the planets' blended field inside a region, with a soft
// edge. They are what makes the eastern geography's gravity directional and variable (see README,
// "Gravity zones"):
// - STRIP: a band along a chord (the rope bridge). Inside it gravity is uniform, perpendicular to the
//   chord ("down" relative to the bridge, like the tomato's stalk field but one-sided), fading into
//   the planets' fields over the last metres at both ends and at the band's edges.
// - LINEAR: the inside of a uniform planet (the bore planet). Gravity points to the centre and grows
//   linearly with the radius, g = -g0 (p - c) / R: a gravity train through the shaft, weightless at
//   the core (where the water collects as a ball).
// - BEND: the inside of the L-shaped planet's flooded tube. Gravity is the gradient of a potential
//   phi = smax(d1, d2) over two axes from the corner (the well's and the corridor's), so down the well
//   gravity points along the well and in the corridor it points back along the corridor: both arms
//   rise from the corner. The field is conservative (a gradient), so the water stands still at one
//   level in both arms: a closed U-tube bent through 90 degrees.
// - COLUMN: a sector above a planet where its gravity does not fade (the soft-play tower), and above
//   a given height also leans towards the sector's axis (a lens), so a jump off the tower top comes
//   down into the pit instead of drifting off the planet.
//
// Zones never overlap each other (each is used once); where one applies, the result is
// lerp(g, gZone, w). Everything is in one Float64Array; apply() reads its input from and writes its
// output to the `io` register (no double arguments: V8 boxes them when it does not inline a call).

export const enum ZoneKind {
  Strip = 1,
  Linear = 2,
  Bend = 3,
  Column = 4,
}

// common slots: kind, bounding circle (x, y, r^2), strength
const KIND = 0, BX = 1, BY = 2, BR2 = 3, G0 = 4;
// strip: origin, unit axis, length, below, above, end fade, edge fade
const SX = 5, SY = 6, SUX = 7, SUY = 8, SLEN = 9, SBELOW = 10, SABOVE = 11, SEND = 12, SEDGE = 13;
// linear: centre, radius
const LX = 5, LY = 6, LR = 7;
// bend: corner, axis 1 (unit), axis 2 (unit), smoothing, arm half widths and lengths
const KX = 5, KY = 6, A1X = 7, A1Y = 8, A2X = 9, A2Y = 10, KS = 11, W1 = 12, L1 = 13, W2 = 14, L2 = 15, BFADE = 16;
// column: planet centre, sector centre angle (unit vector), cos of the half angle, angular fade (cos at
// the outer edge), radial range and fade, lens start radius, lens strength (1/s^2)
const CX = 5, CY = 6, CUX = 7, CUY = 8, CCOS = 9, CCOS0 = 10, CR0 = 11, CR1 = 12, CFADE = 13, CLENS0 = 14, CLENS = 15;
const STRIDE = 20;
const MAX_ZONES = 8;

export class GravityZones {
  readonly data = new Float64Array(MAX_ZONES * STRIDE);
  count = 0;
  /** apply(): in x, y, gx, gy; out gx, gy (and [4]: the weight of the zone that applied, 0 if none) */
  readonly io = new Float64Array(5);
  /** the bounding box of every zone (min x, min y, max x, max y): the particle pass tests it inline */
  readonly box = new Float64Array([Infinity, Infinity, -Infinity, -Infinity]);

  private begin(kind: ZoneKind, bx: number, by: number, br: number, g0: number): number {
    if (this.count >= MAX_ZONES) throw new Error('too many gravity zones');
    const b = this.box;
    b[0] = Math.min(b[0], bx - br);
    b[1] = Math.min(b[1], by - br);
    b[2] = Math.max(b[2], bx + br);
    b[3] = Math.max(b[3], by + br);
    const o = this.count * STRIDE;
    const d = this.data;
    d[o + KIND] = kind;
    d[o + BX] = bx;
    d[o + BY] = by;
    d[o + BR2] = br * br;
    d[o + G0] = g0;
    this.count++;
    return o;
  }

  /**
   * a band from (ax, ay) to (bx, by): gravity g0 towards the side opposite to `up` (the chord's left
   * normal when up = 1), `below` / `above` metres either side of the chord, fading over `endFade` at
   * the ends and `edgeFade` at the edges
   */
  addStrip(ax: number, ay: number, bx: number, by: number, below: number, above: number, endFade: number, edgeFade: number, g0: number): number {
    const len = Math.hypot(bx - ax, by - ay);
    const o = this.begin(ZoneKind.Strip, (ax + bx) / 2, (ay + by) / 2, len / 2 + Math.max(below, above) + 1, g0);
    const d = this.data;
    d[o + SX] = ax;
    d[o + SY] = ay;
    d[o + SUX] = (bx - ax) / len;
    d[o + SUY] = (by - ay) / len;
    d[o + SLEN] = len;
    d[o + SBELOW] = below;
    d[o + SABOVE] = above;
    d[o + SEND] = endFade;
    d[o + SEDGE] = edgeFade;
    return o / STRIDE;
  }

  /** inside a uniform ball of radius r at (cx, cy): g = -g0 (p - c) / r */
  addLinear(cx: number, cy: number, r: number, g0: number): number {
    const o = this.begin(ZoneKind.Linear, cx, cy, r, g0);
    const d = this.data;
    d[o + LX] = cx;
    d[o + LY] = cy;
    d[o + LR] = r;
    return o / STRIDE;
  }

  /**
   * two arms from the corner (kx, ky) along unit axes a1 and a2 (half widths w, lengths l, starting
   * `w` behind the corner); gravity -g0 grad smax(d1, d2; k), d = distance along each axis
   */
  addBend(kx: number, ky: number, a1x: number, a1y: number, a2x: number, a2y: number, k: number,
    w1: number, l1: number, w2: number, l2: number, fade: number, g0: number): number {
    const reach = Math.max(l1, l2) + Math.max(w1, w2) + fade + 1;
    const o = this.begin(ZoneKind.Bend, kx, ky, reach, g0);
    const d = this.data;
    d[o + KX] = kx;
    d[o + KY] = ky;
    d[o + A1X] = a1x;
    d[o + A1Y] = a1y;
    d[o + A2X] = a2x;
    d[o + A2Y] = a2y;
    d[o + KS] = k;
    d[o + W1] = w1;
    d[o + L1] = l1;
    d[o + W2] = w2;
    d[o + L2] = l2;
    d[o + BFADE] = fade;
    return o / STRIDE;
  }

  /**
   * a sector of the planet at (cx, cy) around the direction `angle` (half angle `half`, fading over
   * `fadeAngle` beyond it), from radius r0 to r1 (fading over `fade` at both ends): radial gravity g0
   * that does not fade with height, plus above radius `lensFrom` a pull towards the sector's axis of
   * `lens` (m/s^2 per metre off the axis)
   */
  addColumn(cx: number, cy: number, angle: number, half: number, fadeAngle: number, r0: number, r1: number, fade: number,
    lensFrom: number, lens: number, g0: number): number {
    const o = this.begin(ZoneKind.Column, cx, cy, r1 + fade, g0);
    const d = this.data;
    d[o + CX] = cx;
    d[o + CY] = cy;
    d[o + CUX] = Math.cos(angle);
    d[o + CUY] = Math.sin(angle);
    d[o + CCOS] = Math.cos(half);
    d[o + CCOS0] = Math.cos(half + fadeAngle);
    d[o + CR0] = r0;
    d[o + CR1] = r1;
    d[o + CFADE] = fade;
    d[o + CLENS0] = lensFrom;
    d[o + CLENS] = lens;
    return o / STRIDE;
  }

  /** the zone gravity at io[0..1] blended over io[2..3]; true if any zone applied */
  apply(): boolean {
    const d = this.data, io = this.io;
    const x = io[0], y = io[1];
    for (let z = 0, o = 0; z < this.count; z++, o += STRIDE) {
      const ex = x - d[o + BX], ey = y - d[o + BY];
      if (ex * ex + ey * ey > d[o + BR2]) continue;
      const kind = d[o + KIND];
      const g0 = d[o + G0];
      let w = 0, zx = 0, zy = 0;
      if (kind === ZoneKind.Strip) {
        const rx = x - d[o + SX], ry = y - d[o + SY];
        const ux = d[o + SUX], uy = d[o + SUY];
        const s = rx * ux + ry * uy;
        const n = -rx * uy + ry * ux; // along the left normal (-uy, ux): "up"
        const len = d[o + SLEN], below = d[o + SBELOW], above = d[o + SABOVE];
        if (s <= 0 || s >= len || n <= -below || n >= above) continue;
        const ef = d[o + SEND], gf = d[o + SEDGE];
        let a = s < ef ? s / ef : s > len - ef ? (len - s) / ef : 1;
        let b = n < -below + gf ? (n + below) / gf : n > above - gf ? (above - n) / gf : 1;
        a = a * a * (3 - 2 * a);
        b = b * b * (3 - 2 * b);
        w = a * b;
        zx = uy * g0;
        zy = -ux * g0;
      } else if (kind === ZoneKind.Linear) {
        const rx = x - d[o + LX], ry = y - d[o + LY];
        const R = d[o + LR];
        if (rx * rx + ry * ry >= R * R) continue;
        w = 1;
        zx = -g0 * rx / R;
        zy = -g0 * ry / R;
      } else if (kind === ZoneKind.Bend) {
        const rx = x - d[o + KX], ry = y - d[o + KY];
        const a1x = d[o + A1X], a1y = d[o + A1Y], a2x = d[o + A2X], a2y = d[o + A2Y];
        const d1 = rx * a1x + ry * a1y, d2 = rx * a2x + ry * a2y;
        // across each arm: distance from its axis
        const c1 = -rx * a1y + ry * a1x, c2 = -rx * a2y + ry * a2x;
        const w1 = d[o + W1], w2 = d[o + W2], fade = d[o + BFADE];
        // inside-ness of each arm (1 inside, fading to 0 over `fade` outside it)
        const o1 = Math.max(Math.abs(c1) - w1, -w1 - d1, d1 - d[o + L1]);
        const o2 = Math.max(Math.abs(c2) - w2, -w2 - d2, d2 - d[o + L2]);
        const out = o1 < o2 ? o1 : o2;
        if (out >= fade) continue;
        let a = out <= 0 ? 1 : 1 - out / fade;
        a = a * a * (3 - 2 * a);
        w = a;
        // polynomial smooth maximum of d1, d2: its gradient h a1 + (1 - h) a2 (not normalised: a
        // gradient, so the water in the bend is at rest)
        const k = d[o + KS];
        let h = 0.5 + 0.5 * (d1 - d2) / k;
        h = h < 0 ? 0 : h > 1 ? 1 : h;
        zx = -g0 * (h * a1x + (1 - h) * a2x);
        zy = -g0 * (h * a1y + (1 - h) * a2y);
      } else {
        const rx = x - d[o + CX], ry = y - d[o + CY];
        const r = Math.sqrt(rx * rx + ry * ry);
        if (r < 1e-6) continue;
        const ux = d[o + CUX], uy = d[o + CUY];
        const cosA = (rx * ux + ry * uy) / r;
        const cosIn = d[o + CCOS], cosOut = d[o + CCOS0];
        if (cosA <= cosOut) continue;
        const r0 = d[o + CR0], r1 = d[o + CR1], fade = d[o + CFADE];
        if (r <= r0 - fade || r >= r1 + fade) continue;
        let a = cosA >= cosIn ? 1 : (cosA - cosOut) / (cosIn - cosOut);
        let b = r < r0 ? (r - r0 + fade) / fade : r > r1 ? (r1 + fade - r) / fade : 1;
        a = a * a * (3 - 2 * a);
        b = b * b * (3 - 2 * b);
        w = a * b;
        zx = -g0 * rx / r;
        zy = -g0 * ry / r;
        const lensFrom = d[o + CLENS0];
        if (r > lensFrom) {
          // off the axis (signed, along the tangent): pulled back towards it, ramping in over 2 m
          const off = -rx * uy + ry * ux;
          const ramp = r > lensFrom + 2 ? 1 : (r - lensFrom) / 2;
          const k = d[o + CLENS] * ramp * off;
          zx += uy * k;
          zy -= ux * k;
        }
      }
      if (w <= 0) continue;
      io[2] += (zx - io[2]) * w;
      io[3] += (zy - io[3]) * w;
      io[4] = w;
      return true;
    }
    io[4] = 0;
    return false;
  }
}
