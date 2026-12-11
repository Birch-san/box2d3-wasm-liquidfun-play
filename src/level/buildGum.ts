// Load-time construction of the gum planet: a candy planetoid (peppermint-swirl core, a sugar rim with
// sprinkles), two bubble-gum puddles in shallow basins (pre-bonded gum groups), a wafer ledge on a
// candy-cane post that gum blobs cling to, and a gumball machine with a pool of jawbreakers. Called
// from buildLevel; allocation is fine here.
import { LEVEL } from './level';
import { bump, radialOutline, weld, type Pt } from './geometry';
import { BodyKind, CAT_TERRAIN, type BodyRec } from '../physics/physics';
import { MeshBuilder, hex, mix, shade } from '../render/mesh';
import { MAT_GUM, Surface, gumFlags } from '../physics/materials';
import { wrapAngle } from '../math';
import type { PlanetInfo } from './build';
import { radialFill, surfaceTable, type WorldContext } from './buildWorlds';

export interface GumInfo {
  planet: PlanetInfo;
  table: Float32Array;
  /** puddle sectors: centre angle, half width, brim radius (per puddle) */
  puddles: Float64Array;
  /** the ledge: centre angle, radius of its underside, half angle */
  ledgeAngle: number;
  ledgeR: number;
  ledgeHalf: number;
  /** blob colours (cycled) */
  blobColors: [number, number, number][];
  /** the machine's spout (where the jawbreakers come out) and its local up / tangent */
  spoutX: number;
  spoutY: number;
  spoutUx: number;
  spoutUy: number;
  balls: BodyRec[];
  ballColors: number[];
}

const polar = (p: { cx: number; cy: number }, theta: number, r: number): Pt => [p.cx + Math.cos(theta) * r, p.cy + Math.sin(theta) * r];

