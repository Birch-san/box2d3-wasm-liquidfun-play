// Load-time construction of the toy atelier planet (behaviour in src/atelier.ts):
// - three vats of thick paint (red, yellow, blue: colour mixing, viscous, a little sticky) and a tilted
//   splat canvas on an easel beside them; the wand's water spell sprays the selected colour here;
// - the rubber pen: bouncy balls and blocks (elastic solid groups) between two low walls;
// - the spring net (b2_springParticle: spring pairs, anchored by wall particles) above an elastic strip
//   (b2_elasticParticle: triads that restore the shape), side by side between two posts.
// Called from buildLevel; allocation is fine here.
import { MATERIALS } from './labLevel';
import type { Particles } from '../physics/particles';
import type { Box2D } from '../physics/box2d';
import type { b2ParticleGroupId } from 'liquidfun3-wasm';
import { hex, mix, shade } from '../render/mesh';
import { MAT_PAINT_THICK, MAT_RUBBER, MAT_SPRING, Surface } from '../physics/materials';
import { wrapAngle, TAU } from '../math';
import type { PlanetInfo } from './build';
import { surfaceTable } from './buildWorlds';
import type { Pt } from './geometry';
import { boxFill, discFill, frameAt, inset, planetGround, polar, solidBox, type MaterialsContext } from './materialsKit';
import { CAT_ALL, CAT_CHARACTER, CAT_PROP, CAT_TREE } from '../physics/physics';

export interface AtelierInfo {
  planet: PlanetInfo;
  table: Float32Array;
  /** vats: their frames (origin x, y, tangent x, y, up x, y: 6 each) and their colours */
  vats: Float64Array;
  vatColors: [number, number, number][];
  /** each vat's starting particle count (it is topped up towards it) */
  vatTarget: number;
  /** spouts above the vats (world x, y, then direction x, y; 4 each) */
  spouts: Float64Array;
  /** the pen: centre angle, half angle */
  penAngle: number;
  penHalf: number;
  /** the spring frame: the two strips' anchors (world, for drawing the posts) */
  springAngle: number;
  fills: {
    vats: Float32Array[];
    toys: { pts: Float32Array; color: [number, number, number] }[];
    net: Float32Array;
    netAnchors: number;
    strip: Float32Array;
    stripAnchors: number;
    /** local x of each net / strip point (for the anchor columns) */
    netEnds: Uint8Array;
    stripEnds: Uint8Array;
  };
}

export const PAINT_COLORS: [number, number, number][] = [[232, 36, 52], [255, 206, 30], [36, 84, 232]];

