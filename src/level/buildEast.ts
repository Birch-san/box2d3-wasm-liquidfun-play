// Load-time construction of the eastern geography (see east.ts): the tunnel planet with its shaft and
// core water ball, the L-shaped well planet with its bent, flooded tube and the plain comparison
// column, the rope bridge between them, and the soft-play planet (pit of foam cubes, climbing tower).
// Terrain is static chains and polygons on the ground body, the gravity sources and zones go into the
// field, the water into each region's particle system. Allocation is fine here.
import type { b2JointId } from 'liquidfun3-wasm';
import { EAST } from './east';
import { bump, radialOutline, weld, type Pt } from './geometry';
import { BodyKind, CAT_PROP, CAT_TERRAIN, type BodyRec, type Physics } from '../physics/physics';
import type { Particles } from '../physics/particles';
import { MeshBuilder, hex, mix, shade, type RGBA } from '../render/mesh';
import { MAT_WATER, Surface } from '../physics/materials';
import { rng, wrapAngle } from '../math';
import type { Atmosphere, PlanetInfo } from './build';

/** foam cubes: the witch's ground probe passes through them (she sinks into the pit, not onto it) */
export const CAT_SOFT = 0x0010;

export interface EastContext {
  physics: Physics;
  systems: { bore: Particles; ell: Particles; softplay: Particles };
  staticMesh: MeshBuilder;
  frontMesh: MeshBuilder;
  atmospheres: Atmosphere[];
  debugOutlines: Pt[][];
  budget: (n: number) => number;
  /** revolute joint between two bodies at a world point (build.ts's helper) */
  revolute: (a: BodyRec, b: BodyRec, x: number, y: number) => b2JointId;
}

export interface BoreInfo {
  planet: PlanetInfo;
  /** unit axis of the shaft (towards the first opening) */
  ax: number;
  ay: number;
  half: number;
  chamber: number;
  /** particles the core should hold (the tidy-up refills to this) */
  target: number;
  zone: number;
}

export interface EllInfo {
  planet: PlanetInfo;
  /** the bend's corner (where the two tube axes cross), and the water level (distance up either arm) */
  kx: number;
  ky: number;
  level: number;
  /** tube half width, arm length (corner to opening) */
  half: number;
  arm: number;
  /** the plain column: x range, bottom y, nominal water top y */
  colX0: number;
  colX1: number;
  colBottom: number;
  colTop: number;
  /** where the depth readout is shown (the well's mouth) */
  mouthX: number;
  mouthY: number;
  /** particles in the tube at the start (the tidy-up refills to this) */
  tubeTarget: number;
}

export interface BridgeInfo {
  planks: BodyRec[];
  /** joints: anchor A -> planks -> anchor B (index 0 at the bore planet) */
  joints: b2JointId[];
  bodyA: BodyRec[];
  bodyB: BodyRec[];
  anchors: number[];
  /** rest transforms of the planks (x, y, cos, sin) */
  rest: Float64Array;
  /** the chord's ends, unit normal ("up" of the bridge) */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  nx: number;
  ny: number;
  /** tops of the end posts (the handrails hang from them) */
  postA: Pt;
  postB: Pt;
  plankHalf: number;
}

export interface SoftplayInfo {
  planet: PlanetInfo;
  cubes: BodyRec[];
  pitAngle: number;
  pitHalf: number;
  pitDepth: number;
  /** the top of the tower (where the diving board's tip is), for the checks and the sparkles */
  boardTip: Pt;
  boardTop: Pt;
  columnZone: number;
}

export interface EastInfo {
  bore: BoreInfo;
  ell: EllInfo;
  bridge: BridgeInfo;
  softplay: SoftplayInfo;
}

const polar = (p: { cx: number; cy: number }, theta: number, r: number): Pt => [p.cx + Math.cos(theta) * r, p.cy + Math.sin(theta) * r];

/** ray from (cx, cy) at theta: the farthest crossing of the given closed polygons (0 if none) */
function rayFar(cx: number, cy: number, theta: number, polys: Pt[][]): number {
  const dx = Math.cos(theta), dy = Math.sin(theta);
  let best = 0;
  for (const poly of polys) {
    for (let i = 0; i < poly.length; i++) {
      const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
      const ex = bx - ax, ey = by - ay;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((ax - cx) * ey - (ay - cy) * ex) / den;
      const u = ((ax - cx) * dy - (ay - cy) * dx) / den;
      if (t > 0 && u >= 0 && u <= 1) best = Math.max(best, t);
    }
  }
  return best;
}

function polygonCCW(pts: Pt[]): Pt[] {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a >= 0 ? pts : pts.slice().reverse();
}

export function buildEast(ctx: EastContext): EastInfo {
  const bore = buildBore(ctx);
  const ell = buildEll(ctx);
  const bridge = buildBridge(ctx, bore, ell);
  const softplay = buildSoftplay(ctx);
  return { bore, ell, bridge, softplay };
}

