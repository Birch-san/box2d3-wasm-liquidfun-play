// Geometry helpers used at load time (allocation is fine here).

export type Pt = [number, number];

export function polygonArea(points: Pt[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** ear clipping triangulation of a simple polygon; returns index triples */
export function triangulate(points: Pt[]): number[] {
  const n = points.length;
  const idx: number[] = [];
  for (let i = 0; i < n; i++) idx.push(i);
  if (polygonArea(points) < 0) idx.reverse();
  const out: number[] = [];
  const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p: Pt, a: Pt, b: Pt, c: Pt) =>
    cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const i0 = idx[(i + idx.length - 1) % idx.length], i1 = idx[i], i2 = idx[(i + 1) % idx.length];
      const a = points[i0], b = points[i1], c = points[i2];
      if (cross(a, b, c) <= 1e-12) continue;
      let ok = true;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        if (inside(points[j], a, b, c)) { ok = false; break; }
      }
      if (!ok) continue;
      out.push(i0, i1, i2);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      // degenerate input: fan the rest
      for (let i = 1; i + 1 < idx.length; i++) out.push(idx[0], idx[i], idx[i + 1]);
      return out;
    }
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  return out;
}

/** rotate a local point by angle and translate */
export function place(x: number, y: number, angle: number, ox: number, oy: number): Pt {
  const c = Math.cos(angle), s = Math.sin(angle);
  return [ox + c * x - s * y, oy + s * x + c * y];
}

/** frame on a circle: origin at radius r and angle theta, x along the tangent (ccw), y outward */
export function surfaceFrame(cx: number, cy: number, r: number, theta: number) {
  const ux = Math.cos(theta), uy = Math.sin(theta);
  return {
    // local (x along tangent, y up) -> world
    toWorld(x: number, y: number): Pt {
      return [cx + ux * (r + y) - uy * x, cy + uy * (r + y) + ux * x];
    },
    angle: theta - Math.PI / 2,
  };
}

/** points of a star shaped outline from a radius function, counter-clockwise */
export function radialOutline(cx: number, cy: number, radius: (theta: number) => number, segments: number,
  start = 0): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < segments; i++) {
    const t = start + (i / segments) * Math.PI * 2;
    const r = radius(t);
    pts.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]);
  }
  return pts;
}

/** remove points closer than minDist to their predecessor (Box2D chains reject tiny segments) */
export function weld(points: Pt[], minDist: number): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) >= minDist) out.push(p);
  }
  while (out.length > 3) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= minDist) break;
    out.pop();
  }
  return out;
}

/** smooth bump: 1 at the centre, 0 at +-half, cosine shaped */
export function bump(theta: number, centre: number, half: number): number {
  let d = theta - centre;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  if (Math.abs(d) >= half) return 0;
  return 0.5 + 0.5 * Math.cos((d / half) * Math.PI);
}
