// Shared load-time helpers for the materials showcase planets (buildLab.ts, buildAtelier.ts,
// buildPeak.ts): the build context, local frames on a planet's surface, basins, fills. Allocation is
// fine here (load time only).
import type { Physics, BodyRec } from '../physics/physics';
import { CAT_TERRAIN } from '../physics/physics';
import type { Particles } from '../physics/particles';
import type { MeshBuilder, RGBA } from '../render/mesh';
import type { Atmosphere, PlanetInfo } from './build';
import { radialOutline, weld, type Pt } from './geometry';
import { wrapAngle } from '../math';

export interface MaterialsContext {
  physics: Physics;
  systems: { lab: Particles; mercury: Particles; atelier: Particles; peak: Particles };
  staticMesh: MeshBuilder;
  frontMesh: MeshBuilder;
  atmospheres: Atmosphere[];
  debugOutlines: Pt[][];
  budget: (n: number) => number;
  qualityScale: number;
}

export const polar = (p: { cx: number; cy: number }, theta: number, r: number): Pt =>
  [p.cx + Math.cos(theta) * r, p.cy + Math.sin(theta) * r];

/** a straight local frame on a planet: origin at radius rb and angle theta, x along the tangent (ccw), y up */
export interface Frame {
  ox: number;
  oy: number;
  ux: number;
  uy: number;
  tx: number;
  ty: number;
  at: (x: number, y: number) => Pt;
}

export function frameAt(p: { cx: number; cy: number }, theta: number, rb: number): Frame {
  const ux = Math.cos(theta), uy = Math.sin(theta), tx = -uy, ty = ux;
  const ox = p.cx + ux * rb, oy = p.cy + uy * rb;
  return { ox, oy, ux, uy, tx, ty, at: (x, y) => [ox + tx * x + ux * y, oy + ty * x + uy * y] };
}

/**
 * a basin profile for a surface function: 1 on its flat bottom, 0 outside, steep smooth walls of `wall`
 * metres (arc length at radius r0) on both sides of a half width `half` (m)
 */
export function basin(theta: number, angle: number, half: number, wall: number, r0: number): number {
  const a = Math.abs(wrapAngle(theta - angle)) * r0;
  if (a >= half) return 0;
  if (a <= half - wall) return 1;
  const k = (half - a) / wall;
  return k * k * (3 - 2 * k);
}

/** the planet's ground: a chain loop round the outline, its gravity source and atmosphere */
export function planetGround(ctx: MaterialsContext, planet: PlanetInfo, surface: (t: number) => number, segments: number,
  gravity: { g: number; inner: number; outer: number }, atmosphere: readonly [number, number, number], tag: number,
  friction = 0.85): Pt[] {
  const { physics } = ctx;
  const ring = radialOutline(planet.cx, planet.cy, surface, segments);
  physics.surfaceTag = tag;
  physics.addChainLoop(physics.ground, weld(ring, 0.04), { friction });
  physics.surfaceTag = 0;
  ctx.debugOutlines.push(ring);
  planet.source = physics.field.add({ x: planet.cx, y: planet.cy, radius: planet.radius, ...gravity });
  ctx.atmospheres.push({ cx: planet.cx, cy: planet.cy, radius: planet.radius, reach: gravity.outer, color: atmosphere, swirl: 0 });
  return ring;
}

/** the ring moved inwards by d (towards the planet centre) */
export function inset(p: { cx: number; cy: number }, pts: Pt[], d: number): Pt[] {
  return pts.map(([x, y]) => {
    const dx = x - p.cx, dy = y - p.cy, l = Math.hypot(dx, dy);
    return [p.cx + (dx / l) * (l - d), p.cy + (dy / l) * (l - d)] as Pt;
  });
}

/** a solid static box in a local frame (x0..x1 along, y0..y1 up), drawn too */
export function solidBox(ctx: MaterialsContext, f: Frame, x0: number, x1: number, y0: number, y1: number, color: RGBA,
  mesh: MeshBuilder = ctx.staticMesh, kind = 1, friction = 0.8, owner?: BodyRec): Pt[] {
  const pts = [f.at(x0, y0), f.at(x1, y0), f.at(x1, y1), f.at(x0, y1)];
  ctx.physics.addPolygon(owner ?? ctx.physics.ground, pts, { category: CAT_TERRAIN, friction });
  mesh.polygon(pts, color, kind);
  return pts;
}

/** grid of points (spacing s) inside a local-frame rectangle, as world coordinates */
export function boxFill(f: Frame, x0: number, x1: number, y0: number, y1: number, s: number, max = Infinity): Float32Array {
  const out: number[] = [];
  for (let y = y0 + s * 0.5; y < y1 && out.length / 2 < max; y += s) {
    for (let x = x0 + s * 0.5; x < x1 && out.length / 2 < max; x += s) {
      const q = f.at(x, y);
      out.push(q[0], q[1]);
    }
  }
  return new Float32Array(out);
}

/** points (spacing s) inside a disc, as world coordinates */
export function discFill(cx: number, cy: number, r: number, s: number): Float32Array {
  const out: number[] = [];
  for (let y = -r + s * 0.5; y < r; y += s) {
    for (let x = -r + s * 0.5; x < r; x += s) {
      if (x * x + y * y <= r * r) out.push(cx + x, cy + y);
    }
  }
  return new Float32Array(out);
}

/** an arc of a circle (local frame centre cx, cy, radius r, from a0 to a1) as points */
export function arc(f: Frame, cx: number, cy: number, r: number, a0: number, a1: number, n: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push(f.at(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
  }
  return out;
}

/**
 * a layer of particles on a stretch of surface (sloped ground too): from angle `from` to `to`, `thick(t)`
 * metres deep above the surface, on a polar grid of spacing s (world coordinates)
 */
export function bandFill(p: PlanetInfo, from: number, to: number, thick: (t: number) => number, s: number, max: number): Float32Array {
  const out: number[] = [];
  const mid = p.surface((from + to) / 2);
  for (let t = from; t <= to && out.length / 2 < max; t += s / mid) {
    const r0 = p.surface(t), h = thick(t);
    for (let y = s * 0.6; y < h && out.length / 2 < max; y += s) {
      const q = polar(p, t, r0 + y);
      out.push(q[0], q[1]);
    }
  }
  return new Float32Array(out);
}