export function buildAtelier(ctx: MaterialsContext): AtelierInfo {
  const { staticMesh, frontMesh } = ctx;
  const A = MATERIALS.atelier, V = A.vats, P = A.pen, S = A.springs;
  const R = A.radius;
  const sys = ctx.systems.atelier;
  const vatAngles = [-1, 0, 1].map((k) => V.angle + (k * V.gap) / R);
  const base = (t: number) => R + 0.1 * Math.sin(3 * t + 0.6) + 0.05 * Math.sin(9 * t + 0.2);
  const surface = (theta: number) => {
    const t = wrapAngle(theta);
    let r = base(t);
    return r;
  };
  const planet: PlanetInfo = { name: 'atelier', cx: A.x, cy: A.y, radius: R, surface, source: -1 };
  const ring = planetGround(ctx, planet, surface, 360, A.gravity, A.atmosphere, Surface.Wood);

  // ---------------------------------------------------------------- look: a painted wooden toy planet:
  // a core of coloured wedges like a spinning top, a rim of planks with paint drips
  const wood = hex(0xd9a066), woodDark = hex(0x9a6436);
  const wedgeCols = [0xff8a5c, 0xffd25c, 0x7fd4ff, 0xa58cff, 0x8ce07a, 0xff7fb0];
  const in1 = inset(planet, ring, 0.75);
  for (let k = 0; k < 12; k++) {
    const pts: Pt[] = [[A.x, A.y]];
    for (let i = 0; i <= 8; i++) pts.push(polar(planet, ((k + i / 8) / 12) * TAU, R - 0.9));
    const c = hex(wedgeCols[k % wedgeCols.length]);
    for (let i = 1; i < pts.length - 1; i++) staticMesh.triangle(pts[0], pts[i], pts[i + 1], shade(c, 0.75), c, c, 1);
  }
  staticMesh.circle(A.x, A.y, 1.2, hex(0xfff2d8), 24, hex(0xd9a066), 1);
  staticMesh.band(in1, ring, woodDark, wood, 1, true);
  for (let i = 0; i < ring.length; i += 6) {
    const a = inset(planet, [ring[i]], 0.02)[0], b = inset(planet, [ring[i]], 0.7)[0];
    staticMesh.line(a[0], a[1], b[0], b[1], 0.03, woodDark);
  }
  // paint drips over the rim
  for (let k = 0; k < 22; k++) {
    const t = k * 0.289 + 0.1;
    const r = surface(t);
    const col = hex(wedgeCols[k % wedgeCols.length]);
    const a = polar(planet, t, r - 0.02), b = polar(planet, t, r - 0.25 - (k % 4) * 0.12);
    staticMesh.line(a[0], a[1], b[0], b[1], 0.09, col);
    staticMesh.circle(b[0], b[1], 0.07, col, 8);
  }

  // ---------------------------------------------------------------- the paint vats (raised on stands, so
  // she walks under them) and their spouts
  const vats = new Float64Array(18);
  const spouts = new Float64Array(12);
  const vatFills: Float32Array[] = [];
  const stride = sys.stride;
  const vb = V.height, vw = V.half, vd = V.depth;
  vatAngles.forEach((va, k) => {
    const f = frameAt(planet, va, base(va) - 0.05);
    // its frame, for counting the paint in it: origin, tangent, up
    vats.set([f.ox, f.oy, f.tx, f.ty, f.ux, f.uy], 6 * k);
    const col = PAINT_COLORS[k];
    const c = hex((col[0] << 16) | (col[1] << 8) | col[2]);
    // legs (render), then the tin: bottom and two walls (solid), a coloured band
    for (const s of [-1, 1]) staticMesh.line(...f.at(s * (vw - 0.05), 0), ...f.at(s * (vw - 0.12), vb), 0.08, woodDark);
    staticMesh.line(...f.at(-vw + 0.1, vb * 0.45), ...f.at(vw - 0.1, vb * 0.45), 0.06, woodDark);
    const tin = hex(0xc4cad6), tinDark = hex(0x7a8296);
    solidBox(ctx, f, -vw - 0.1, vw + 0.1, vb, vb + 0.1, tinDark, staticMesh, 0);
    solidBox(ctx, f, -vw - 0.1, -vw, vb, vb + vd, tin, staticMesh, 0);
    solidBox(ctx, f, vw, vw + 0.1, vb, vb + vd, tin, staticMesh, 0);
    staticMesh.polygon([f.at(-vw - 0.1, vb + vd - 0.22), f.at(vw + 0.1, vb + vd - 0.22), f.at(vw + 0.1, vb + vd - 0.1), f.at(-vw - 0.1, vb + vd - 0.1)], c, 0);
    vatFills.push(boxFill(f, -vw + 0.03, vw - 0.03, vb + 0.12, vb + vd - 0.12, stride, ctx.budget(MATERIALS.budget.paintVat)));
    // a spout on a post that tops the vat up
    const sx = vw * 0.45;
    staticMesh.line(...f.at(vw + 0.35, 0), ...f.at(vw + 0.35, vb + vd + 0.9), 0.08, hex(0x8d97b0));
    staticMesh.line(...f.at(vw + 0.35, vb + vd + 0.85), ...f.at(sx - 0.1, vb + vd + 0.85), 0.1, c);
    const [ex, ey] = f.at(sx - 0.12, vb + vd + 0.72);
    spouts[4 * k] = ex;
    spouts[4 * k + 1] = ey;
    spouts[4 * k + 2] = -f.ux;
    spouts[4 * k + 3] = -f.uy;
  });

  // ---------------------------------------------------------------- the splat canvas on its easel
  {
    const t = A.canvas.angle;
    const f = frameAt(planet, t, base(t));
    // tilted towards the vats (counter-clockwise side): a board leaning back on two legs
    const lean = 0.42;
    const c = Math.cos(lean), s = Math.sin(lean);
    const loc = (x: number, y: number): Pt => f.at(x * c - y * s, x * s + y * c + 0.55);
    const board: Pt[] = [loc(-0.12, 0), loc(0.12, 0), loc(0.12, A.canvas.height), loc(-0.12, A.canvas.height)];
    ctx.physics.surfaceTag = Surface.Wood;
    // (paint hits it and sticks; she walks past it, like the trees' trunks)
    ctx.physics.addPolygon(ctx.physics.ground, board, { friction: 0.9, category: CAT_TREE, mask: CAT_ALL & ~CAT_CHARACTER & ~CAT_PROP });
    ctx.physics.surfaceTag = 0;
    staticMesh.polygon(board, hex(0xfffaf0), 0);
    staticMesh.polygon([loc(0.06, 0), loc(0.12, 0), loc(0.12, A.canvas.height), loc(0.06, A.canvas.height)], hex(0xe8dcc8), 0);
    for (const x of [-0.5, 0.75]) staticMesh.line(...f.at(x, -0.02), ...loc(x > 0 ? 0 : -0.1, A.canvas.height * (x > 0 ? 0.45 : 0.75)), 0.08, woodDark);
    staticMesh.line(...loc(-0.15, 0.02), ...loc(0.35, 0.02), 0.09, woodDark);
  }

  // ---------------------------------------------------------------- the rubber pen (walls with ramps)
  const fP = frameAt(planet, P.angle, base(P.angle));
  {
    ctx.physics.surfaceTag = Surface.Wood;
    for (const side of [-1, 1]) {
      const xe = side * P.half;
      const q: [number, number][] = side > 0
        ? [[xe - 0.12, -0.3], [xe - 0.1, P.wall], [xe + 0.12, P.wall + 0.02], [xe + 1.2, -0.3]]
        : [[xe - 1.2, -0.3], [xe - 0.12, P.wall + 0.02], [xe + 0.1, P.wall], [xe + 0.12, -0.3]];
      const pts = q.map(([x, y]) => f2(x, y));
      ctx.physics.addPolygon(ctx.physics.ground, pts, { friction: 0.8, category: 1 });
      staticMesh.polygon(pts, hex(0xff9a5c), 1);
    }
    ctx.physics.surfaceTag = 0;
    // a soft mat inside
    const mat: Pt[] = [];
    for (let i = 0; i <= 20; i++) {
      const t = P.angle + ((i / 20) * 2 - 1) * (P.half - 0.1) / R;
      mat.push(polar(planet, t, surface(t) + 0.03));
    }
    for (let i = 20; i >= 0; i--) {
      const t = P.angle + ((i / 20) * 2 - 1) * (P.half - 0.1) / R;
      mat.push(polar(planet, t, surface(t) - 0.12));
    }
    for (let i = 0; i < 20; i++) {
      const col = hex(i % 2 ? 0x7fd4ff : 0xa58cff);
      staticMesh.triangle(mat[i], mat[i + 1], mat[41 - i - 1], col, col, col, 0);
      staticMesh.triangle(mat[i], mat[41 - i - 1], mat[41 - i], col, col, col, 0);
    }
  }
  function f2(x: number, y: number): Pt {
    // the pen's frame follows the curve: arc length x at the floor radius
    const rb = base(P.angle);
    return polar(planet, P.angle + x / rb, rb + y);
  }
  // the toys: balls and blocks (elastic, solid groups), dropped in the pen
  const toys: { pts: Float32Array; color: [number, number, number] }[] = [];
  const toyDefs: [number, number, number, number, number][] = [
    // x, y, size, shape (0 ball, 1 block), colour
    [-2.1, 0.9, 0.42, 0, 0xff4d6d],
    [-0.8, 1.0, 0.36, 0, 0x2ec4b6],
    [0.5, 1.2, 0.32, 0, 0xffd23f],
    [1.9, 0.8, 0.4, 1, 0x9b5de5],
    [-0.2, 2.6, 0.3, 1, 0x80ed99],
  ];
  for (const [x, y, size, shape, col] of toyDefs) {
    const [wx, wy] = fP.at(x, y);
    const pts = shape === 0 ? discFill(wx, wy, size, stride * 0.95) : boxFill(frameAt(planet, P.angle + x / R, base(P.angle) + y - size), -size, size, 0, size * 2, stride * 0.95);
    toys.push({ pts, color: [(col >> 16) & 255, (col >> 8) & 255, col & 255] });
  }

  // ---------------------------------------------------------------- the spring hammock and the elastic
  // bridge, side by side: the same span and height, one hangs and stretches, the other keeps its shape
  const fS = frameAt(planet, S.angle, base(S.angle));
  const netPts: number[] = [], netEnds: number[] = [];
  const stripPts: number[] = [], stripEnds: number[] = [];
  const s3 = stride * 1.05;
  const span = S.half, gap = 0.45;
  const strip = (out: number[], ends: number[], x0: number, rows: number) => {
    for (let row = 0; row < rows; row++) {
      for (let x = 0; x <= span + 1e-6; x += s3) {
        const [wx, wy] = fS.at(x0 + x, S.net + row * s3);
        out.push(wx, wy);
        ends.push(x < s3 * 1.5 || x > span - s3 * 1.5 ? 1 : 0);
      }
    }
  };
  strip(netPts, netEnds, -gap - span, 3);
  strip(stripPts, stripEnds, gap, 5);
  // the posts (render only: she walks past them) with brass knobs, the clamps in the strips' colours
  const post = hex(0x8a5a3b);
  for (const [x, col, rows] of [[-gap - span - 0.12, 0xc98a3a, 3], [-gap + 0.12, 0xc98a3a, 3], [gap - 0.12, 0x5a9a4a, 5], [gap + span + 0.12, 0x5a9a4a, 5]] as [number, number, number][]) {
    staticMesh.line(...fS.at(x, -0.05), ...fS.at(x, S.net + 1.0), 0.2, post);
    staticMesh.circle(...fS.at(x, S.net + 1.05), 0.14, hex(0xffd25c), 12, shade(hex(0xffd25c), 0.7));
    staticMesh.polygon([fS.at(x - 0.16, S.net - 0.12), fS.at(x + 0.16, S.net - 0.12), fS.at(x + 0.16, S.net + rows * s3 + 0.05), fS.at(x - 0.16, S.net + rows * s3 + 0.05)], hex(col), 0);
  }
  {
    // the plaque between them: a coil (spring) on the left, a round blob (elastic) on the right
    const board = [fS.at(-0.42, 0.55), fS.at(0.42, 0.55), fS.at(0.42, 1.1), fS.at(-0.42, 1.1)];
    frontMesh.polygon(board, hex(0xfff2d8), 0);
    staticMesh.line(...fS.at(0, -0.05), ...fS.at(0, 0.6), 0.07, post);
    for (let i = 0; i < 6; i++) {
      const a = fS.at(-0.36 + i * 0.05, 0.98), b = fS.at(-0.33 + i * 0.05, 0.68);
      frontMesh.line(a[0], a[1], b[0], b[1], 0.025, hex(0xc98a3a));
    }
    frontMesh.circle(...fS.at(0.2, 0.83), 0.14, hex(0x5ad15a), 14, hex(0x3a8a3a));
    frontMesh.line(...fS.at(0, 0.62), ...fS.at(0, 1.03), 0.02, hex(0x9a6436));
  }
  void mix;

  return {
    planet, table: surfaceTable(surface), vats, vatColors: PAINT_COLORS, vatTarget: vatFills[0].length / 2, spouts,
    penAngle: P.angle, penHalf: P.half / R, springAngle: S.angle,
    fills: {
      vats: vatFills, toys, net: new Float32Array(netPts), netAnchors: netEnds.filter((e) => e).length,
      strip: new Float32Array(stripPts), stripAnchors: stripEnds.filter((e) => e).length,
      netEnds: new Uint8Array(netEnds), stripEnds: new Uint8Array(stripEnds),
    },
  };
}

