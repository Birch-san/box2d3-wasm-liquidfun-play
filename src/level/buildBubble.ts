// Load-time construction of the bubble-bath planet: a tiled planetoid with a sunken tub (bath water
// under a layer of foam, both particles of one light system), an in-ground trampoline (a bed of
// kinematic segments over a pit, driven by Bubble), a golden tap that tops the tub up, and rubber
// ducks. Called from buildLevel; allocation is fine here.
import { LEVEL } from './level';
import { radialOutline, weld, type Pt } from './geometry';
import { BodyKind, CAT_TERRAIN, type BodyRec } from '../physics/physics';
import type { Emitter } from '../physics/particles';
import { MeshBuilder, hex, mix, shade } from '../render/mesh';
import { MAT_FOAM, MAT_WATER, Surface, foamFlags } from '../physics/materials';
import { wrapAngle } from '../math';
import type { PlanetInfo } from './build';
import { surfaceTable, type WorldContext } from './buildWorlds';

export interface BubbleInfo {
  planet: PlanetInfo;
  table: Float32Array;
  tubAngle: number;
  tubHalf: number;
  /** radius of the still bath water line, and of the tub's rim top */
  waterLevel: number;
  rimTop: number;
  /** particle counts the tap keeps the tub topped up to */
  waterTarget: number;
  foamTarget: number;
  tapWater: Emitter;
  tapFoam: Emitter;
  /** trampoline: bed segments (kinematic), their arc coordinate, centre angle, rest radius, half length */
  bed: BodyRec[];
  bedU: Float32Array;
  bedHalfLen: number;
  bedAngle: number;
  bedR: number;
  bedHalf: number;
  ducks: BodyRec[];
}

const polar = (p: { cx: number; cy: number }, theta: number, r: number): Pt => [p.cx + Math.cos(theta) * r, p.cy + Math.sin(theta) * r];