// =============================================================================================== bore
function buildBore(ctx: EastContext): BoreInfo {
  const { physics, staticMesh, frontMesh } = ctx;
  const B = EAST.bore;
  const ground = physics.ground;
  const phi = B.shaftAngle;
  const w = B.shaftHalf, rc = B.chamber;
  const surface = (theta: number) => {
    const t = wrapAngle(theta);
    return B.radius + 0.12 * Math.sin(5 * t + 0.7) + 0.06 * Math.sin(11 * t + 2.1)
      - B.lip.depth * (bump(t, phi, B.lip.half) + bump(t, phi + Math.PI, B.lip.half));
  };
  const planet: PlanetInfo = { name: 'bore', cx: B.x, cy: B.y, radius: B.radius, surface, source: -1 };
  const ca = Math.cos(phi), sa = Math.sin(phi);
  // shaft frame: u along the axis, v across it
  const toWorld = (u: number, v: number): Pt => [B.x + u * ca - v * sa, B.y + u * sa + v * ca];
  /** local polar angle psi (from the axis) where the surface meets the wall v = sign * w */
  const wallAngle = (sign: number, far: boolean): number => {
    // v(psi) = surface(phi + psi) * sin(psi) * sign; find psi in (0, pi/2) (near) or (pi/2, pi) (far)
    let lo = far ? Math.PI / 2 : 0.01, hi = far ? Math.PI - 0.01 : Math.PI / 2;
    const f = (psi: number) => surface(phi + sign * psi) * Math.sin(psi) - w;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      const fm = f(mid);
      // near: f increases with psi; far: f decreases
      if ((fm < 0) !== far) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const pieces: Pt[][] = [];
  for (const sign of [1, -1]) {
    const p0 = wallAngle(sign, false), p1 = wallAngle(sign, true);
    const pts: Pt[] = [];
    // outer arc (from near the first opening round to the second)
    const n = 90;
    for (let i = 0; i <= n; i++) {
      const psi = p0 + ((p1 - p0) * i) / n;
      const r = surface(phi + sign * psi);
      pts.push(toWorld(Math.cos(psi) * r, sign * Math.sin(psi) * r));
    }
    // the far wall down to the chamber, the chamber's arc on this side, the near wall back out
    const uIn = Math.sqrt(rc * rc - w * w);
    const uFar = Math.cos(p1) * surface(phi + sign * p1);
    for (let u = uFar + 0.5; u < -uIn - 0.25; u += 0.5) pts.push(toWorld(u, sign * w));
    pts.push(toWorld(-uIn, sign * w));
    const q0 = Math.PI - Math.asin(w / rc), q1 = Math.asin(w / rc);
    for (let i = 1; i < 24; i++) {
      const q = q0 + ((q1 - q0) * i) / 24;
      pts.push(toWorld(Math.cos(q) * rc, sign * Math.sin(q) * rc));
    }
    pts.push(toWorld(uIn, sign * w));
    const uNear = Math.cos(p0) * surface(phi + sign * p0);
    for (let u = uIn + 0.5; u < uNear - 0.25; u += 0.5) pts.push(toWorld(u, sign * w));
    pieces.push(polygonCCW(weld(pts, 0.05)));
  }
  physics.surfaceTag = Surface.Rock;
  for (const p of pieces) {
    physics.addChainLoop(ground, p, { friction: 0.8 });
    ctx.debugOutlines.push(p);
  }
  physics.surfaceTag = Surface.Unset;
  planet.source = physics.field.add({ x: B.x, y: B.y, radius: B.radius, ...B.gravity });
  // inside the idealised ball: a uniform planet's field, growing linearly from zero at the centre
  const zone = physics.field.zones.addLinear(B.x, B.y, B.radius, B.gravity.g);
  ctx.atmospheres.push({ cx: B.x, cy: B.y, radius: B.radius, reach: B.gravity.outer, color: B.atmosphere, swirl: 0 });

  // ---- look: banded blue-grey rock (strata), a pale rim, the shaft lined with depth rings
  const rock = hex(0x37486e), rim = hex(0x8aa2c8), deep = hex(0x1c2440);
  for (const p of pieces) {
    staticMesh.gradientPolygon(p, deep, rock, 0, 1, 1);
  }
  // strata: concentric bands, drawn as thin arcs clipped to the rock (skip the shaft)
  for (let r = 4; r < B.radius - 0.5; r += 1.3) {
    for (let i = 0; i < 120; i++) {
      const t0 = (i / 120) * Math.PI * 2, t1 = ((i + 1) / 120) * Math.PI * 2;
      const mid = (t0 + t1) / 2;
      const rel = wrapAngle(mid - phi);
      const vAcross = Math.abs(Math.sin(rel)) * r;
      if (vAcross < w + 0.12) continue;
      const a = polar(planet, t0, r), b = polar(planet, t1, r);
      staticMesh.line(a[0], a[1], b[0], b[1], 0.07, shade(rock, 1.18 + 0.05 * Math.sin(r * 3)), 1);
    }
  }
  // a rim band along the surface of each piece's outer arc
  for (const sign of [1, -1]) {
    const p0 = wallAngle(sign, false), p1 = wallAngle(sign, true);
    const outer: Pt[] = [], inner: Pt[] = [];
    for (let i = 0; i <= 60; i++) {
      const psi = p0 + ((p1 - p0) * i) / 60;
      const r = surface(phi + sign * psi);
      outer.push(toWorld(Math.cos(psi) * r, sign * Math.sin(psi) * r));
      inner.push(toWorld(Math.cos(psi) * (r - 0.35), sign * Math.sin(psi) * (r - 0.35)));
    }
    staticMesh.band(inner, outer, shade(rim, 0.8), rim, 1, false);
  }
  // the shaft's walls: glowing rings every metre (the gravity train's "stations"), and the chamber's
  // dark cavity behind the water
  const glow = hex(0x9fe7ff, 220);
  for (let u = -B.radius + 0.6; u <= B.radius - 0.6; u += 1) {
    if (Math.abs(u) < rc + 0.2) continue;
    for (const sign of [1, -1]) {
      const a = toWorld(u, sign * (w - 0.02)), b = toWorld(u, sign * (w + 0.22));
      staticMesh.line(a[0], a[1], b[0], b[1], 0.09, glow, 2);
    }
  }
  const cavity: Pt[] = [];
  for (let i = 0; i < 40; i++) cavity.push(polar(planet, (i / 40) * Math.PI * 2, rc));
  staticMesh.polygon(cavity, hex(0x0b1022, 255), 0);
  {
    // the shaft between the points where its walls meet the ground
    const ends: number[] = [];
    for (const sign of [1, -1]) {
      const p0 = wallAngle(sign, false), p1 = wallAngle(sign, true);
      ends.push(Math.cos(p0) * surface(phi + sign * p0), Math.cos(p1) * surface(phi + sign * p1));
    }
    staticMesh.polygon([toWorld(ends[0], w), toWorld(ends[1], w), toWorld(ends[3], -w), toWorld(ends[2], -w)], hex(0x0b1022, 255), 0);
  }
  // portals: an arch over each opening (front decoration, render only)
  for (const end of [1, -1]) {
    const u0 = end * (surface(phi + (end > 0 ? 0 : Math.PI)) + 0.05);
    for (let k = 0; k <= 10; k++) {
      const a = (k / 10) * Math.PI;
      const p = toWorld(u0 + end * Math.sin(a) * 0.55, Math.cos(a) * (w + 0.2));
      frontMesh.circle(p[0], p[1], 0.09, hex(k % 2 ? 0x9fe7ff : 0xffffff, 230), 8);
    }
  }

  // ---- the water: a ball at the core (it stays a ball: gravity points at the centre)
  const sys = ctx.systems.bore;
  const pts: number[] = [];
  const s = sys.stride;
  const max = ctx.budget(EAST.budget.boreBall);
  for (let y = -B.ball; y <= B.ball; y += s) {
    for (let x = -B.ball; x <= B.ball; x += s) {
      if (x * x + y * y > B.ball * B.ball) continue;
      if (pts.length / 2 >= max) break;
      pts.push(B.x + x, B.y + y);
    }
  }
  const fill = new Float32Array(pts);
  sys.createGroup(fill, { flags: sys.flags.b2_waterParticle, color: [60, 170, 255], material: MAT_WATER, canBeEmpty: true });
  return { planet, ax: ca, ay: sa, half: w, chamber: rc, target: fill.length / 2, zone };
}

// ================================================================================================ ell
function buildEll(ctx: EastContext): EllInfo {
  const { physics, staticMesh, frontMesh } = ctx;
  const E = EAST.ell;
  const ground = physics.ground;
  const Lx = E.x, Ly = E.y;
  // the two boxes (V: the tall arm on the right, H: the long arm reaching left)
  const V = { cx: Lx - E.vWidth / 2, cy: Ly + E.vHeight / 2, hx: E.vWidth / 2, hy: E.vHeight / 2, angle: 0, round: E.round };
  const H = { cx: Lx - E.hLength / 2, cy: Ly + E.hHeight / 2, hx: E.hLength / 2, hy: E.hHeight / 2, angle: 0, round: E.round };
  const box = (b: typeof V, x: number, y: number) => {
    const ax = Math.abs(x - b.cx) - (b.hx - b.round), ay = Math.abs(y - b.cy) - (b.hy - b.round);
    const out = Math.hypot(Math.max(ax, 0), Math.max(ay, 0));
    return out + Math.min(Math.max(ax, ay), 0) - b.round;
  };
  const sdf = (x: number, y: number) => {
    const h1 = box(V, x, y), h2 = box(H, x, y), k = E.smooth;
    const m = Math.max(0, Math.min(1, 0.5 + 0.5 * (h2 - h1) / k));
    return h2 * (1 - m) + h1 * m - k * m * (1 - m);
  };
  // the bend's corner: where the tube axes cross
  const kx = Lx - E.vWidth / 2, ky = Ly + E.hHeight / 2;
  const tw = E.tubeHalf;
  const armV = Ly + E.vHeight - ky, armH = kx - (Lx - E.hLength);
  const arm = Math.min(armV, armH);
  const level = arm - E.freeboard;
  // outer contour: rays from the corner (the L is star shaped from it)
  const contourAt = (theta: number): Pt => {
    const dx = Math.cos(theta), dy = Math.sin(theta);
    let lo = 0, hi = 30;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (sdf(kx + dx * mid, ky + dy * mid) < 0) lo = mid;
      else hi = mid;
    }
    const r = (lo + hi) / 2;
    return [kx + dx * r, ky + dy * r];
  };
  const contour = (t0: number, t1: number, n: number): Pt[] => {
    const out: Pt[] = [];
    for (let i = 0; i <= n; i++) out.push(contourAt(t0 + ((t1 - t0) * i) / n));
    return out;
  };
  const top = Ly + E.vHeight, tip = Lx - E.hLength;
  // angles (from the corner) where the tube walls leave the faces
  const aVL = Math.atan2(top - ky, -tw), aVR = Math.atan2(top - ky, tw);
  const aHT = Math.atan2(tw, tip - kx), aHB = Math.atan2(-tw, tip - kx) + Math.PI * 2;
  // inner piece: the V top left of the tube, round the inside corner, the H top, the tip down to the
  // tube; back along the tube's upper wall and up its left wall (the elbow's inner corner rounded)
  const inner: Pt[] = contour(aVL, aHT, 160);
  const rIn = 0.35;
  for (let x = tip + 0.5; x < kx - tw - rIn - 0.2; x += 0.5) inner.push([x, ky + tw]);
  for (let i = 0; i <= 6; i++) {
    const a = -Math.PI / 2 + (i / 6) * (Math.PI / 2);
    // (the corner at (kx - tw, ky + tw), rounded with radius rIn, convex towards the tube)
    inner.push([kx - tw - rIn + Math.cos(a) * rIn, ky + tw + rIn + Math.sin(a) * rIn]);
  }
  for (let y = ky + tw + rIn + 0.5; y < top - 0.3; y += 0.5) inner.push([kx - tw, y]);
  // outer piece: from the tip below the tube round the bottom and the right face to the V top right of
  // the tube (the comparison column is cut into it separately), down the tube's right wall, the elbow
  // and the tube's lower wall back to the tip
  const outer: Pt[] = contour(aHB, aVR + Math.PI * 2, 260);
  for (let y = top - 0.5; y > ky + tw + 0.2; y -= 0.5) outer.push([kx + tw, y]);
  const eR = 2 * tw, ecx = kx - tw, ecy = ky + tw;
  for (let i = 0; i <= 16; i++) {
    const a = -(i / 16) * (Math.PI / 2);
    outer.push([ecx + Math.cos(a) * eR, ecy + Math.sin(a) * eR]);
  }
  for (let x = kx - tw - 0.5; x > tip + 0.3; x -= 0.5) outer.push([x, ky - tw]);
  // the comparison column is a separate shaft in the outer piece: its walls are a chain loop of their
  // own (a narrow slot open at the top); cut it out of the outer piece's top edge
  const C = E.column;
  const cx0 = Lx - C.left, cx1 = Lx - C.right, cyb = Ly + C.bottom;
  // splice the slot into the outer contour where it crosses the top face
  const outerCut: Pt[] = [];
  for (let i = 0; i < outer.length; i++) {
    const p = outer[i], q = outer[(i + 1) % outer.length];
    outerCut.push(p);
    // the top face runs right to left (counter-clockwise round the corner): crossing x = cx1 then cx0
    if (Math.abs(p[1] - top) < 0.05 && Math.abs(q[1] - top) < 0.05 && p[0] > cx1 && q[0] < cx1) {
      outerCut.push([cx1, top], [cx1, cyb + 0.2], [cx1 - 0.08, cyb], [cx0 + 0.08, cyb], [cx0, cyb + 0.2], [cx0, top]);
      // drop the contour points inside the slot
      while (i + 1 < outer.length && outer[i + 1][0] > cx0 && Math.abs(outer[i + 1][1] - top) < 0.05) i++;
    }
  }
  const pieces = [polygonCCW(weld(inner, 0.05)), polygonCCW(weld(outerCut, 0.05))];
  physics.surfaceTag = Surface.Tile;
  for (const p of pieces) {
    physics.addChainLoop(ground, p, { friction: 0.8 });
    ctx.debugOutlines.push(p);
  }
  physics.surfaceTag = Surface.Unset;
  const centre: Pt = [kx - 2, ky + 2];
  const fullOutline = contour(0, Math.PI * 2, 360);
  const planet: PlanetInfo = {
    name: 'ell', cx: centre[0], cy: centre[1], radius: 9, source: -1,
    // the outer surface (the openings covered), from the planet's nominal centre
    surface: (theta) => rayFar(centre[0], centre[1], theta, [fullOutline]),
  };
  planet.source = physics.field.add({
    x: centre[0], y: centre[1], radius: 9, ...E.gravity, boxes: { boxes: [V, H], smooth: E.smooth },
  });
  // inside: the bend (arm 1 up the well, arm 2 along the corridor to the tip); arm 1 is wide enough to
  // hold the plain column too
  physics.field.zones.addBend(kx, ky, 0, 1, -1, 0, 1.0, 2.75, arm + 0.6, tw + 0.5, arm + 0.6, 0.5, E.gravity.g);
  ctx.atmospheres.push({ cx: centre[0], cy: centre[1], radius: 9, reach: 7, color: E.atmosphere, swirl: 0 });

  // ---- look: a monolith of pale blue tiles with darker grout, a stone rim, the tube's glass-green
  // lining, depth marks every metre
  const tile = hex(0x7d93c9), grout = hex(0x55679b), rim = hex(0xc7d6f5);
  for (const p of pieces) staticMesh.gradientPolygon(p, shade(tile, 0.72), tile, 1, 1, 1);
  // grout lines in a grid, skipping the tube and the column
  const inTube = (x: number, y: number, m: number) =>
    (Math.abs(x - kx) < tw + m && y > ky - tw - m) || (Math.abs(y - ky) < tw + m && x < kx + tw + m)
    || (x > cx0 - m && x < cx1 + m && y > cyb - m);
  const inside = (x: number, y: number) => sdf(x, y) < -0.25;
  for (let gx = tip; gx <= Lx; gx += 1.0) {
    for (let gy = Ly; gy < top; gy += 0.25) {
      if (inside(gx, gy) && inside(gx, gy + 0.25) && !inTube(gx, gy, 0.15) && !inTube(gx, gy + 0.25, 0.15)) {
        staticMesh.line(gx, gy, gx, gy + 0.25, 0.05, grout, 1);
      }
    }
  }
  for (let gy = Ly + 0.5; gy <= top; gy += 1.0) {
    for (let gx = tip; gx < Lx; gx += 0.25) {
      if (inside(gx, gy) && inside(gx + 0.25, gy) && !inTube(gx, gy, 0.15) && !inTube(gx + 0.25, gy, 0.15)) {
        staticMesh.line(gx, gy, gx + 0.25, gy, 0.05, grout, 1);
      }
    }
  }
  // the rim band along the outer faces
  const ring = contour(0, Math.PI * 2, 360);
  const ringIn = ring.map(([x, y]) => {
    const dx = x - kx, dy = y - ky, l = Math.hypot(dx, dy);
    return [x - (dx / l) * 0.3, y - (dy / l) * 0.3] as Pt;
  });
  staticMesh.band(ringIn, ring, shade(rim, 0.82), rim, 1, true);
  // the tube and the column: dark water-green behind the water
  const behind = hex(0x0c2a33);
  staticMesh.polygon([[kx - tw, ky - tw], [kx + tw, ky - tw], [kx + tw, top + 0.05], [kx - tw, top + 0.05]], behind, 0);
  staticMesh.polygon([[tip - 0.05, ky - tw], [kx, ky - tw], [kx, ky + tw], [tip - 0.05, ky + tw]], behind, 0);
  staticMesh.polygon([[cx0, cyb], [cx1, cyb], [cx1, top + 0.05], [cx0, top + 0.05]], behind, 0);
  // depth marks (every metre below the water level) along the well, the corridor and the column
  const mark = hex(0xb8f0ff, 200);
  for (let d = 1; d <= level + 1.5; d += 1) {
    const yv = ky + level - d;
    if (yv > ky + tw) {
      staticMesh.line(kx - tw, yv, kx - tw + 0.18, yv, 0.05, mark, 2);
      staticMesh.line(kx + tw - 0.18, yv, kx + tw, yv, 0.05, mark, 2);
    }
    const xh = kx - level + d;
    if (xh < kx - tw) {
      staticMesh.line(xh, ky - tw, xh, ky - tw + 0.18, 0.05, mark, 2);
      staticMesh.line(xh, ky + tw - 0.18, xh, ky + tw, 0.05, mark, 2);
    }
    const yc = ky + level - d;
    if (yc > cyb) staticMesh.line(cx1 - 0.12, yc, cx1, yc, 0.04, mark, 2);
  }
  // the nominal water line on both (the plain column settles below it: compressed)
  const lineC = hex(0xffe08a, 230);
  staticMesh.line(kx - tw, ky + level, kx - tw + 0.35, ky + level, 0.06, lineC, 2);
  staticMesh.line(cx0, ky + level, cx1, ky + level, 0.04, lineC, 2);
  // a little sign over the column: a gauge glyph (no text in the world)
  frontMesh.box((cx0 + cx1) / 2, top + 0.55, 0.32, 0.22, 0, hex(0x2b3558));
  frontMesh.circle((cx0 + cx1) / 2, top + 0.55, 0.15, hex(0xffe08a), 14);
  frontMesh.line((cx0 + cx1) / 2, top + 0.55, (cx0 + cx1) / 2 + 0.1, top + 0.64, 0.035, hex(0x2b3558));
  frontMesh.line((cx0 + cx1) / 2, top + 0.05, (cx0 + cx1) / 2, top + 0.34, 0.06, hex(0x2b3558));

  // ---- the water: the bent tube to the level (static pressure: deep water stays incompressible)
  const sys = ctx.systems.ell;
  const f = sys.flags;
  const s = sys.stride;
  const tube: number[] = [];
  const m = s * 0.6;
  for (let y = ky - tw - eR; y < top; y += s) {
    for (let x = tip; x < kx + tw; x += s) {
      const d1 = y - ky, d2 = kx - x;
      const kk = 1.0;
      const hh = Math.max(0, Math.min(1, 0.5 + 0.5 * (d1 - d2) / kk));
      const phi = d1 * hh + d2 * (1 - hh) + kk * hh * (1 - hh);
      if (phi > level) continue;
      const inV = Math.abs(x - kx) < tw - m && y > ky - tw + m;
      const inH = Math.abs(y - ky) < tw - m && x < kx + tw - m && x > tip + m;
      const elbow = Math.hypot(x - ecx, y - ecy) < eR - m && x > ecx && y < ecy;
      if (!inV && !inH && !elbow) continue;
      tube.push(x, y);
    }
  }
  const tubeTarget = tube.length / 2;
  sys.createGroup(new Float32Array(tube), {
    flags: f.b2_waterParticle | f.b2_staticPressureParticle, color: [40, 150, 235], material: MAT_WATER, canBeEmpty: true,
  });
  const col: number[] = [];
  for (let y = cyb + m; y < ky + level; y += s) {
    for (let x = cx0 + m; x < cx1 - m + 1e-6; x += s) col.push(x, y);
  }
  sys.createGroup(new Float32Array(col), { flags: f.b2_waterParticle, color: [70, 185, 240], material: MAT_WATER, canBeEmpty: true });

  return {
    planet, kx, ky, level, half: tw, arm, colX0: cx0, colX1: cx1, colBottom: cyb, colTop: ky + level,
    mouthX: kx, mouthY: top, tubeTarget,
  };
}