/** paint's flags: thick (viscous), colour mixing, a little sticky (it clings to the canvas and her boots) */
export function paintFlags(f: { b2_viscousParticle: number; b2_colorMixingParticle: number; b2_adhesiveParticle: number }): number {
  return f.b2_viscousParticle | f.b2_colorMixingParticle | f.b2_adhesiveParticle;
}

/** the initial groups of the atelier system (at load, and again on a reset) */
export function fillAtelier(b2: Box2D, sys: Particles, info: AtelierInfo): (b2ParticleGroupId | null)[] {
  const fl = sys.flags, f = info.fills;
  for (let k = 0; k < 3; k++) {
    sys.createGroup(f.vats[k], { flags: paintFlags(fl), color: info.vatColors[k], material: MAT_PAINT_THICK, canBeEmpty: true });
  }
  const solid = 1; // b2_solidParticleGroup
  const toys: (b2ParticleGroupId | null)[] = [];
  for (const toy of f.toys) {
    toys.push(sys.createGroup(toy.pts, { flags: fl.b2_elasticParticle, groupFlags: solid, color: toy.color, material: MAT_RUBBER, jitter: 4 }));
  }
  // spring net and elastic strip: the end columns become wall particles (anchored) once the pairs and
  // triads exist
  const anchor = (pts: Float32Array, ends: Uint8Array, flags: number, color: [number, number, number], mat: number) => {
    // (a new group's particles are appended at the end of the buffers, in the order given)
    const start = b2.b2ParticleSystem_GetParticleCount(sys.systemId);
    const g = sys.createGroup(pts, { flags, color, material: mat });
    if (!g || b2.b2ParticleSystem_GetParticleCount(sys.systemId) - start !== ends.length) return;
    for (let i = 0; i < ends.length; i++) if (ends[i]) b2.b2ParticleSystem_SetParticleFlags(sys.systemId, start + i, flags | fl.b2_wallParticle);
  };
  anchor(f.net, f.netEnds, fl.b2_springParticle, [214, 140, 60], MAT_SPRING);
  anchor(f.strip, f.stripEnds, fl.b2_elasticParticle, [90, 200, 90], MAT_RUBBER);
  return toys;
}