export function buildBubble(ctx: WorldContext): BubbleInfo {
  const { physics, staticMesh, frontMesh } = ctx;
  const B = LEVEL.bubble, T = B.tub, Tr = B.trampoline;
  const sys = ctx.systems.bubble;
  const flags = sys.flags;
  const ground = physics.ground;
  const base0 = (t: number) => B.radius + 0.13 * Math.sin(5 * t + 0.7) + 0.07 * Math.sin(11 * t + 2);
  // flush with the trampoline's bed over its length (the ground is level with it at both ends)
  const bedR = base0(Tr.angle);
  const bedArc = (Tr.half + 0.9) / bedR;
  const base = (t: number) => {
    const d = Math.abs(wrapAngle(t - Tr.angle));
    if (d >= bedArc) return base0(t);
    const k = d / bedArc;
    const w = k < 0.6 ? 1 : 1 - ((k - 0.6) / 0.4) * ((k - 0.6) / 0.4) * (3 - 2 * ((k - 0.6) / 0.4));
    return base0(t) + (bedR - base0(t)) * w;
  };
  const tubK = (t: number) => {
    const d = Math.abs(wrapAngle(t - T.angle));
    if (d >= T.half) return 0;
    const k = (d - T.half * 0.55) / (T.half * 0.45);
    return k <= 0 ? 1 : 1 - k * k * (3 - 2 * k);
  };
  const pitK = (t: number) => {
    const a = Math.abs(wrapAngle(t - Tr.angle)) * bedR;
    if (a >= Tr.half) return 0;
    return a > Tr.half - 0.12 ? (Tr.half - a) / 0.12 : 1;
  };
  // the collision outline has the trampoline's pit; the walkable surface (warps, landings, the checks)
  // has the bed over it
  const terrain = (theta: number) => {
    const t = wrapAngle(theta);
    return base(t) - T.depth * tubK(t) - Tr.pit * pitK(t);
  };
  const surface = (theta: number) => {
    const t = wrapAngle(theta);
    return base(t) - T.depth * tubK(t);
  };
  const planet: PlanetInfo = { name: 'bubble', cx: B.x, cy: B.y, radius: B.radius, surface, source: -1 };
  const ring = radialOutline(B.x, B.y, terrain, 420);
  physics.surfaceTag = Surface.Tile;
  physics.addChainLoop(ground, weld(ring, 0.04), { friction: 0.85 });
  physics.surfaceTag = Surface.Unset;
  ctx.debugOutlines.push(ring);
  planet.source = physics.field.add({ x: B.x, y: B.y, radius: B.radius, ...B.gravity });
  ctx.atmospheres.push({ cx: B.x, cy: B.y, radius: B.radius, reach: B.gravity.outer, color: B.atmosphere, swirl: 0 });

  // ---------------------------------------------------------------- look: a soap-bar core under a rim of
  // bathroom tiles (grout band, then two rows of pastel tiles following the surface)
  const soap = hex(0xc9a6e8), soapDark = hex(0x7d5aa6), grout = hex(0xe6e0f0);
  const inset = (pts: Pt[], d: number): Pt[] => pts.map(([x, y]) => {
    const dx = x - B.x, dy = y - B.y, l = Math.hypot(dx, dy);
    return [B.x + (dx / l) * (l - d), B.y + (dy / l) * (l - d)] as Pt;
  });
  const in1 = inset(ring, 0.66);
  staticMesh.fan(B.x, B.y, in1, shade(soapDark, 0.7), soap, 1);
  staticMesh.band(in1, ring, grout, grout, 0, true);
  // swirls of soap on the core
  for (let k = 0; k < 14; k++) {
    const a = k * 2.4 + 0.3, r = 1.5 + (k % 5) * 1.1;
    staticMesh.circle(B.x + Math.cos(a) * r, B.y + Math.sin(a) * r, 0.18 + (k % 3) * 0.12, mix(soap, hex(0xffffff), 0.12), 14, soap, 1);
  }
  const tileColors = [0xffffff, 0xbfe9f5, 0xffd6ea, 0xd5f5d8, 0xfff1c4];
  const rowsIn = [[0.03, 0.31], [0.35, 0.62]];
  const per = 4; // ring segments per tile
  for (let row = 0; row < 2; row++) {
    const a = inset(ring, rowsIn[row][0]), b = inset(ring, rowsIn[row][1]);
    for (let i = 0; i + per < ring.length; i += per) {
      const j = i + per;
      const c = hex(tileColors[(i / per + row * 2) % tileColors.length]);
      // the tile, a little smaller than its cell: the grout shows between tiles
      const shrink = (p: Pt, q: Pt, k: number): Pt => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
      const p0 = shrink(a[i], a[j], 0.05), p1 = shrink(a[j], a[i], 0.05);
      const p2 = shrink(b[j], b[i], 0.05), p3 = shrink(b[i], b[j], 0.05);
      staticMesh.polygon([p0, p1, p2, p3], c, 0);
      // a glossy highlight along the tile's outer edge
      staticMesh.polygon([p0, p1, shrink(p1, p2, 0.2), shrink(p0, p3, 0.2)], mix(c, hex(0xffffff), 0.5), 0);
    }
  }

  // ---------------------------------------------------------------- the tub: a ceramic lining, rims with
  // ramps on the outside (she walks over them into the bath)
  const rb0 = base(T.angle);
  const ceramic = hex(0xf7f9ff), ceramicShade = hex(0xb9c6e6), gold = hex(0xf2c14e);
  {
    const lining: Pt[] = [], liningIn: Pt[] = [];
    for (let k = 0; k <= 48; k++) {
      const t = T.angle - T.half + (2 * T.half * k) / 48;
      const s = surface(t);
      lining.push(polar(planet, t, s + 0.02));
      liningIn.push(polar(planet, t, s - 0.32));
    }
    staticMesh.band(liningIn, lining, ceramicShade, ceramic, 0, false);
    physics.surfaceTag = Surface.Tile;
    for (const side of [-1, 1]) {
      const xe = side * T.half * rb0;
      // (local frame: x arc length at radius rb0, y height above it)
      // inner face steep (towards the bath), a long ramp outside
      const q = side > 0
        ? [xe - 0.28, -0.35, xe - 0.2, T.rim, xe + 0.08, T.rim + 0.04, xe + 1.45, -0.3]
        : [xe - 1.45, -0.3, xe - 0.08, T.rim + 0.04, xe + 0.2, T.rim, xe + 0.28, -0.35];
      const poly: Pt[] = [];
      for (let i = 0; i < q.length; i += 2) poly.push(polar(planet, T.angle + q[i] / rb0, rb0 + q[i + 1]));
      physics.addPolygon(ground, poly, { category: CAT_TERRAIN, friction: 0.7 });
      staticMesh.polygon(poly, ceramic, 0);
      // the rolled lip
      const lipAt = polar(planet, T.angle + (xe - side * 0.08) / rb0, rb0 + T.rim - 0.02);
      frontMesh.circle(lipAt[0], lipAt[1], 0.13, ceramic, 12, ceramicShade);
    }
    physics.surfaceTag = Surface.Unset;
  }
  const floorR = rb0 - T.depth;
  const waterLevel = floorR + 1.05;
  const rimTop = rb0 + T.rim;

  // the golden tap over the far end of the tub (render only), and its two emitters (water, foam)
  const tapT = T.angle + (T.half * rb0 - 0.55) / rb0;
  const ux = Math.cos(tapT), uy = Math.sin(tapT), tx = -uy, ty = ux; // tx: counter-clockwise
  const postBase = polar(planet, tapT + 0.75 / rb0, base(tapT + 0.75 / rb0) - 0.1);
  const top = polar(planet, tapT + 0.75 / rb0, rb0 + 2.4);
  const spout = polar(planet, tapT, rb0 + 2.25);
  frontMesh.line(postBase[0], postBase[1], top[0], top[1], 0.16, gold);
  frontMesh.line(top[0], top[1], spout[0], spout[1], 0.15, gold);
  frontMesh.line(spout[0], spout[1], spout[0] - ux * 0.3, spout[1] - uy * 0.3, 0.13, shade(gold, 0.85));
  frontMesh.circle(top[0] + ux * 0.18, top[1] + uy * 0.18, 0.16, hex(0xff8fb8), 10, hex(0xd9608e));
  frontMesh.circle(top[0], top[1], 0.12, shade(gold, 1.1), 10);
  const ex = spout[0] - ux * 0.45, ey = spout[1] - uy * 0.45;
  const tapWater = sys.addEmitter({
    x: ex, y: ey, dx: -ux * 0.9 - tx * 0.4, dy: -uy * 0.9 - ty * 0.4, speed: 2.2, rate: 0, width: 0.2, lifetime: 0,
    r: 120, g: 190, b: 255, material: MAT_WATER, flags: flags.b2_waterParticle, enabled: true,
  });
  const tapFoam = sys.addEmitter({
    x: ex - tx * 0.2, y: ey - ty * 0.2, dx: -ux * 0.6 - tx * 0.7, dy: -uy * 0.6 - ty * 0.7, speed: 1.6, rate: 0, width: 0.35,
    lifetime: 0, r: 250, g: 246, b: 255, material: MAT_FOAM, flags: foamFlags(flags), enabled: true,
  });

  // bath water, then foam above it to a little over the rim
  const stride = sys.stride;
  const fill = (lo: number, hi: number, max: number): Float32Array => {
    const pts: number[] = [];
    for (let rr = lo + stride * 0.5; rr < hi && pts.length / 2 < max; rr += stride) {
      for (let t = T.angle - T.half; t <= T.angle + T.half && pts.length / 2 < max; t += stride / rr) {
        if (rr < surface(t) + stride * 0.6) continue;
        // keep clear of the rims' inner faces
        if (Math.abs(wrapAngle(t - T.angle)) * rb0 > T.half * rb0 - 0.32 && rr > rb0 - 0.4) continue;
        const q = polar(planet, t, rr);
        pts.push(q[0], q[1]);
      }
    }
    return new Float32Array(pts);
  };
  const water = fill(floorR, waterLevel, ctx.budget(LEVEL.budget.bathWater));
  sys.createGroup(water, { flags: flags.b2_waterParticle, color: [120, 190, 255], material: MAT_WATER, canBeEmpty: true });
  const foam = fill(waterLevel, rimTop + 0.25, ctx.budget(LEVEL.budget.foam));
  sys.createGroup(foam, { flags: foamFlags(flags), color: [250, 246, 255], material: MAT_FOAM, canBeEmpty: true });
  physics.field.bath.set([B.x, B.y, waterLevel, Math.cos(T.half), Math.cos(T.angle), Math.sin(T.angle), 1]);

  // ---------------------------------------------------------------- the trampoline: a pit with padded
  // edges, the springs (drawn) and a bed of kinematic segments (Bubble drives them)
  const n = Tr.segments;
  const bed: BodyRec[] = [];
  const bedU = new Float32Array(n);
  const span = Tr.half + 0.12;
  const segHalf = span / n + 0.05;
  const pitFloor = bedR - Tr.pit;
  // pit walls and floor: darker
  {
    const wallIn: Pt[] = [], wallOut: Pt[] = [];
    for (let k = 0; k <= 30; k++) {
      const t = Tr.angle + ((k / 30) * 2 - 1) * (Tr.half / bedR);
      wallOut.push(polar(planet, t, terrain(t) + 0.01));
      wallIn.push(polar(planet, t, pitFloor - 0.4));
    }
    staticMesh.band(wallIn, wallOut, hex(0x120e22), hex(0x2a2246), 0, false);
  }
  for (let i = 0; i < n; i++) {
    const u = -span + (i + 0.5) * ((2 * span) / n);
    bedU[i] = u;
    const t = Tr.angle + u / bedR;
    const [x, y] = polar(planet, t, bedR - 0.06);
    const seg = physics.addBody({ kind: BodyKind.Kinematic, x, y, angle: t - Math.PI / 2, name: 'trampoline', sleep: false });
    physics.surfaceTag = Surface.Trampoline;
    physics.addBox(seg, segHalf, 0.07, 0, 0, 0, { category: CAT_TERRAIN, friction: 0.9 });
    physics.surfaceTag = Surface.Unset;
    const m = new MeshBuilder();
    m.box(0, -0.01, segHalf + 0.02, 0.075, 0, hex(0x3b4fa8));
    m.box(0, 0.05, segHalf + 0.02, 0.025, 0, hex(0x8fb4ff));
    m.box(0, -0.065, segHalf + 0.02, 0.018, 0, hex(0x24306e));
    if (i % 2 === 0) m.box(0, 0, 0.035, 0.07, 0, hex(0xffffff));
    seg.mesh = m;
    bed.push(seg);
  }
  // padded frame covers at both ends of the pit (front, over the springs), springs under them
  for (const side of [-1, 1]) {
    const x0 = side * (Tr.half + 0.05);
    const pad: Pt[] = [];
    for (const [px, py] of [[x0 - 0.55, 0.02], [x0 + 0.55, 0.02], [x0 + 0.5, 0.2], [x0 - 0.5, 0.2]]) {
      pad.push(polar(planet, Tr.angle + px / bedR, bedR + py));
    }
    frontMesh.polygon(pad, hex(0x4fc3f7));
    frontMesh.polygon(pad.slice(0, 2).concat([polar(planet, Tr.angle + (x0 + 0.5) / bedR, bedR + 0.08), polar(planet, Tr.angle + (x0 - 0.5) / bedR, bedR + 0.08)]),
      hex(0x2e86c1));
    for (let k = 0; k < 4; k++) {
      const xa = x0 - side * (0.15 + k * 0.12), xb = xa - side * 0.06;
      const a = polar(planet, Tr.angle + xa / bedR, bedR - 0.02 + (k % 2) * 0.05), b = polar(planet, Tr.angle + xb / bedR, bedR + 0.03 - (k % 2) * 0.05);
      staticMesh.line(a[0], a[1], b[0], b[1], 0.04, hex(0xc0c8e0));
    }
    // legs of the frame down into the pit
    const la = polar(planet, Tr.angle + (side * (Tr.half - 0.1)) / bedR, bedR - 0.05);
    const lb = polar(planet, Tr.angle + (side * (Tr.half - 0.1)) / bedR, pitFloor);
    staticMesh.line(la[0], la[1], lb[0], lb[1], 0.1, hex(0x8d97b0));
  }

  // ---------------------------------------------------------------- rubber ducks (light: they float on
  // the light bath), and a soap dish beside the tub (render)
  const ducks: BodyRec[] = [];
  for (const off of B.ducks) {
    const t = T.angle + off;
    const [x, y] = polar(planet, t, waterLevel + 0.55);
    const d = physics.addBody({ kind: BodyKind.Dynamic, x, y, angle: t - Math.PI / 2, name: 'duck', magnetic: true, angularDamping: 0.8, linearDamping: 0.3 });
    physics.addCircle(d, 0, 0, 0.3, { density: 0.22, friction: 0.5, restitution: 0.3 });
    physics.addCircle(d, 0.2, 0.26, 0.17, { density: 0.22, friction: 0.5 });
    physics.finishBody(d);
    const m = new MeshBuilder();
    const yellow = hex(0xffd93b), orange = hex(0xff8a2b);
    m.circle(0, 0, 0.32, yellow, 18, shade(yellow, 0.9));
    m.polygon([[-0.3, 0.02], [-0.42, 0.2], [-0.2, 0.12]], shade(yellow, 0.92));
    m.circle(0.2, 0.27, 0.18, yellow, 14);
    m.polygon([[0.33, 0.27], [0.5, 0.22], [0.33, 0.2]], orange);
    m.circle(0.25, 0.32, 0.035, hex(0x222244), 6);
    m.polygon([[-0.15, 0.05], [0.12, 0.05], [0.0, -0.08]], shade(yellow, 0.85));
    d.mesh = m;
    ducks.push(d);
  }
  {
    const st = T.angle - (T.half * rb0 + 1.9) / rb0;
    const sb = base(st);
    const dish: Pt[] = [];
    for (const [px, py] of [[-0.45, 0], [0.45, 0], [0.55, 0.18], [-0.55, 0.18]]) dish.push(polar(planet, st + px / sb, sb + py));
    frontMesh.polygon(dish, hex(0xbfe9f5));
    const bar: Pt[] = [];
    for (const [px, py] of [[-0.3, 0.16], [0.3, 0.16], [0.26, 0.38], [-0.26, 0.38]]) bar.push(polar(planet, st + px / sb, sb + py));
    frontMesh.polygon(bar, hex(0xff9ecf));
    for (let k = 0; k < 4; k++) {
      const b = polar(planet, st + (k - 1.5) * 0.18 / sb, sb + 0.5 + (k % 2) * 0.15);
      frontMesh.circle(b[0], b[1], 0.08 + (k % 2) * 0.04, hex(0xffffff, 140), 10, hex(0xd8f3ff, 200));
    }
  }

  return {
    planet, table: surfaceTable(surface), tubAngle: T.angle, tubHalf: T.half, waterLevel, rimTop,
    waterTarget: water.length / 2, foamTarget: foam.length / 2, tapWater, tapFoam,
    bed, bedU, bedHalfLen: segHalf, bedAngle: Tr.angle, bedR, bedHalf: span, ducks,
  };
}
