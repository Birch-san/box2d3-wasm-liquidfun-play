// Load-time construction of the alchemist's lab planet (behaviour in src/lab.ts):
// - the gold works: a crucible on a burner tips (on demand) liquid gold into a quench tub; the gold
//   freezes into nuggets and the water boils into steam, which rises into a cold glass dome over the
//   basin, condenses and drips back (a water cycle); a cold tap (turned on and off) fills the tub, which
//   starts full of gold nuggets; stray gold respawns from a spout inside the dome;
// - the bog: murky water that bubbles methane, and a torch on a post leaning over it;
// - the mercury dish (steel bolts float on it) and the density column (mercury, water and oil in a glass
//   tank), both in the mercury system (strong surface tension).
// Called from buildLevel; allocation is fine here.
import { MATERIALS } from './labLevel';
import { BodyKind, CAT_TERRAIN, type BodyRec } from '../physics/physics';
import type { Emitter, Particles } from '../physics/particles';
import { MeshBuilder, hex, mix, shade } from '../render/mesh';
import { MAT_GOLD, MAT_MERCURY, MAT_NUGGET, MAT_OIL, MAT_WATER, Surface } from '../physics/materials';
import { wrapAngle, TAU } from '../math';
import type { PlanetInfo } from './build';
import { radialFill, surfaceTable } from './buildWorlds';
import type { Pt } from './geometry';
import { arc, basin, boxFill, frameAt, inset, planetGround, polar, solidBox, type MaterialsContext } from './materialsKit';

export interface LabInfo {
  planet: PlanetInfo;
  table: Float32Array;
  /** the gold works: the crucible's spout (emitter), the burner's flame, the basin's water line */
  crucible: Emitter;
  /** the crucible's pot (kinematic, no shapes: it only tips), its pivot on the stand and upright angle */
  pot: BodyRec;
  potX: number;
  potY: number;
  potAngle: number;
  /** +1 if the pot's local x points towards the tub, -1 if away (the tip turns towards the tub either way) */
  potSide: number;
  /** the spout's lip and pour direction in the pot's frame (x towards the tub, y up) */
  lipX: number;
  lipY: number;
  /** stray gold comes back from here (inside the dome, above the tub) */
  respawn: Emitter;
  burnerX: number;
  burnerY: number;
  /** the basin: centre angle, half angle, radius of the still water line */
  basinAngle: number;
  basinHalf: number;
  waterLevel: number;
  waterTarget: number;
  /** gold kept in play (molten + nuggets: the tub's starting fill): stray gold respawns while there is less */
  goldTarget: number;
  tap: Emitter;
  tapX: number;
  tapY: number;
  /** the cold dome: centre and radius (world), the angular range of its glass (world angles) */
  domeX: number;
  domeY: number;
  domeR: number;
  domeA0: number;
  domeA1: number;
  /** the bog: centre angle, half angle, water line radius, bottom radius; the torch head */
  bogAngle: number;
  bogHalf: number;
  bogLevel: number;
  bogBottom: number;
  torchX: number;
  torchY: number;
  /** the mercury dish and the density column (centre angle, half angle) */
  dishAngle: number;
  dishHalf: number;
  columnAngle: number;
  columnHalf: number;
  bolts: BodyRec[];
  /** initial fills (for the reset): lab system, then the mercury system */
  fills: { quench: Float32Array; bog: Float32Array; mercury: Float32Array; water: Float32Array; oil: Float32Array; dish: Float32Array };
  goldColor: [number, number, number];
}