export function buildGum(ctx: WorldContext): GumInfo {
  const { physics, staticMesh, frontMesh } = ctx;
  const G = LEVEL.gum;
  const sys = ctx.systems.gum;
  const flags = sys.flags;
  const ground = physics.ground;
  const surface = (theta: number) => {
    const t = wrapAngle(theta);
    let r = G.radius + 0.16 * Math.sin(3 * t + 0.4) + 0.08 * Math.sin(8 * t + 1.1);
    for (const p of G.puddles) r -= p.depth * bump(t, p.angle, p.half);
    return r;
  };
  const planet: PlanetInfo = { name: 'gum', cx: G.x, cy: G.y, radius: G.radius, surface, source: -1 };
  const ring = radialOutline(G.x, G.y, surface, 300);
  physics.surfaceTag = Surface.Candy;
  physics.addChainLoop(ground, weld(ring, 0.05), { friction: 0.8, restitution: 0.4 });
  physics.surfaceTag = Surface.Unset;
  ctx.debugOutlines.push(ring);
  planet.source = physics.field.add({ x: G.x, y: G.y, radius: G.radius, ...G.gravity });
  ctx.atmospheres.push({ cx: G.x, cy: G.y, radius: G.radius, reach: G.gravity.outer, color: G.atmosphere, swirl: 0 });

  // ---------------------------------------------------------------- look: a peppermint swirl core, a
  // sugar rim, sprinkles
  const inset = (pts: Pt[], d: number): Pt[] => pts.map(([x, y]) => {
    const dx = x - G.x, dy = y - G.y, l = Math.hypot(dx, dy);
    return [G.x + (dx / l) * (l - d), G.y + (dy / l) * (l - d)] as Pt;
  });
  const in1 = inset(ring, 0.55);
  const pink = hex(0xff7fb8), white = hex(0xfff4fa), rim = hex(0xffc2dc);
  // swirl: wedges that twist with the radius, alternating pink and white
  const wedges = 14;
  for (let k = 0; k < wedges; k++) {
    const pts: Pt[] = [[G.x, G.y]];
    for (let i = 0; i <= 10; i++) {
      const r = (i / 10) * (G.radius - 0.55);
      const a = (k / wedges) * Math.PI * 2 + r * 0.22;
      pts.push(polar(planet, a, r));
    }
    for (let i = 10; i >= 0; i--) {
      const r = (i / 10) * (G.radius - 0.55);
      const a = ((k + 1) / wedges) * Math.PI * 2 + r * 0.22;
      pts.push(polar(planet, a, r));
    }
    const c = k % 2 ? white : pink;
    for (let i = 1; i < 11; i++) {
      staticMesh.triangle(pts[i], pts[i + 1], pts[22 - i], c, c, c, 1);
      staticMesh.triangle(pts[i], pts[22 - i], pts[23 - i < 23 ? 23 - i : 22], c, c, c, 1);
    }
  }
  staticMesh.band(in1, ring, shade(rim, 0.9), rim, 1, true);
  const sprinkle = [0xffffff, 0x7fe0ff, 0xfff27a, 0x9cff9c, 0xc49cff, 0xff6b6b];
  for (let i = 0; i < ring.length; i += 3) {
    const t = Math.atan2(ring[i][1] - G.y, ring[i][0] - G.x);
    const r = surface(t) - 0.12 - ((i * 7) % 5) * 0.06;
    const a = t + ((i * 13) % 7) * 0.4;
    const [x, y] = polar(planet, t, r);
    staticMesh.line(x - Math.cos(a) * 0.07, y - Math.sin(a) * 0.07, x + Math.cos(a) * 0.07, y + Math.sin(a) * 0.07, 0.04, hex(sprinkle[i % sprinkle.length]));
  }

  // ---------------------------------------------------------------- puddles: pre-bonded gum groups
  const puddles = new Float64Array(G.puddles.length * 3);
  const stride = sys.stride;
  G.puddles.forEach((p, k) => {
    const brim = Math.min(surface(p.angle - p.half * 0.85), surface(p.angle + p.half * 0.85)) + 0.12;
    puddles[k * 3] = p.angle;
    puddles[k * 3 + 1] = p.half;
    puddles[k * 3 + 2] = brim;
    const fill = radialFill(planet, p.angle - p.half, p.angle + p.half, () => brim, stride, ctx.budget(LEVEL.budget.gumPuddle));
    sys.createGroup(fill, { flags: gumFlags(flags), color: p.color, material: MAT_GUM, jitter: 10, canBeEmpty: true });
    // a darker sticky stain round the puddle
    const pts: Pt[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = p.angle + ((i / 16) * 2 - 1) * p.half * 1.2;
      pts.push(polar(planet, t, surface(t) + 0.02));
    }
    for (let i = 16; i >= 0; i--) {
      const t = p.angle + ((i / 16) * 2 - 1) * p.half * 1.2;
      pts.push(polar(planet, t, surface(t) - 0.2));
    }
    const stain = mix(hex((p.color[0] << 16) | (p.color[1] << 8) | p.color[2]), hex(0x6a2a50), 0.55);
    for (let i = 0; i < 16; i++) {
      staticMesh.triangle(pts[i], pts[i + 1], pts[32 - i], stain, stain, stain, 1);
      staticMesh.triangle(pts[i], pts[32 - i], pts[33 - i], stain, stain, stain, 1);
    }
  });

  // ---------------------------------------------------------------- the wafer ledge on a candy cane
  const L = G.ledge;
  const lrb = surface(L.angle);
  const ledgeR = lrb + L.height;
  const halfA = L.half / ledgeR;
  {
    const slab: Pt[] = [];
    // (local frame: x arc length at the underside radius, y height above it)
    for (const [x, y] of [[-L.half, 0], [L.half, 0], [L.half - 0.15, 0.32], [-L.half + 0.15, 0.32]]) {
      slab.push(polar(planet, L.angle + x / ledgeR, ledgeR + y));
    }
    physics.surfaceTag = Surface.Wood;
    physics.addPolygon(ground, slab, { category: CAT_TERRAIN, friction: 0.8 });
    physics.surfaceTag = Surface.Unset;
    const wafer = hex(0xd9a35f), waferDark = hex(0xa8743a);
    staticMesh.polygon(slab, wafer, 1);
    for (let k = -4; k <= 4; k++) {
      const a = polar(planet, L.angle + (k * 0.42) / ledgeR, ledgeR + 0.03), b = polar(planet, L.angle + (k * 0.42) / ledgeR, ledgeR + 0.29);
      staticMesh.line(a[0], a[1], b[0], b[1], 0.04, waferDark);
    }
    const top: Pt[] = [];
    for (const [x, y] of [[-L.half + 0.15, 0.32], [L.half - 0.15, 0.32], [L.half - 0.2, 0.42], [-L.half + 0.2, 0.42]]) {
      top.push(polar(planet, L.angle + x / ledgeR, ledgeR + y));
    }
    staticMesh.polygon(top, hex(0x6b3a1f), 0);
    // the candy-cane post at one end (render only: she walks past it), with its hook over the ledge
    const postT = L.angle + (L.half - 0.35) / ledgeR;
    const b0 = polar(planet, postT, surface(postT) - 0.1), b1 = polar(planet, postT, ledgeR + 0.9);
    staticMesh.line(b0[0], b0[1], b1[0], b1[1], 0.24, hex(0xffffff));
    const n = 9;
    for (let i = 0; i < n; i++) {
      const u0 = i / n, u1 = (i + 0.45) / n;
      const p0 = [b0[0] + (b1[0] - b0[0]) * u0, b0[1] + (b1[1] - b0[1]) * u0];
      const p1 = [b0[0] + (b1[0] - b0[0]) * u1, b0[1] + (b1[1] - b0[1]) * u1];
      staticMesh.line(p0[0], p0[1], p1[0], p1[1], 0.24, hex(0xe8394f));
    }
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * Math.PI;
      const ux = Math.cos(postT), uy = Math.sin(postT), tx = -uy, ty = ux;
      const cx = b1[0] - tx * 0.32, cy = b1[1] - ty * 0.32;
      const x = cx + (tx * Math.cos(a) + ux * Math.sin(a)) * 0.32, y = cy + (ty * Math.cos(a) + uy * Math.sin(a)) * 0.32;
      staticMesh.circle(x, y, 0.12, hex(i % 2 ? 0xe8394f : 0xffffff), 10);
    }
  }

  // ---------------------------------------------------------------- the gumball machine and its balls
  const M = G.machine;
  const mrb = surface(M.angle);
  const mux = Math.cos(M.angle), muy = Math.sin(M.angle), mtx = -muy, mty = mux;
  const at = (x: number, y: number): Pt => [G.x + mux * (mrb + y) + mtx * x, G.y + muy * (mrb + y) + mty * x];
  {
    const base: Pt[] = [at(-0.55, -0.1), at(0.55, -0.1), at(0.42, 1.0), at(-0.42, 1.0)];
    frontMesh.polygon(base, hex(0xe8394f));
    frontMesh.polygon([at(-0.2, 0.35), at(0.2, 0.35), at(0.2, 0.6), at(-0.2, 0.6)], hex(0x8d97b0));
    const [gx, gy] = at(0, 1.65);
    frontMesh.circle(gx, gy, 0.75, hex(0xdff4ff, 150), 24, hex(0xffffff, 200));
    const cols = [0xff5fa2, 0x7fe0ff, 0xfff27a, 0x9cff9c, 0xc49cff, 0xffa64d];
    for (let k = 0; k < 14; k++) {
      const a = k * 2.3, r = 0.2 + (k % 3) * 0.17;
      frontMesh.circle(gx + Math.cos(a) * r, gy + Math.sin(a) * r * 0.8 - 0.1, 0.13, hex(cols[k % cols.length]), 10);
    }
    frontMesh.circle(gx + mux * 0.85, gy + muy * 0.85, 0.12, hex(0xe8394f), 10);
    // the chute, opening towards the puddles (counter-clockwise)
    frontMesh.line(...at(0.4, 0.5), ...at(0.85, 0.42), 0.16, hex(0xc02a3e));
  }
  const spout = at(1.0, 0.55);
  const balls: BodyRec[] = [];
  const ballColors: number[] = [];
  const cols = [0xff5fa2, 0x7fe0ff, 0xfff27a, 0x9cff9c, 0xc49cff, 0xffa64d];
  for (let k = 0; k < M.balls; k++) {
    const b = physics.addBody({ kind: BodyKind.Dynamic, x: G.x + 20 + k, y: G.y + 20, name: 'jawbreaker', magnetic: true, angularDamping: 0.2 });
    physics.addCircle(b, 0, 0, 0.17, { density: 1.6, friction: 0.5, restitution: 0.75, rollingResistance: 0.01 });
    const m = new MeshBuilder();
    const c = hex(cols[k % cols.length]);
    m.circle(0, 0, 0.17, c, 16, shade(c, 0.8));
    m.circle(-0.05, 0.06, 0.05, hex(0xffffff, 200), 8);
    b.mesh = m;
    physics.finishBody(b);
    physics.b2.b2Body_Disable(b.id);
    physics.refreshBody(b);
    balls.push(b);
    ballColors.push(cols[k % cols.length]);
  }

  return {
    planet, table: surfaceTable(surface), puddles, ledgeAngle: L.angle, ledgeR, ledgeHalf: halfA,
    blobColors: [[255, 120, 190], [190, 140, 255], [255, 170, 90]],
    spoutX: spout[0], spoutY: spout[1], spoutUx: mux, spoutUy: muy, balls, ballColors,
  };
}