// ============================================================================================= bridge
function buildBridge(ctx: EastContext, bore: BoreInfo, _ell: EllInfo): BridgeInfo {
  const { physics, staticMesh } = ctx;
  const R = EAST.bridge;
  const E = EAST.ell;
  const bp = bore.planet;
  const ta = R.boreAngle;
  const [ax, ay] = polar(bp, ta, bp.surface(ta) - 0.05);
  const bx = E.x - E.hLength + R.ellFromTip, by = E.y + E.hHeight - 0.05;
  const len = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / len, uy = (by - ay) / len;
  const nx = -uy, ny = ux;
  // the bridge's own field: "down" across the chord (fading into the planets' over the ends)
  physics.field.zones.addStrip(ax, ay, bx, by, 3.4, 6.8, 2.6, 1.2, 10);

  // the deck: a chain of planks on revolute joints, a catenary-like sag (a parabola is close enough)
  const n = R.planks;
  const chain = len * R.slack;
  // solve the parabola's sag for the chain length: L ~ len + 8 s^2 / (3 len)
  const sag = Math.sqrt((chain - len) * 3 * len / 8);
  const deck = (t: number): Pt => {
    const d = -4 * sag * t * (1 - t);
    return [ax + (bx - ax) * t + nx * d, ay + (by - ay) * t + ny * d];
  };
  // equal arc length steps along the parabola
  const samples: Pt[] = [];
  const N = 2000;
  const cum: number[] = [0];
  for (let i = 0; i <= N; i++) samples.push(deck(i / N));
  for (let i = 1; i <= N; i++) cum.push(cum[i - 1] + Math.hypot(samples[i][0] - samples[i - 1][0], samples[i][1] - samples[i - 1][1]));
  const total = cum[N];
  const at = (sArc: number): Pt => {
    let i = 1;
    while (i < N && cum[i] < sArc) i++;
    const k = (sArc - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
    return [samples[i - 1][0] + (samples[i][0] - samples[i - 1][0]) * k, samples[i - 1][1] + (samples[i][1] - samples[i - 1][1]) * k];
  };
  const pitch = total / n;
  const half = pitch / 2;
  const T = R.plankThick;
  const wood = hex(0xa0703f), woodLight = hex(0xc8935a), woodDark = hex(0x6a4424), rope = hex(0xdcc58f);
  const planks: BodyRec[] = [];
  const joints: b2JointId[] = [];
  const bodyA: BodyRec[] = [], bodyB: BodyRec[] = [], anchors: number[] = [];
  let prev = physics.ground;
  const random = rng(4242);
  for (let i = 0; i < n; i++) {
    const p0 = at(i * pitch), p1 = at((i + 1) * pitch);
    const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
    const ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
    // (the plank's top is the walking surface: its centre half a thickness below the deck line)
    const cx = mx + Math.sin(ang) * T / 2, cy = my - Math.cos(ang) * T / 2;
    const plank = physics.addBody({ kind: BodyKind.Dynamic, x: cx, y: cy, angle: ang, name: 'plank', linearDamping: 0.15, angularDamping: 0.3, magnetic: true });
    physics.addBox(plank, half - 0.012, T / 2, 0, 0, 0, { density: 3.2, friction: 0.9, category: CAT_PROP });
    const pm = new MeshBuilder();
    const tint = shade(wood, 0.9 + random() * 0.22);
    pm.box(0, 0, half - 0.012, T / 2, 0, tint);
    pm.box(0, T / 2 - 0.025, half - 0.02, 0.025, 0, mix(tint, woodLight, 0.5));
    pm.line(-half * 0.6, -0.01, half * 0.2, -0.015, 0.018, woodDark);
    // rope lashings at both ends
    pm.box(-half + 0.05, 0, 0.025, T / 2 + 0.02, 0, rope);
    pm.box(half - 0.05, 0, 0.025, T / 2 + 0.02, 0, rope);
    plank.mesh = pm;
    physics.finishBody(plank);
    joints.push(ctx.revolute(prev, plank, p0[0], p0[1]));
    bodyA.push(prev);
    bodyB.push(plank);
    anchors.push(p0[0], p0[1]);
    planks.push(plank);
    prev = plank;
  }
  const end = at(total);
  joints.push(ctx.revolute(prev, physics.ground, end[0], end[1]));
  bodyA.push(prev);
  bodyB.push(physics.ground);
  anchors.push(end[0], end[1]);
  const rest: number[] = [];
  for (const p of planks) {
    const o = 4 * p.index;
    rest.push(physics.xf[o], physics.xf[o + 1], physics.xf[o + 2], physics.xf[o + 3]);
  }
  // end posts (static, render only above the deck) with the handrail knots on top
  const postH = 1.25;
  const postA: Pt = [ax + nx * postH, ay + ny * postH];
  const postB: Pt = [bx + nx * postH, by + ny * postH];
  for (const [px, py, sx, sy] of [[ax, ay, postA[0], postA[1]], [bx, by, postB[0], postB[1]]]) {
    staticMesh.line(px - nx * 0.6, py - ny * 0.6, sx, sy, 0.2, woodDark);
    staticMesh.line(px - nx * 0.6 + ux * 0.04, py - ny * 0.6 + uy * 0.04, sx + ux * 0.04, sy + uy * 0.04, 0.06, shade(wood, 1.15));
    staticMesh.circle(sx, sy, 0.14, rope, 12, shade(rope, 0.8));
  }
  return {
    planks, joints, bodyA, bodyB, anchors, rest: new Float64Array(rest), ax, ay, bx, by, nx, ny, postA, postB, plankHalf: half,
  };
}

// =========================================================================================== softplay
function buildSoftplay(ctx: EastContext): SoftplayInfo {
  const { physics, staticMesh, frontMesh } = ctx;
  const S = EAST.softplay;
  const ground = physics.ground;
  const P = S.pit;
  const surface = (theta: number) => {
    const t = wrapAngle(theta);
    let d = Math.atan2(Math.sin(t - P.angle), Math.cos(t - P.angle));
    d = Math.abs(d);
    const bowl = d < P.half ? P.depth * (0.5 + 0.5 * Math.cos((d / P.half) * Math.PI)) : 0;
    return S.radius + 0.1 * Math.sin(4 * t + 1.3) - bowl;
  };
  const planet: PlanetInfo = { name: 'softplay', cx: S.x, cy: S.y, radius: S.radius, surface, source: -1 };
  const ring = radialOutline(S.x, S.y, surface, 320);
  physics.surfaceTag = Surface.Foam;
  physics.addChainLoop(ground, weld(ring, 0.05), { friction: 0.85 });
  physics.surfaceTag = Surface.Unset;
  ctx.debugOutlines.push(ring);
  planet.source = physics.field.add({ x: S.x, y: S.y, radius: S.radius, ...S.gravity });
  ctx.atmospheres.push({ cx: S.x, cy: S.y, radius: S.radius, reach: S.gravity.outer, color: S.atmosphere, swirl: 0 });
  // the column: full strength up to 22 m over the pit and the tower, and above the tower's top a lens
  // towards the pit's axis (a jump off the top comes down in the pit)
  const T = S.tower;
  const columnZone = physics.field.zones.addColumn(S.x, S.y, S.column.angle, S.column.half, 0.3, S.radius - 1.5, S.radius + 22, 2,
    S.radius + T.height + 1.6, 1.8, S.gravity.g);

  // ---- look: a squashy padded planet: candy stripes of soft colours, a quilted rim, the pit's foam
  // lining
  const pal = [0xff7a8a, 0xffc857, 0x6cc9ff, 0x8ee07a, 0xc39bff];
  const sectors = 18;
  for (let k = 0; k < sectors; k++) {
    const pts: Pt[] = [[S.x, S.y]];
    for (let i = 0; i <= 8; i++) {
      const t = ((k + i / 8) / sectors) * Math.PI * 2;
      pts.push(polar(planet, t, surface(t) - 0.02));
    }
    staticMesh.polygon(pts, hex(pal[k % pal.length]), 1);
  }
  const inRing = ring.map(([x, y]) => {
    const dx = x - S.x, dy = y - S.y, l = Math.hypot(dx, dy);
    return [S.x + (dx / l) * (l - 0.45), S.y + (dy / l) * (l - 0.45)] as Pt;
  });
  staticMesh.band(inRing, ring, hex(0xfff2e0), hex(0xffffff), 1, true);
  for (let i = 0; i < ring.length; i += 8) {
    const t = Math.atan2(ring[i][1] - S.y, ring[i][0] - S.x);
    const [x, y] = polar(planet, t, surface(t) - 0.22);
    staticMesh.circle(x, y, 0.05, hex(0xe0c8b0), 8);
  }
  staticMesh.circle(S.x, S.y, 2.2, hex(0xfff6e8), 32, hex(0xffd6a0));

  // ---- the climbing tower: padded platforms zig-zagging up beside the pit, and a diving board over
  // it at the top (x: metres along the surface at the platform's height, + away from the pit)
  const tt = T.angle;
  const platforms: { h: number; x0: number; x1: number; top?: boolean }[] = [
    { h: 2.0, x0: 0.4, x1: 1.9 },
    { h: 4.0, x0: -1.2, x1: 0.1 },
    { h: 6.0, x0: 1.2, x1: 2.6 },
    { h: T.height, x0: -4.4, x1: -0.6, top: true },
  ];
  const rb = surface(tt);
  const padCol = [0xff7a8a, 0x6cc9ff, 0xffc857, 0x8ee07a];
  let boardTip: Pt = [0, 0], boardTop: Pt = [0, 0];
  platforms.forEach((pl, k) => {
    const r = rb + pl.h;
    const thick = 0.32;
    // stilts (render only, behind): padded poles from the platform's ends down to the ground
    const legs = pl.top ? [pl.x1 - 0.35, pl.x1 - 1.6] : [pl.x0 + 0.25, pl.x1 - 0.25];
    for (const lx of legs) {
      const t = tt + lx / r;
      const a = polar(planet, t, surface(t) - 0.2), b = polar(planet, t, r - thick);
      staticMesh.line(a[0], a[1], b[0], b[1], 0.13, hex(0xd8c7ff));
      for (let hgt = 0.7; hgt < pl.h - 0.5; hgt += 1.1) {
        const c = polar(planet, t, rb + hgt);
        staticMesh.circle(c[0], c[1], 0.1, hex(0xffffff), 10);
      }
    }
    const pts: Pt[] = [];
    const n = Math.max(2, Math.ceil((pl.x1 - pl.x0) / 1.4));
    for (let i = 0; i <= n; i++) pts.push(polar(planet, tt + (pl.x0 + ((pl.x1 - pl.x0) * i) / n) / r, r));
    for (let i = n; i >= 0; i--) pts.push(polar(planet, tt + (pl.x0 + ((pl.x1 - pl.x0) * i) / n) / r, r - thick));
    physics.surfaceTag = Surface.Foam;
    physics.addPolygon(ground, pts, { category: CAT_TERRAIN, friction: 0.85 }, 0.04);
    physics.surfaceTag = Surface.Unset;
    staticMesh.polygon(pts, hex(padCol[k % padCol.length]), 0);
    const hi: Pt[] = [];
    for (let i = 0; i <= n; i++) hi.push(polar(planet, tt + (pl.x0 + ((pl.x1 - pl.x0) * i) / n) / r, r - 0.04));
    for (let i = n; i >= 0; i--) hi.push(polar(planet, tt + (pl.x0 + ((pl.x1 - pl.x0) * i) / n) / r, r - 0.11));
    staticMesh.polygon(hi, hex(0xffffff, 150), 0);
    if (pl.top) {
      boardTip = polar(planet, tt + (pl.x0 + 0.3) / r, r + 0.9);
      boardTop = polar(planet, tt + (pl.x1 - 0.5) / r, r + 0.9);
      // a railing at the back of the top (render only: the way back down is a jump off either end)
      const b0 = polar(planet, tt + (pl.x1 - 0.15) / r, r), b1 = polar(planet, tt + (pl.x1 - 0.15) / r, r + 1.0);
      frontMesh.line(b0[0], b0[1], b1[0], b1[1], 0.09, hex(0xd8c7ff));
      // a flag
      const f0 = polar(planet, tt + (pl.x1 - 0.15) / r, r + 2.2);
      frontMesh.line(b1[0], b1[1], f0[0], f0[1], 0.05, hex(0xffffff));
      frontMesh.polygon([f0, polar(planet, tt + (pl.x1 - 0.15) / r, r + 1.7), polar(planet, tt + (pl.x1 - 0.95) / (r + 1.95), r + 1.95)], hex(0xff7a8a));
    }
  });
  // a padded backstop at the pit's far edge: running off the diving board carries her about a radian
  // round this small planet, just past the pit; the backstop stops her and she drops into the cubes
  {
    const t0 = P.angle - P.half - 0.02;
    const rb0 = surface(t0) - 0.3;
    const hgt = 3.3, th = 0.42;
    const pts: Pt[] = [
      polar(planet, t0 - th / rb0, rb0), polar(planet, t0, rb0),
      polar(planet, t0, rb0 + hgt - 0.2), polar(planet, t0 - th * 0.5 / (rb0 + hgt), rb0 + hgt),
      polar(planet, t0 - th / (rb0 + hgt - 0.2), rb0 + hgt - 0.2),
    ];
    physics.surfaceTag = Surface.Foam;
    physics.addPolygon(ground, pts, { category: CAT_TERRAIN, friction: 0.6, restitution: 0.25 }, 0.05);
    physics.surfaceTag = Surface.Unset;
    staticMesh.polygon(pts, hex(0x6cc9ff), 0);
    for (let k = 1; k < 4; k++) {
      const a = polar(planet, t0 - th / rb0, rb0 + (k * hgt) / 4), b = polar(planet, t0, rb0 + (k * hgt) / 4);
      staticMesh.line(a[0], a[1], b[0], b[1], 0.05, hex(0xffffff, 170));
    }
  }
  // the pit's lining: a soft quilted bowl drawn over the terrain
  for (let i = 0; i < 24; i++) {
    const t0 = P.angle - P.half + (2 * P.half * i) / 24, t1 = t0 + (2 * P.half) / 24;
    const a = polar(planet, t0, surface(t0) - 0.02), b = polar(planet, t1, surface(t1) - 0.02);
    const c = polar(planet, t1, surface(t1) - 0.3), d = polar(planet, t0, surface(t0) - 0.3);
    staticMesh.polygon([a, b, c, d], hex(i % 2 ? 0xffe0ee : 0xfff6fb), 0);
  }

  // ---- the foam cubes: a heap filling the pit (they settle in the first seconds)
  const cubes: BodyRec[] = [];
  const size = S.cube;
  const cols = [0xff5f73, 0xffc22e, 0x3fb4ff, 0x6ad35a, 0xb07cff, 0xff9a3c];
  const placed: Pt[] = [];
  const bottom = S.radius - P.depth;
  for (let r = bottom + size * 0.6; placed.length < S.cubes && r < S.radius + 3; r += size * 1.05) {
    for (let t = P.angle - P.half; t <= P.angle + P.half && placed.length < S.cubes; t += (size * 1.08) / r) {
      if (r < surface(t) + size * 0.55) continue;
      // a heap: wider at the bottom, narrower above the rim
      const above = r - S.radius;
      if (above > 0 && Math.abs(wrapAngle(t - P.angle)) > P.half * (1 - above / 2.2)) continue;
      placed.push(polar(planet, t, r));
    }
  }
  placed.forEach(([x, y], k) => {
    const t = Math.atan2(y - S.y, x - S.x);
    const c = physics.addBody({ kind: BodyKind.Dynamic, x, y, angle: t - Math.PI / 2 + (k % 3) * 0.1, name: 'cube', linearDamping: 0.6, angularDamping: 0.8, magnetic: true });
    physics.addBox(c, size / 2 - 0.02, size / 2 - 0.02, 0, 0, 0, { density: 0.28, friction: 0.45, restitution: 0.2, category: CAT_SOFT });
    // (the rounding radius is part of the polygon: a soft-edged cube)
    const cm = new MeshBuilder();
    const colour = hex(cols[k % cols.length]);
    cm.box(0, 0, size / 2, size / 2, 0, shade(colour, 0.82));
    cm.box(0, 0, size / 2 - 0.035, size / 2 - 0.035, 0, colour);
    cm.box(-0.04, 0.05, size / 2 - 0.12, 0.03, 0, mix(colour, hex(0xffffff), 0.45));
    c.mesh = cm;
    physics.finishBody(c);
    cubes.push(c);
  });
  // her ground probe passes through the cubes: she sinks into the pit instead of standing on the heap
  physics.queryFilter.maskBits = physics.queryFilter.maskBits & ~CAT_SOFT;
  return { planet, cubes, pitAngle: P.angle, pitHalf: P.half, pitDepth: P.depth, boardTip, boardTop, columnZone };
}

export type { RGBA };