export function buildLab(ctx: MaterialsContext): LabInfo {
  const { physics, staticMesh, frontMesh } = ctx;
  const L = MATERIALS.lab, G = L.gold, B = L.bog, D = L.dish, C = L.column;
  const R = L.radius;
  const lab = ctx.systems.lab, hg = ctx.systems.mercury;
  const flags = lab.flags;
  const base = (t: number) => R + 0.07 * Math.sin(5 * t + 0.4) + 0.04 * Math.sin(13 * t + 1.3);
  const surface = (theta: number) => {
    const t = wrapAngle(theta);
    let r = base(t);
    r -= G.depth * basin(t, G.angle, G.half, 0.45, R);
    r -= B.depth * basin(t, B.angle, B.half, 0.5, R);
    r -= D.depth * basin(t, D.angle, D.half, 0.4, R);
    return r;
  };
  const planet: PlanetInfo = { name: 'lab', cx: L.x, cy: L.y, radius: R, surface, source: -1 };
  const ring = planetGround(ctx, planet, surface, 360, L.gravity, L.atmosphere, Surface.Glass);

  // ---------------------------------------------------------------- look: dark violet stone with brass
  // rings and constellations, a rim of glass tiles
  const stone = hex(0x2b2140), stoneLit = hex(0x463468), brass = hex(0xd9a441), brassDark = hex(0x8a6424);
  const in1 = inset(planet, ring, 0.7);
  staticMesh.fan(L.x, L.y, in1, shade(stone, 0.55), stoneLit, 1);
  for (const rr of [3.2, 5.6, 7.6]) {
    const pts: Pt[] = [], pts2: Pt[] = [];
    for (let i = 0; i <= 96; i++) {
      pts.push(polar(planet, (i / 96) * TAU, rr));
      pts2.push(polar(planet, (i / 96) * TAU, rr + 0.06));
    }
    staticMesh.band(pts, pts2, brassDark, brass, 0, false);
  }
  // star chart dots and alchemical marks on the core
  for (let k = 0; k < 40; k++) {
    const a = k * 2.399, r = 1 + ((k * 37) % 61) / 61 * 7.8;
    staticMesh.circle(L.x + Math.cos(a) * r, L.y + Math.sin(a) * r, 0.04 + (k % 3) * 0.025, hex(0xe8dcff, 200), 6, undefined, 2);
  }
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU + 0.3, r = 4.4;
    const [x, y] = polar(planet, a, r);
    staticMesh.circle(x, y, 0.42, hex(0x3a2c58), 20, brassDark, 1);
    staticMesh.line(x - 0.25, y, x + 0.25, y, 0.05, brass);
    staticMesh.line(x, y - 0.25, x, y + 0.25, 0.05, brass);
    staticMesh.circle(x, y + 0.12, 0.1, brass, 10);
  }
  const tileColors = [0x3c6e80, 0x6a4f9a, 0x2f8a8a, 0x8a5fb0];
  {
    const a = inset(planet, ring, 0.04), b = inset(planet, ring, 0.34), c = inset(planet, ring, 0.7);
    staticMesh.band(c, b, brassDark, brass, 0, true);
    const per = 3;
    for (let i = 0; i + per <= ring.length; i += per) {
      const j = (i + per) % ring.length;
      const col = hex(tileColors[(i / per) % tileColors.length]);
      staticMesh.polygon([a[i], a[j], b[j], b[i]], col, 0);
      const lerp = (p: Pt, q: Pt, k: number): Pt => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
      staticMesh.polygon([a[i], a[j], lerp(a[j], b[j], 0.25), lerp(a[i], b[i], 0.25)], mix(col, hex(0xffffff), 0.35), 0);
    }
  }

  const stride = lab.stride;
  // ---------------------------------------------------------------- the gold works
  const rbG = base(G.angle);
  const fG = frameAt(planet, G.angle, rbG);
  const goldColor: [number, number, number] = [255, 196, 64];
  const halfG = G.half / R;
  const waterLevel = rbG - 0.28;
  const quench = radialFill(planet, G.angle - halfG, G.angle + halfG, () => waterLevel, stride, ctx.budget(MATERIALS.budget.quench));
  // basin lining (brass lip, dark ceramic inside)
  {
    const lining: Pt[] = [], liningIn: Pt[] = [];
    for (let k = 0; k <= 40; k++) {
      const t = G.angle - halfG * 1.15 + (2.3 * halfG * k) / 40;
      lining.push(polar(planet, t, surface(t) + 0.02));
      liningIn.push(polar(planet, t, surface(t) - 0.28));
    }
    staticMesh.band(liningIn, lining, hex(0x23303a), hex(0x5d7480), 0, false);
  }
  // the crucible's stand and burner (render: she walks past them)
  const cx = -2.7;
  for (const s of [-1, 1]) {
    const a = fG.at(cx + s * 0.42, -0.05), b = fG.at(cx + s * 0.22, 2.1);
    staticMesh.line(a[0], a[1], b[0], b[1], 0.07, hex(0x3a3340));
  }
  staticMesh.polygon([fG.at(cx - 0.3, 1.35), fG.at(cx + 0.3, 1.35), fG.at(cx + 0.18, 1.6), fG.at(cx - 0.18, 1.6)], brassDark, 1);
  staticMesh.polygon([fG.at(cx - 0.55, 2.05), fG.at(cx + 0.55, 2.05), fG.at(cx + 0.55, 2.13), fG.at(cx - 0.55, 2.13)], hex(0x3a3340), 0);
  const burner = fG.at(cx, 1.78);
  // the crucible: a graphite pot upright on the stand, molten gold glowing at its mouth; it is a
  // kinematic body without shapes, pivoting on the stand's top (lab.ts tips it towards the tub)
  // (the body's local y is the planet's up there; local x is the tangent one way or the other: potSide is
  // +1 where it points towards the tub, -1 where the frame is mirrored, and the mesh follows it)
  const pivot = fG.at(cx + 0.05, 2.15);
  const potAngle = Math.atan2(fG.uy, fG.ux) - Math.PI / 2;
  const potSide = Math.cos(potAngle) * fG.tx + Math.sin(potAngle) * fG.ty > 0 ? 1 : -1;
  const pot = physics.addBody({ kind: BodyKind.Kinematic, x: pivot[0], y: pivot[1], angle: potAngle, name: 'crucible', sleep: false });
  {
    const m = new MeshBuilder(), oy = 0.47, k = potSide;
    const p = (pts: number[][]): Pt[] => pts.map(([x, y]) => [x * k, y + oy] as Pt);
    m.polygon(p([[-0.42, 0.42], [-0.36, -0.38], [-0.2, -0.5], [0.2, -0.5], [0.36, -0.38], [0.46, 0.42], [0.62, 0.52], [0.5, 0.56]]), hex(0x3b3a44), 1);
    m.polygon(p([[-0.36, 0.3], [0.42, 0.3], [0.44, 0.42], [-0.42, 0.42]]), hex(0xffc040), 2);
    m.line(-0.45 * k, 0.44 + oy, 0.5 * k, 0.48 + oy, 0.06, hex(0x55545e));
    pot.mesh = m;
  }
  const lipX = 0.62 * potSide, lipY = 0.99;
  const crucible = lab.addEmitter({
    // (about three particles across at ~20 rows a second: denser, they overlap and burst apart)
    x: pivot[0], y: pivot[1], dx: fG.tx, dy: fG.ty, speed: 2.4, rate: 0, width: 0.36, lifetime: 0,
    r: goldColor[0], g: goldColor[1], b: 90, material: MAT_GOLD, flags: flags.b2_viscousParticle | flags.b2_tensileParticle, enabled: true,
  });
  // the cold dome over the basin: a glass bell open at the bottom and on the crucible's side (the pour
  // goes in there), frosted; steam that reaches it condenses
  const domeC = { x: 0.15, y: 1.85 }, domeR = 1.75, a0 = -0.05, a1 = 2.2;
  {
    const outer = arc(fG, domeC.x, domeC.y, domeR + 0.04, a0, a1, 18), innerA = arc(fG, domeC.x, domeC.y, domeR - 0.05, a0, a1, 18);
    for (let i = 0; i < 18; i++) {
      physics.addPolygon(physics.ground, [innerA[i], outer[i], outer[i + 1], innerA[i + 1]], { category: CAT_TERRAIN, friction: 0.3 });
    }
    frontMesh.band(innerA, outer, hex(0xd8f4ff, 150), hex(0xffffff, 210), 0, false);
    const glass = arc(fG, domeC.x, domeC.y, domeR - 0.05, a0, a1, 18), glassIn = arc(fG, domeC.x, domeC.y, domeR - 0.35, a0, a1, 18);
    frontMesh.band(glassIn, glass, hex(0xbfe8ff, 0), hex(0xbfe8ff, 70), 0, false);
    // frost ferns on the glass
    for (let k = 0; k < 9; k++) {
      const a = a0 + (a1 - a0) * (k + 0.5) / 9;
      const p = fG.at(domeC.x + Math.cos(a) * (domeR - 0.08), domeC.y + Math.sin(a) * (domeR - 0.08));
      const q = fG.at(domeC.x + Math.cos(a) * (domeR - 0.32), domeC.y + Math.sin(a) * (domeR - 0.32));
      frontMesh.line(p[0], p[1], q[0], q[1], 0.03, hex(0xffffff, 200));
    }
    // brass cap and the post that holds the bell
    const top = fG.at(domeC.x + Math.cos(1.3) * domeR, domeC.y + Math.sin(1.3) * domeR);
    frontMesh.circle(top[0], top[1], 0.12, brass, 12, brassDark);
    const pe = fG.at(domeC.x + Math.cos(a0) * domeR, domeC.y + Math.sin(a0) * domeR);
    const pb = fG.at(domeC.x + Math.cos(a0) * domeR + 0.1, -0.05);
    staticMesh.line(pe[0], pe[1], pb[0], pb[1], 0.09, brassDark);
  }
  const domeW = fG.at(domeC.x, domeC.y);
  const domeA0 = Math.atan2(fG.ty, fG.tx) + a0, domeA1 = Math.atan2(fG.ty, fG.tx) + a1;
  // the cold tap on the basin's far rim
  const tapAt = fG.at(G.half - 0.3, 0.6);
  staticMesh.line(...fG.at(G.half + 0.45, -0.05), ...fG.at(G.half + 0.45, 0.8), 0.09, hex(0x8d97b0));
  staticMesh.line(...fG.at(G.half + 0.45, 0.75), ...fG.at(G.half - 0.3, 0.75), 0.08, hex(0x8d97b0));
  staticMesh.circle(...fG.at(G.half + 0.45, 0.88), 0.1, hex(0x5ab0ff), 10, hex(0x2a6ad8));
  const tap = lab.addEmitter({
    x: tapAt[0], y: tapAt[1], dx: -fG.ux, dy: -fG.uy, speed: 1.0, rate: 0, width: 0.08,
    lifetime: 0, r: 60, g: 150, b: 255, material: MAT_WATER, flags: flags.b2_waterParticle, enabled: true,
  });
  const tapHandle = fG.at(G.half + 0.45, 0.88);
  // stray gold comes back as nuggets dropping from under the dome's cap
  const spawnAt = fG.at(domeC.x - 0.2, 1.1);
  const respawn = lab.addEmitter({
    x: spawnAt[0], y: spawnAt[1], dx: -fG.ux, dy: -fG.uy, speed: 0.5, rate: 0, width: 0.5,
    lifetime: 0, r: NUGGET_COLOR[0], g: NUGGET_COLOR[1], b: NUGGET_COLOR[2], material: MAT_NUGGET, flags: flags.b2_powderParticle, enabled: true,
  });

  // ---------------------------------------------------------------- the bog and the torch
  const rbB = base(B.angle);
  const fB = frameAt(planet, B.angle, rbB);
  const halfB = B.half / R;
  const bogLevel = rbB - 0.2;
  const bog = radialFill(planet, B.angle - halfB, B.angle + halfB, () => bogLevel, stride, ctx.budget(MATERIALS.budget.bog));
  {
    // peat round the bog, reeds and cattails
    const lining: Pt[] = [], liningIn: Pt[] = [];
    for (let k = 0; k <= 40; k++) {
      const t = B.angle - halfB * 1.2 + (2.4 * halfB * k) / 40;
      lining.push(polar(planet, t, surface(t) + 0.02));
      liningIn.push(polar(planet, t, surface(t) - 0.3));
    }
    staticMesh.band(liningIn, lining, hex(0x2a2416), hex(0x4a3c22), 1, false);
    for (let k = 0; k < 9; k++) {
      const x = (k < 5 ? -B.half - 0.2 - k * 0.12 : B.half - 1.05 + k * 0.1) * (k % 2 ? 1 : 1);
      const h = 0.7 + ((k * 7) % 5) * 0.12;
      const a = fB.at(x, -0.05), b = fB.at(x + 0.08 * (k % 3 - 1), h);
      frontMesh.line(a[0], a[1], b[0], b[1], 0.035, hex(0x5d7a36));
      if (k % 2 === 0) {
        const c = fB.at(x + 0.08 * (k % 3 - 1), h - 0.12);
        frontMesh.line(c[0] - fB.ux * 0.1, c[1] - fB.uy * 0.1, c[0] + fB.ux * 0.1, c[1] + fB.uy * 0.1, 0.075, hex(0x6b4424));
      }
    }
  }
  // the torch: a post beside the bog with its head leaning out over the water (lit by the wand)
  const lean = 1.15;
  const torchBase = fB.at(B.torch, -0.05), torchHead = fB.at(B.torch - lean, 1.9);
  staticMesh.line(torchBase[0], torchBase[1], torchHead[0], torchHead[1], 0.1, hex(0x6b4a2e));
  staticMesh.polygon([fB.at(B.torch - lean - 0.17, 1.78), fB.at(B.torch - lean + 0.15, 1.78), fB.at(B.torch - lean + 0.2, 2.0), fB.at(B.torch - lean - 0.21, 2.0)], brassDark, 1);
  const torch = fB.at(B.torch - lean, 2.1);

  // ---------------------------------------------------------------- the mercury dish
  const rbD = base(D.angle);
  const halfD = D.half / R;
  const dishLevel = rbD - 0.12;
  const dish = radialFill(planet, D.angle - halfD, D.angle + halfD, () => dishLevel, hg.stride, ctx.budget(MATERIALS.budget.dish));
  {
    const lining: Pt[] = [], liningIn: Pt[] = [];
    for (let k = 0; k <= 40; k++) {
      const t = D.angle - halfD * 1.12 + (2.24 * halfD * k) / 40;
      lining.push(polar(planet, t, surface(t) + 0.03));
      liningIn.push(polar(planet, t, surface(t) - 0.22));
    }
    staticMesh.band(liningIn, lining, hex(0x4b5468), hex(0xa9b3c8), 0, false);
  }
  // steel bolts that float on the mercury (lighter than it)
  const bolts: BodyRec[] = [];
  for (let k = 0; k < 2; k++) {
    const [bx, by] = polar(planet, D.angle + (k ? 0.06 : -0.07), dishLevel + 0.5);
    const b = physics.addBody({ kind: BodyKind.Dynamic, x: bx, y: by, name: 'bolt', magnetic: true, angularDamping: 0.5 });
    const hexPts: Pt[] = [];
    for (let i = 0; i < 6; i++) hexPts.push([Math.cos((i / 6) * TAU) * 0.17, Math.sin((i / 6) * TAU) * 0.17]);
    physics.addPolygon(b, hexPts, { density: 1.6, friction: 0.4 });
    const m = new MeshBuilder();
    m.polygon(hexPts, hex(0x9aa3b5), 0);
    m.circle(0, 0, 0.07, hex(0x3a3f4c), 10);
    m.circle(-0.05, 0.06, 0.03, hex(0xffffff, 200), 6);
    b.mesh = m;
    physics.finishBody(b);
    bolts.push(b);
  }

  // ---------------------------------------------------------------- the density column: a glass tank of
  // mercury, water and oil on a brass base
  const rbC = Math.min(surface(C.angle - 0.1), surface(C.angle), surface(C.angle + 0.1));
  const fC = frameAt(planet, C.angle, rbC);
  const hx = C.half;
  solidBox(ctx, fC, -hx - 0.3, hx + 0.3, -0.4, 0.12, brassDark, staticMesh, 1);
  staticMesh.polygon([fC.at(-hx - 0.3, 0.06), fC.at(hx + 0.3, 0.06), fC.at(hx + 0.3, 0.12), fC.at(-hx - 0.3, 0.12)], brass, 0);
  for (const s of [-1, 1]) {
    const x0 = s < 0 ? -hx - 0.12 : hx, x1 = s < 0 ? -hx : hx + 0.12;
    const pts = [fC.at(x0, 0.1), fC.at(x1, 0.1), fC.at(x1, C.height), fC.at(x0, C.height)];
    physics.addPolygon(physics.ground, pts, { category: CAT_TERRAIN, friction: 0.3 });
    frontMesh.polygon(pts, hex(0xd8f4ff, 130), 0);
  }
  staticMesh.polygon([fC.at(-hx, 0.12), fC.at(hx, 0.12), fC.at(hx, C.height), fC.at(-hx, C.height)], hex(0x1a2438, 120), 0);
  // a brass lid with a cork (she lands on it, not in the column)
  solidBox(ctx, fC, -hx - 0.18, hx + 0.18, C.height, C.height + 0.12, brass, frontMesh, 0);
  frontMesh.polygon([fC.at(-0.18, C.height + 0.12), fC.at(0.18, C.height + 0.12), fC.at(0.14, C.height + 0.34), fC.at(-0.14, C.height + 0.34)], hex(0xb07a48), 0);
  // graduation marks
  for (let k = 1; k < 10; k++) {
    const a = fC.at(hx - 0.02, 0.12 + k * 0.3), b = fC.at(hx - 0.18 - (k % 2) * 0.08, 0.12 + k * 0.3);
    frontMesh.line(a[0], a[1], b[0], b[1], 0.025, hex(0xffffff, 170));
  }
  const s2 = hg.stride;
  const mercury = boxFill(fC, -hx + 0.02, hx - 0.02, 0.14, 0.14 + (ctx.budget(MATERIALS.budget.columnMercury) * s2 * s2) / (2 * hx), s2);
  const top1 = 0.14 + mercury.length / 2 * s2 * s2 / (2 * hx) + 0.02;
  const water = boxFill(fC, -hx + 0.02, hx - 0.02, top1, top1 + (ctx.budget(MATERIALS.budget.columnWater) * s2 * s2) / (2 * hx), s2);
  const top2 = top1 + water.length / 2 * s2 * s2 / (2 * hx) + 0.02;
  const oil = boxFill(fC, -hx + 0.02, hx - 0.02, top2, top2 + (ctx.budget(MATERIALS.budget.columnOil) * s2 * s2) / (2 * hx), s2);

  // a few flasks and a shelf as dressing (front: she walks behind them)
  for (const [t, col] of [[0.45, 0x7fffb0], [-0.55, 0xff7fd0], [2.05, 0x7fd0ff], [-1.75, 0xffd07f]] as [number, number][]) {
    const rb = base(t);
    const f = frameAt(planet, t, rb);
    const [x, y] = f.at(0, 0.3);
    frontMesh.circle(x, y, 0.28, hex(0xe0f4ff, 150), 16, hex(0xffffff, 200));
    const [lx, ly] = f.at(0, 0.24);
    frontMesh.circle(lx, ly, 0.2, hex(col, 210), 14);
    frontMesh.line(...f.at(0, 0.5), ...f.at(0, 0.85), 0.12, hex(0xe0f4ff, 170));
    frontMesh.line(...f.at(0, 0.85), ...f.at(0, 0.9), 0.17, brass);
  }

  return {
    planet, table: surfaceTable(surface), crucible, pot, potX: pivot[0], potY: pivot[1], potAngle, potSide, lipX, lipY, respawn,
    burnerX: burner[0], burnerY: burner[1],
    basinAngle: G.angle, basinHalf: halfG, waterLevel, waterTarget: quench.length / 2, goldTarget: quench.length / 2,
    tap, tapX: tapHandle[0], tapY: tapHandle[1], domeX: domeW[0], domeY: domeW[1], domeR, domeA0, domeA1,
    bogAngle: B.angle, bogHalf: halfB, bogLevel, bogBottom: rbB - B.depth, torchX: torch[0], torchY: torch[1],
    dishAngle: D.angle, dishHalf: halfD, columnAngle: C.angle, columnHalf: (hx + 0.1) / rbC, bolts,
    fills: { quench, bog, mercury, water, oil, dish }, goldColor,
  };
}

