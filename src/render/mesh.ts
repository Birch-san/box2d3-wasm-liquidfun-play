// CPU-side triangle meshes with per-vertex colours, built at load time. Static terrain is uploaded
// once; body meshes are kept in body-local coordinates and transformed into one dynamic vertex
// buffer per frame (see BodyBatch in renderer.ts).
import { triangulate, type Pt } from '../level/geometry';

export type RGBA = [number, number, number, number];

export function hex(h: number, a = 255): RGBA {
  return [(h >> 16) & 255, (h >> 8) & 255, h & 255, a];
}

export function shade(c: RGBA, k: number): RGBA {
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return [f(c[0]), f(c[1]), f(c[2]), c[3]];
}

export function mix(a: RGBA, b: RGBA, t: number): RGBA {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t), Math.round(a[3] + (b[3] - a[3]) * t),
  ];
}

export class MeshBuilder {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  /** per vertex: 0 plain, 1 terrain (procedural texture), 2 glow */
  readonly kind: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 2;
  }

  vertex(x: number, y: number, c: RGBA, kind = 0): void {
    this.pos.push(x, y);
    this.col.push(c[0], c[1], c[2], c[3]);
    this.kind.push(kind);
  }

  triangle(a: Pt, b: Pt, c: Pt, ca: RGBA, cb: RGBA = ca, cc: RGBA = ca, kind = 0): void {
    this.vertex(a[0], a[1], ca, kind);
    this.vertex(b[0], b[1], cb, kind);
    this.vertex(c[0], c[1], cc, kind);
  }

  polygon(points: Pt[], c: RGBA, kind = 0): void {
    const tris = triangulate(points);
    for (let i = 0; i < tris.length; i += 3) {
      this.triangle(points[tris[i]], points[tris[i + 1]], points[tris[i + 2]], c, c, c, kind);
    }
  }

  /** polygon with a vertical-ish gradient: colour by the dot of the vertex with a direction */
  gradientPolygon(points: Pt[], c0: RGBA, c1: RGBA, dirX: number, dirY: number, kind = 0): void {
    let lo = Infinity, hi = -Infinity;
    for (const p of points) {
      const d = p[0] * dirX + p[1] * dirY;
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    const tris = triangulate(points);
    const col = (p: Pt) => mix(c0, c1, (p[0] * dirX + p[1] * dirY - lo) / Math.max(1e-6, hi - lo));
    for (let i = 0; i < tris.length; i += 3) {
      const a = points[tris[i]], b = points[tris[i + 1]], c = points[tris[i + 2]];
      this.triangle(a, b, c, col(a), col(b), col(c), kind);
    }
  }

  /** triangle fan from a centre to a closed ring (star shaped outlines) */
  fan(cx: number, cy: number, ring: Pt[], centre: RGBA, rim: RGBA, kind = 0): void {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      this.triangle([cx, cy], a, b, centre, rim, rim, kind);
    }
  }

  /** closed band between two rings with the same number of points */
  band(inner: Pt[], outer: Pt[], ci: RGBA, co: RGBA, kind = 0, closed = true): void {
    const n = inner.length;
    const last = closed ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const j = (i + 1) % n;
      this.triangle(inner[i], outer[i], outer[j], ci, co, co, kind);
      this.triangle(inner[i], outer[j], inner[j], ci, co, ci, kind);
    }
  }

  circle(cx: number, cy: number, r: number, c: RGBA, segments = 20, rim?: RGBA, kind = 0): void {
    const ring: Pt[] = [];
    for (let i = 0; i < segments; i++) {
      const t = (i / segments) * Math.PI * 2;
      ring.push([cx + Math.cos(t) * r, cy + Math.sin(t) * r]);
    }
    this.fan(cx, cy, ring, c, rim ?? c, kind);
  }

  /** a thick line segment as a quad */
  line(x0: number, y0: number, x1: number, y1: number, w: number, c: RGBA, kind = 0): void {
    const dx = x1 - x0, dy = y1 - y0;
    const l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * w * 0.5, ny = (dx / l) * w * 0.5;
    const a: Pt = [x0 + nx, y0 + ny], b: Pt = [x1 + nx, y1 + ny], c2: Pt = [x1 - nx, y1 - ny], d: Pt = [x0 - nx, y0 - ny];
    this.triangle(a, b, c2, c, c, c, kind);
    this.triangle(a, c2, d, c, c, c, kind);
  }

  box(cx: number, cy: number, hx: number, hy: number, angle: number, c: RGBA, kind = 0): void {
    const cs = Math.cos(angle), sn = Math.sin(angle);
    const p = (x: number, y: number): Pt => [cx + cs * x - sn * y, cy + sn * x + cs * y];
    const a = p(-hx, -hy), b = p(hx, -hy), c2 = p(hx, hy), d = p(-hx, hy);
    this.triangle(a, b, c2, c, c, c, kind);
    this.triangle(a, c2, d, c, c, c, kind);
  }

  append(other: MeshBuilder): void {
    this.pos.push(...other.pos);
    this.col.push(...other.col);
    this.kind.push(...other.kind);
  }
}