/** the initial groups of the lab and mercury systems (at load, and again on a reset) */
export function fillLab(lab: Particles, hg: Particles, info: LabInfo): void {
  const f = info.fills, fl = lab.flags;
  // the tub starts full of gold nuggets (dry: the tap fills it with water)
  lab.createGroup(f.quench, { flags: fl.b2_powderParticle, color: NUGGET_COLOR, material: MAT_NUGGET, canBeEmpty: true, jitter: 8 });
  // (murky but not viscous: the methane bubbles must rise through it)
  lab.createGroup(f.bog, { flags: fl.b2_waterParticle, color: [92, 120, 52], material: MAT_WATER, canBeEmpty: true });
  // mercury: very cohesive (tensile, the system's strong surface tension), heavy in the field pass
  hg.createGroup(f.mercury, { flags: fl.b2_tensileParticle, color: MERCURY_COLOR, material: MAT_MERCURY, canBeEmpty: true });
  hg.createGroup(f.dish, { flags: fl.b2_tensileParticle, color: MERCURY_COLOR, material: MAT_MERCURY, canBeEmpty: true });
  hg.createGroup(f.water, { flags: fl.b2_waterParticle, color: [70, 160, 255], material: MAT_WATER, canBeEmpty: true });
  // oil: viscous, light in the field pass (floats on the water as a layer)
  hg.createGroup(f.oil, { flags: fl.b2_viscousParticle, color: OIL_COLOR, material: MAT_OIL, canBeEmpty: true, jitter: 6 });
}

/** solid gold grains (lab.ts freezes molten gold to shades around it; its blue byte stays 30..60) */
export const NUGGET_COLOR: [number, number, number] = [234, 186, 46];
export const MERCURY_COLOR: [number, number, number] = [200, 204, 212];
export const OIL_COLOR: [number, number, number] = [52, 36, 20];
