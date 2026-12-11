// Builds the level described in level.ts: terrain (static chains and polygons), props (dynamic
// bodies and joints), gravity sources, particle groups and emitters, plus the matching render meshes.
// Runs once at load; allocation is fine here.
import type { b2JointId, b2ParticleGroupId } from 'liquidfun3-wasm';
import { LAUNCH_PADS, LEVEL, type JellyDef, type PlanetName, type RegionName } from './level';
import outlines from './outlines.json';
import { bump, radialOutline, weld, type Pt } from './geometry';
import { BodyKind, CAT_PROP, CAT_TERRAIN, type BodyRec, type Physics } from '../physics/physics';
import type { Particles } from '../physics/particles';
import { MeshBuilder, hex, mix, shade, type RGBA } from '../render/mesh';
import { MAT_GOO, MAT_JELLY0, MAT_PAINT, MAT_SAND, MAT_WATER, Surface } from '../physics/materials';
import { rng, TAU } from '../math';
import { buildVolcano, buildWeather, type VolcanoInfo, type WeatherInfo } from './buildWorlds';
import { buildBubble, type BubbleInfo } from './buildBubble';
import { buildGum, type GumInfo } from './buildGum';
import { buildLab, type LabInfo } from './buildLab';
import { buildAtelier, type AtelierInfo } from './buildAtelier';
import { buildPeak, type PeakInfo } from './buildPeak';
import { buildEast, type EastInfo } from './buildEast';

export interface PlanetInfo {
  name: PlanetName;
  cx: number;
  cy: number;
  /** collision surface radius at an angle */
  surface: (theta: number) => number;
  /** idealised radius (gravity) */
  radius: number;
  source: number;
}

export interface ImageSprite {
  image: 'orange' | 'tomato';
  cx: number;
  cy: number;
  angle: number;
  /** metres per image pixel */
  scale: number;
  /** image pixel that sits at (cx, cy) */
  px: number;
  py: number;
  width: number;
  height: number;
}

export interface Atmosphere {
  cx: number;
  cy: number;
  radius: number;
  reach: number;
  color: readonly [number, number, number];
  swirl: number;
  /** a seasonal half-atmosphere: brightest towards this angle */
  season?: number;
}

export interface OceanInfo {
  cx: number;
  cy: number;
  core: number;
  radius: number;
  beachFrom: number;
  beachTo: number;
}

export interface DamInfo {
  gate: BodyRec;
  closedX: number;
  closedY: number;
  angle: number;
  upx: number;
  upy: number;
  lever: Pt;
  group: b2ParticleGroupId | null;
  fill: Float32Array;
  /** 0 closed, 1 opening, 2 open, 3 closing */
  state: number;
  t: number;
  travel: number;
}

export interface JellyInfo {
  material: number;
  color: RGBA;
  size: number;
  group: b2ParticleGroupId;
  outfit: JellyDef['outfit'];
  place: JellyDef['place'];
  mass: number;
  /** the pina colada (a small dynamic body, disabled until dropped) */
  drink: BodyRec | null;
}

export interface RopeInfo {
  boat: BodyRec;
  links: BodyRec[];
  /** joints post -> links -> boat (index 0 is at the post) */
  joints: b2JointId[];
  bodyA: BodyRec[];
  bodyB: BodyRec[];
  /** world anchor of each joint at creation (x, y) */
  anchors: number[];
  /** top of the mooring post, and where Mizuha stands to untie it */
  post: Pt;
  postBase: Pt;
  /** start transforms of the links then the boat (x, y, cos, sin) */
  rest: Float64Array;
}

export interface Level {
  planets: Record<PlanetName, PlanetInfo>;
  rope: RopeInfo;
  /** revolute joint between two bodies at a world point (the rope's joints, re-created on re-mooring) */
  revolute: (a: BodyRec, b: BodyRec, x: number, y: number) => b2JointId;
  volcano: VolcanoInfo;
  weather: WeatherInfo;
  bubble: BubbleInfo;
  gum: GumInfo;
  /** the materials showcase planets in the west */
  lab: LabInfo;
  atelier: AtelierInfo;
  peak: PeakInfo;
  /** the eastern geography: tunnel and well planets, the rope bridge, soft play (buildEast.ts) */
  east: EastInfo;
  staticMesh: MeshBuilder;
  /** drawn after the bodies (front decorations) */
  frontMesh: MeshBuilder;
  images: ImageSprite[];
  atmospheres: Atmosphere[];
  oceans: OceanInfo[];
  lanterns: BodyRec[];
  wheel: BodyRec;
  boat: BodyRec;
  dam: DamInfo;
  jellies: JellyInfo[];
  mist: Pt;
  escherSource: number;
  outlines: Pt[][];
  paintEmitterCount: number;
  pads: LaunchPad[];
  /** sparkle markers at launch points (stalk tip and the orange below it) */
  launchMarkers: Pt[];
}

export interface LaunchPad {
  /** pad surface centre */
  x: number;
  y: number;
  upx: number;
  upy: number;
  /** launch direction: between local up and the target planet */
  dirx: number;
  diry: number;
  speed: number;
  /** trigger radius around the pad top */
  reach: number;
  to: PlanetName;
  /** spring compression animation (0..1) */
  bounce: number;
}

const C = {
  stone: hex(0xc9a27a), stoneDark: hex(0x8a6a4c), stoneTop: hex(0xe8cfa6),
  escherCore: hex(0x1d2547), escherRim: hex(0x6f7fc0), escherMoss: hex(0x8fe0b8), escherCliff: hex(0x3b4a85),
  oceanCore: hex(0x3e3430), oceanRim: hex(0x7d6a58), sand: hex(0xf0d79c), sandDark: hex(0xc9aa6c),
  moonCore: hex(0x3a3d52), moonRim: hex(0x9da2c2), moonCrater: hex(0x6d7192),
  wood: hex(0x8a5a3b), woodLight: hex(0xb98258), woodDark: hex(0x5c3a25),
  rope: hex(0xdcc58f), metal: hex(0x8d97b0), metalDark: hex(0x4b5470),
  ceramic: hex(0xe9eef7), ceramicDark: hex(0x9fb0cc), honeyPot: hex(0xb5652d),
  lantern: hex(0xffd27a), red: hex(0xe0455a), blue: hex(0x3a6df0), sail: hex(0xf5efe0),
};

/** distance along a ray from the centre to the far side of a polygon (largest hit) */
function rayPolygon(cx: number, cy: number, theta: number, poly: Pt[]): number {
  const dx = Math.cos(theta), dy = Math.sin(theta);
  let best = 0;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    const ex = bx - ax, ey = by - ay;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((ax - cx) * ey - (ay - cy) * ex) / den;
    const u = ((ax - cx) * dy - (ay - cy) * dx) / den;
    if (t > 0 && u >= 0 && u <= 1) best = Math.max(best, t);
  }
  return best;
}

export function buildLevel(physics: Physics, systems: Record<RegionName, Particles>, qualityScale: number): Level {
  const staticMesh = new MeshBuilder();
  const frontMesh = new MeshBuilder();
  const images: ImageSprite[] = [];
  const atmospheres: Atmosphere[] = [];
  const oceans: OceanInfo[] = [];
  const lanterns: BodyRec[] = [];
  const debugOutlines: Pt[][] = [];
  const jellies: JellyInfo[] = [];
  const ground = physics.ground;
  const field = physics.field;
  const flags = systems.hub.flags;
  const b2 = physics.b2;
  const random = rng(1234);
  const budget = (n: number) => Math.max(0, Math.round(n * qualityScale));

  // ----------------------------------------------------------------------------- helpers
  const polar = (p: PlanetInfo, theta: number, r: number): Pt => [p.cx + Math.cos(theta) * r, p.cy + Math.sin(theta) * r];

  /**
   * A quad that follows the planet's curvature: x is arc length along the surface at radius rb,
   * y is height above rb. Extra points along long edges keep it smooth (max 8 for Box2D).
   */
  const arcQuad = (p: PlanetInfo, theta0: number, rb: number, x0: number, x1: number, y0: number, y1: number): Pt[] => {
    const n = Math.max(1, Math.min(3, Math.ceil((x1 - x0) / 1.6)));
    const pts: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      pts.push(polar(p, theta0 + x / rb, rb + y0));
    }
    for (let i = n; i >= 0; i--) {
      const x = x0 + ((x1 - x0) * i) / n;
      pts.push(polar(p, theta0 + x / rb, rb + y1));
    }
    return pts;
  };
  const solidQuad = (p: PlanetInfo, theta0: number, rb: number, x0: number, x1: number, y0: number, y1: number,
    color: RGBA, top?: RGBA, mesh = staticMesh) => {
    const pts = arcQuad(p, theta0, rb, x0, x1, y0, y1);
    physics.addPolygon(ground, pts, { category: CAT_TERRAIN, friction: 0.8 });
    mesh.polygon(pts, color, 1);
    if (top) {
      const band = arcQuad(p, theta0, rb, x0, x1, y1 - 0.12, y1);
      mesh.polygon(band, top, 1);
    }
  };
  /** convex polygon in the curved local frame (x arc length at radius rb, y height above rb) */
  const arcPoly = (p: PlanetInfo, theta0: number, rb: number, pts: number[]): Pt[] => {
    const out: Pt[] = [];
    for (let i = 0; i < pts.length; i += 2) out.push(polar(p, theta0 + pts[i] / rb, rb + pts[i + 1]));
    return out;
  };
  const solidPoly = (p: PlanetInfo, theta0: number, rb: number, pts: number[], color: RGBA) => {
    const q = arcPoly(p, theta0, rb, pts);
    physics.addPolygon(ground, q, { category: CAT_TERRAIN, friction: 0.8 });
    staticMesh.polygon(q, color, 1);
  };
  const minSurface = (p: PlanetInfo, theta0: number, halfArc: number) => {
    let r = Infinity;
    const r0 = p.surface(theta0);
    for (let i = -8; i <= 8; i++) r = Math.min(r, p.surface(theta0 + (i / 8) * (halfArc / r0)));
    return r;
  };
  const revolute = (a: BodyRec, b: BodyRec, x: number, y: number, o: {
    motorTorque?: number; lower?: number; upper?: number; spring?: number; collide?: boolean;
  } = {}) => {
    const def = b2.b2DefaultRevoluteJointDef();
    const base = def.base;
    base.bodyIdA = a.id;
    base.bodyIdB = b.id;
    const la = new Float64Array(2), lb = new Float64Array(2);
    physics.toLocal(a, x, y, la);
    physics.toLocal(b, x, y, lb);
    base.localFrameA.p.x = la[0];
    base.localFrameA.p.y = la[1];
    base.localFrameB.p.x = lb[0];
    base.localFrameB.p.y = lb[1];
    // frames coincide at creation: frame A carries the initial relative rotation (zero joint angle)
    const xa = 4 * a.index, xb = 4 * b.index;
    const rel = Math.atan2(physics.xf[xb + 3], physics.xf[xb + 2]) - Math.atan2(physics.xf[xa + 3], physics.xf[xa + 2]);
    base.localFrameA.q.c = Math.cos(rel);
    base.localFrameA.q.s = Math.sin(rel);
    base.collideConnected = o.collide ?? false;
    if (o.motorTorque) {
      def.enableMotor = true;
      def.maxMotorTorque = o.motorTorque;
      def.motorSpeed = 0;
    }
    if (o.lower !== undefined && o.upper !== undefined) {
      def.enableLimit = true;
      def.lowerAngle = o.lower;
      def.upperAngle = o.upper;
    }
    if (o.spring) {
      def.enableSpring = true;
      def.hertz = o.spring;
      def.dampingRatio = 0.5;
    }
    const id = b2.b2CreateRevoluteJoint(physics.worldId, def);
    def.delete();
    return id;
  };
  const atmosphere = (p: PlanetInfo, reach: number, color: readonly [number, number, number], swirl = 0) =>
    atmospheres.push({ cx: p.cx, cy: p.cy, radius: p.radius, reach, color, swirl });

  // ----------------------------------------------------------------------------- image planets
  /** image pixel -> world for an image planet centred at (x, y), rotated by angle */
  const imageToWorld = (o: (typeof outlines)['orange'], x: number, y: number, s: number, angle: number, px: number, py: number): Pt => {
    const lx = (px - o.circle.cx) * s, ly = -(py - o.circle.cy) * s;
    const c = Math.cos(angle), sn = Math.sin(angle);
    return [x + c * lx - sn * ly, y + sn * lx + c * ly];
  };
  const imagePlanet = (name: 'orange' | 'tomato', d: typeof LEVEL.orange | typeof LEVEL.tomato, cx: number, cy: number): PlanetInfo => {
    const o = outlines[name];
    const s = d.radius / o.circle.r;
    const poly: Pt[] = [];
    for (let i = 0; i < o.points.length; i += 2) poly.push(imageToWorld(o, cx, cy, s, d.angle, o.points[i], o.points[i + 1]));
    const chain = weld(poly, 0.05);
    physics.addChainLoop(ground, chain, { friction: 0.8 });
    debugOutlines.push(chain);
    images.push({ image: name, cx, cy, angle: d.angle, scale: s, px: o.circle.cx, py: o.circle.cy, width: o.width, height: o.height });
    let capsule: { ax: number; ay: number; bx: number; by: number; radius: number; smooth: number } | undefined;
    if ('stalk' in d) {
      const [ax, ay] = imageToWorld(o, cx, cy, s, d.angle, d.stalk.tip[0], d.stalk.tip[1]);
      const [bx, by] = imageToWorld(o, cx, cy, s, d.angle, d.stalk.base[0], d.stalk.base[1]);
      capsule = { ax, ay, bx, by, radius: d.stalk.radius * s, smooth: d.stalk.smooth };
      launchMarkers.push([ax, ay]);
      // a slightly thicker, rounded cap over the last metre and a half of the stalk: the traced tip is
      // thin and ragged; this gives the walk over the tip (the launch point) a smooth end
      const sl = Math.hypot(ax - bx, ay - by), ux = (ax - bx) / sl, uy = (ay - by) / sl;
      const cr = d.stalk.radius * s + 0.06;
      physics.addCapsule(ground, ax - ux * 1.5, ay - uy * 1.5, ax + ux * 0.05, ay + uy * 0.05, cr, { category: CAT_TERRAIN, friction: 0.8 });
      const capM = new MeshBuilder();
      // drawn in the stalk's own colours, so it reads as the stalk's rounded end
      capM.line(ax - ux * 1.5, ay - uy * 1.5, ax + ux * 0.05, ay + uy * 0.05, cr * 2, hex(0x86a84e), 1);
      capM.circle(ax + ux * 0.05, ay + uy * 0.05, cr, hex(0x86a84e), 16, hex(0x6f9140), 1);
      capM.line(ax - ux * 1.4 + uy * cr * 0.45, ay - uy * 1.4 - ux * cr * 0.45, ax + uy * cr * 0.45, ay - ux * cr * 0.45, cr * 0.35, hex(0xa8c46e), 1);
      frontMesh.append(capM);
    }
    const source = field.add({ x: cx, y: cy, radius: d.radius, ...d.gravity, capsule });
    const info: PlanetInfo = {
      name, cx, cy, radius: d.radius, source,
      surface: (theta) => rayPolygon(cx, cy, theta, chain),
    };
    atmosphere(info, d.gravity.outer, d.atmosphere);
    return info;
  };
  const launchMarkers: Pt[] = [];
  const orange = imagePlanet('orange', LEVEL.orange, LEVEL.orange.x, LEVEL.orange.y);
  // the tomato hangs upside down above the orange, its stalk tip a small gap above the orange's surface
  const T = LEVEL.tomato;
  const tomatoOutline = outlines.tomato;
  const tipDist = (tomatoOutline.circle.cy - T.stalk.tip[1]) * (T.radius / tomatoOutline.circle.r);
  const orangeTop = orange.surface(Math.PI / 2);
  const tomato = imagePlanet('tomato', T, LEVEL.orange.x, LEVEL.orange.y + orangeTop + T.stalkGap + tipDist);
  launchMarkers.push([LEVEL.orange.x, LEVEL.orange.y + orangeTop + 0.3]);

  // ----------------------------------------------------------------------------- Escher planet
  const E = LEVEL.escher;
  const escherSurface = (theta: number) => {
    let u = (theta - E.cliffAngle) / TAU;
    u -= Math.floor(u);
    const pool = E.poolDepth * bump(u * TAU, 0.045 * TAU, 0.04 * TAU);
    return E.r0 + (E.r1 - E.r0) * u - pool;
  };
  const escher: PlanetInfo = { name: 'escher', cx: E.x, cy: E.y, radius: E.r0, surface: escherSurface, source: -1 };
  {
    const n = 220;
    const ring: Pt[] = [];
    const inner: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const theta = E.cliffAngle + u * TAU;
      const r = i === n ? E.r1 : escherSurface(theta + (i === 0 ? 1e-6 : 0));
      ring.push(polar(escher, theta, r));
      inner.push(polar(escher, theta, r - 0.45));
    }
    physics.addChainLoop(ground, weld(ring, 0.05), { friction: 0.2 });
    debugOutlines.push(ring);
    // core: fan from the centre, then a mossy rim band; the cliff face gets its own colour
    staticMesh.fan(E.x, E.y, inner, shade(C.escherCore, 0.7), C.escherCliff, 1);
    staticMesh.band(inner, ring, C.escherRim, C.escherMoss, 1, false);
    // a few "Penrose" bricks on the core
    for (let k = 0; k < 18; k++) {
      const t = E.cliffAngle + (k + 0.5) * (TAU / 18);
      const r = escherSurface(t) - 1.6;
      const q = [polar(escher, t - 0.08, r - 0.9), polar(escher, t + 0.08, r - 0.9), polar(escher, t + 0.08, r), polar(escher, t - 0.08, r)] as Pt[];
      staticMesh.polygon(q, mix(C.escherCliff, C.escherCore, 0.4 + 0.2 * (k % 2)), 1);
    }
    // the idealised radius is the top of the ramp: field heights (and so which planet dominates when
    // two are close) are measured from the outermost surface, not from the core
    escher.source = field.add({ x: E.x, y: E.y, radius: E.r1, ...E.gravity });
    atmosphere(escher, E.gravity.outer + 1, E.atmosphere, 1);

    // water: a polar grid band along the ramp, sized to the budget
    const want = budget(LEVEL.budget.escher);
    const stride = systems.escher.stride;
    const length = TAU * (E.r0 + E.r1) * 0.5;
    const depth = Math.min(2.6, (want * stride * stride) / (length * 0.9));
    const pts: number[] = [];
    for (let rr = stride * 0.7; rr < depth && pts.length / 2 < want; rr += stride) {
      for (let theta = E.cliffAngle + 0.25; theta < E.cliffAngle + TAU - 0.12 && pts.length / 2 < want;) {
        const r = escherSurface(theta) + rr;
        const pt = polar(escher, theta, r);
        pts.push(pt[0], pt[1]);
        theta += stride / r;
      }
    }
    systems.escher.createGroup(new Float32Array(pts), {
      flags: flags.b2_waterParticle | flags.b2_viscousParticle, color: [40, 130, 255], material: MAT_WATER,
    });

    // the water wheel, a dynamic body on a revolute joint, just past the cliff
    const W = E.wheel;
    const wt = E.cliffAngle + W.u * TAU;
    const [wx, wy] = polar(escher, wt, escherSurface(wt) + W.height);
    const wheel = physics.addBody({ kind: BodyKind.Dynamic, x: wx, y: wy, name: 'wheel', angularDamping: 0.3, sleep: false });
    const mesh = new MeshBuilder();
    physics.addCircle(wheel, 0, 0, 0.4, { density: 2, category: CAT_PROP });
    for (let k = 0; k < W.paddles; k++) {
      const a = (k / W.paddles) * TAU;
      const c = Math.cos(a), s = Math.sin(a);
      const mid = W.radius * 0.55;
      physics.addBox(wheel, W.radius * 0.45, 0.09, c * mid, s * mid, a, { density: 1.5, friction: 0.3, category: CAT_PROP });
      mesh.box(c * mid, s * mid, W.radius * 0.45, 0.09, a, k % 2 ? C.woodLight : C.wood);
      mesh.box(c * W.radius * 0.97, s * W.radius * 0.97, 0.07, 0.32, a, C.woodDark);
    }
    // rim ring (render only)
    for (let k = 0; k < 32; k++) {
      const a0 = (k / 32) * TAU, a1 = ((k + 1) / 32) * TAU;
      mesh.line(Math.cos(a0) * W.radius * 0.8, Math.sin(a0) * W.radius * 0.8, Math.cos(a1) * W.radius * 0.8,
        Math.sin(a1) * W.radius * 0.8, 0.08, C.woodDark);
    }
    mesh.circle(0, 0, 0.42, C.metal, 16, C.metalDark);
    mesh.circle(0, 0, 0.14, C.metalDark, 10);
    wheel.mesh = mesh;
    physics.finishBody(wheel);
    wheel.gravity = false;
    revolute(ground, wheel, wx, wy, { motorTorque: 0.4 });
    // axle support: a stone pillar from the ground up to the hub, drawn in front
    const baseR = escherSurface(wt) - 0.5;
    const axleR = Math.hypot(wx - E.x, wy - E.y);
    frontMesh.polygon([polar(escher, wt - 0.018, baseR), polar(escher, wt + 0.018, baseR),
      polar(escher, wt + 0.006, axleR), polar(escher, wt - 0.006, axleR)], shade(C.escherRim, 0.8));
    levelWheel = wheel;
    mistPoint = polar(escher, E.cliffAngle + 0.06 * TAU, escherSurface(E.cliffAngle + 0.05 * TAU) + 0.6);
  }

  // ----------------------------------------------------------------------------- ocean planet + beach
  const O = LEVEL.ocean;
  const oceanSurface = (theta: number) => {
    const t = Math.atan2(Math.sin(theta), Math.cos(theta));
    let r = O.core + 0.25 * Math.sin(3 * t) + 0.15 * Math.sin(7 * t + 1);
    // plateau with a steep side towards the boat and a long beach slope on the other side
    const P = O.plateau;
    if (t >= P.from - 0.16 && t <= O.beach.to) {
      let h: number;
      if (t < P.from) h = Math.sin(((t - (P.from - 0.16)) / 0.16) * (Math.PI / 2));
      else if (t <= P.to) h = 1;
      else {
        const k = (t - P.to) / (O.beach.to - P.to);
        h = 1 - k * k * (3 - 2 * k);
      }
      r = r + (P.radius - r) * h;
    }
    // a reef on the far side, under the sea arch (the arch's rock is its own chain, above the water)
    r += 1.0 * bump(t, Math.PI, 0.24);
    return r;
  };
  const ocean: PlanetInfo = { name: 'ocean', cx: O.x, cy: O.y, radius: O.core, surface: oceanSurface, source: -1 };
  {
    const ring = radialOutline(O.x, O.y, oceanSurface, 260);
    physics.addChainLoop(ground, weld(ring, 0.05), { friction: 0.9 });
    debugOutlines.push(ring);
    const inner = ring.map(([x, y]) => {
      const dx = x - O.x, dy = y - O.y, d = Math.hypot(dx, dy);
      return [O.x + (dx / d) * (d - 0.7), O.y + (dy / d) * (d - 0.7)] as Pt;
    });
    staticMesh.fan(O.x, O.y, inner, shade(C.oceanCore, 0.6), C.oceanCore, 1);
    // rim: sand coloured above the water line, wet rock below
    const rimInner: RGBA[] = [], rimOuter: RGBA[] = [];
    for (const [x, y] of ring) {
      const d = Math.hypot(x - O.x, y - O.y);
      const dry = Math.max(0, Math.min(1, (d - O.oceanRadius + 0.3) / 0.6));
      rimInner.push(mix(C.oceanRim, C.sandDark, dry * 0.7));
      rimOuter.push(mix(shade(C.oceanRim, 1.1), C.sand, dry));
    }
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      staticMesh.triangle(inner[i], ring[i], ring[j], rimInner[i], rimOuter[i], rimOuter[j], 1);
      staticMesh.triangle(inner[i], ring[j], inner[j], rimInner[i], rimOuter[j], rimInner[j], 1);
    }
    ocean.source = field.add({
      // idealised radius = the sea surface (the island tops are only a little above it)
      x: O.x, y: O.y, radius: O.oceanRadius, ...O.gravity, ocean: O.oceanRadius,
      surfAmp: O.surf.amp, surfAngle: O.surf.angle, surfHalf: O.surf.half, surfPeriod: O.surf.period,
    });
    physics.oceans.push({ cx: O.x, cy: O.y, radius: O.oceanRadius, density: 1.6 });
    oceans.push({ cx: O.x, cy: O.y, core: O.core - 0.4, radius: O.oceanRadius, beachFrom: O.plateau.to, beachTo: O.beach.to });
    atmosphere(ocean, O.gravity.outer, O.atmosphere);

    // sand: a dune on the beach slope (powder grains, a little viscous so slopes hold)
    const sandPts: number[] = [];
    const sandWant = budget(LEVEL.budget.beachSand);
    const stride = systems.ocean.stride;
    for (let theta = O.sand.from; theta < O.sand.to; theta += 0.004) {
      const surf = oceanSurface(theta);
      const k = (theta - O.sand.from) / (O.sand.to - O.sand.from);
      const thick = 0.35 + 1.5 * Math.sin(k * Math.PI) * (0.7 + 0.3 * Math.sin(k * 9));
      for (let rr = stride * 0.6; rr < thick; rr += stride) {
        const pt = polar(ocean, theta, surf + rr);
        sandPts.push(pt[0], pt[1]);
      }
    }
    // thin the grid uniformly to the budget
    const sandAll = new Float32Array(sandPts);
    const total = sandAll.length / 2;
    const keep = Math.min(total, sandWant);
    const sand = new Float32Array(keep * 2);
    for (let i = 0; i < keep; i++) {
      const j = Math.floor((i * total) / keep);
      sand[2 * i] = sandAll[2 * j];
      sand[2 * i + 1] = sandAll[2 * j + 1];
    }
    systems.ocean.createGroup(sand, {
      flags: flags.b2_powderParticle | flags.b2_viscousParticle, color: [232, 200, 140], material: MAT_SAND, jitter: 28,
    });

    // surf: particle water floating on the analytic ocean near the beach, pushed up the slope in waves
    const surfPts: number[] = [];
    const surfWant = budget(LEVEL.budget.surf);
    for (let rr = O.oceanRadius - 0.5; rr < O.oceanRadius + 0.35 && surfPts.length / 2 < surfWant; rr += stride) {
      for (let theta = O.sand.to - 0.02; theta < O.surf.angle + O.surf.half && surfPts.length / 2 < surfWant; theta += stride / rr) {
        if (rr < oceanSurface(theta) + 0.1) continue;
        const pt = polar(ocean, theta, rr);
        surfPts.push(pt[0], pt[1]);
      }
    }
    systems.ocean.createGroup(new Float32Array(surfPts), {
      flags: flags.b2_waterParticle, color: [60, 175, 230], material: MAT_WATER,
    });

    // beach chair + parasol (static props a jelly can sit in)
    {
      const ct = O.chair.angle;
      const rb = oceanSurface(ct) - 0.05;
      const chairPts = (pts: number[]) => {
        const out: Pt[] = [];
        for (let i = 0; i < pts.length; i += 2) out.push(polar(ocean, ct + pts[i] / rb, rb + pts[i + 1]));
        return out;
      };
      const seat = chairPts([-0.75, 0.45, 0.45, 0.45, 0.45, 0.55, -0.75, 0.55]);
      const lip = chairPts([-0.8, 0.45, -0.68, 0.45, -0.68, 0.75, -0.8, 0.72]);
      const back = chairPts([0.4, 0.5, 0.55, 0.5, 1.05, 1.35, 0.92, 1.38]);
      const legs = [chairPts([-0.65, -0.1, -0.55, -0.1, -0.55, 0.45, -0.65, 0.45]), chairPts([0.3, -0.1, 0.4, -0.1, 0.4, 0.52, 0.3, 0.52])];
      physics.surfaceTag = Surface.Wood;
      for (const q of [seat, back, lip]) physics.addPolygon(ground, q, { category: CAT_TERRAIN, friction: 0.9 });
      physics.surfaceTag = Surface.Unset;
      staticMesh.polygon(lip, hex(0xd94f4f));
      for (const q of legs) frontMesh.polygon(q, C.woodDark);
      staticMesh.polygon(seat, hex(0xff6b6b));
      staticMesh.polygon(back, hex(0xff6b6b));
      // stripes on the fabric
      for (let k = 0; k < 4; k++) {
        const x0 = -0.7 + k * 0.32;
        staticMesh.polygon(chairPts([x0, 0.44, x0 + 0.14, 0.445, x0 + 0.14, 0.555, x0, 0.55]), hex(0xffffff));
      }
      staticMesh.polygon(chairPts([0.6, 0.62, 0.72, 0.62, 0.99, 1.2, 0.87, 1.2]), hex(0xffffff));
      // parasol
      const pt2 = O.parasol.angle;
      const prb = oceanSurface(pt2) - 0.2;
      const pole = (x: number, y: number): Pt => polar(ocean, pt2 + x / prb, prb + y);
      staticMesh.polygon([pole(-0.04, 0), pole(0.04, 0), pole(0.04, 2.9), pole(-0.04, 2.9)], hex(0xf5efe0));
      const canopy: Pt[] = [];
      for (let k = 0; k <= 12; k++) {
        const u = k / 12 * 2 - 1;
        canopy.push(pole(u * 1.5, 2.95 - 0.35 * u * u));
      }
      canopy.push(pole(0, 3.4));
      for (let k = 0; k < 12; k++) {
        frontMesh.triangle(canopy[k], canopy[k + 1], canopy[13], k % 2 ? hex(0x3ad1c4) : hex(0xfff3e0));
      }
    }

    // jelly characters: square elastic particle groups (solid so they don't merge)
    O.jellies.forEach((j, k) => {
      const surf = j.place === 'sea' ? O.oceanRadius - j.size * 0.3
        : j.place === 'chair' ? oceanSurface(j.angle) + 0.6 : oceanSurface(j.angle) + 0.08;
      const h = j.size / 2;
      const rc = surf + h + 0.02;
      const corner = 0.12 * j.size;
      const sq: Pt[] = [];
      for (let i = 0; i < 4; i++) {
        // rounded square in the local (tangent, up) frame
        const cxs = i === 0 || i === 3 ? -1 : 1, cys = i < 2 ? -1 : 1;
        for (let q = 0; q <= 3; q++) {
          const ang = Math.atan2(cys, cxs) - Math.PI / 4 + (q / 3) * (Math.PI / 2);
          const lx = cxs * (h - corner) + Math.cos(ang) * corner, ly = cys * (h - corner) + Math.sin(ang) * corner;
          sq.push([lx, ly]);
        }
      }
      const ux = Math.cos(j.angle), uy = Math.sin(j.angle);
      const cxw = O.x + ux * rc, cyw = O.y + uy * rc;
      const world: Pt[] = sq.map(([lx, ly]) => [cxw - uy * lx + ux * ly, cyw + ux * lx + uy * ly]);
      const pts = systems.ocean.fillPolygon(world, 2000, 0.95);
      const c = hex(j.color);
      const groupId = systems.ocean.createGroup(pts, {
        flags: flags.b2_elasticParticle, groupFlags: b2.b2ParticleGroupFlag.b2_solidParticleGroup,
        color: [c[0], c[1], c[2]], material: MAT_JELLY0 + k, strength: 1,
      });
      let drink: BodyRec | null = null;
      if (j.place === 'chair') {
        drink = physics.addBody({ kind: BodyKind.Dynamic, x: cxw, y: cyw, name: 'drink', magnetic: true });
        physics.addBox(drink, 0.1, 0.18, 0, 0, 0, { density: 0.8, friction: 0.6 });
        physics.finishBody(drink);
        b2.b2Body_Disable(drink.id);
        physics.refreshBody(drink);
      }
      jellies.push({
        material: MAT_JELLY0 + k, color: c, size: j.size, group: groupId!, outfit: j.outfit, place: j.place,
        mass: groupId ? b2.b2ParticleGroup_GetMass(groupId) : 1, drink,
      });
    });

    // mooring post on the plateau edge, boat + rope
    const postT = O.post.angle;
    const postBase = oceanSurface(postT);
    physics.surfaceTag = Surface.Wood;
    solidQuad(ocean, postT, postBase - 0.6, -0.18, 0.18, 0, 2.2, C.wood, C.woodLight);
    physics.surfaceTag = Surface.Unset;
    const [postX, postY] = polar(ocean, postT, postBase - 0.6 + 2.0);

    const boatT = O.boat.angle;
    const [bx, by] = polar(ocean, boatT, O.oceanRadius + 0.25);
    const boatAngle = boatT - Math.PI / 2;
    const boat = physics.addBody({ kind: BodyKind.Dynamic, x: bx, y: by, angle: boatAngle, name: 'boat', angularDamping: 0.6, linearDamping: 0.1, magnetic: true });
    const hull: Pt[] = [[-1.9, 0.35], [-1.35, -0.45], [1.35, -0.45], [1.95, 0.4], [0, 0.1]];
    // shallow draft hull; the mast and sail are drawn only (they would catch on the sea arch)
    physics.addPolygon(boat, [[-1.9, 0.35], [-1.35, -0.38], [1.35, -0.38], [1.95, 0.4]], { density: 0.45, friction: 0.9, buoyant: true });
    const bm = new MeshBuilder();
    bm.polygon([[-1.9, 0.35], [-1.35, -0.45], [1.35, -0.45], [1.95, 0.4]], C.wood);
    bm.polygon([[-1.85, 0.35], [1.92, 0.4], [1.88, 0.22], [-1.8, 0.2]], C.woodLight);
    bm.line(-1.5, -0.12, 1.6, -0.1, 0.06, C.woodDark);
    bm.box(0.2, 1.4, 0.06, 1.15, 0, C.woodDark);
    bm.polygon([[0.3, 2.45], [0.3, 0.6], [1.6, 0.65]], C.sail);
    bm.polygon([[0.1, 2.3], [0.1, 0.7], [-1.0, 0.72]], shade(C.sail, 0.9));
    bm.polygon([[0.2, 2.75], [0.2, 2.5], [0.75, 2.62]], C.red);
    void hull;
    boat.mesh = bm;
    physics.finishBody(boat);
    levelBoat = boat;

    // rope: a chain of capsule links on revolute joints from the post to the bow
    const bowX = bx + Math.cos(boatAngle) * 1.8 - Math.sin(boatAngle) * 0.3;
    const bowY = by + Math.sin(boatAngle) * 1.8 + Math.cos(boatAngle) * 0.3;
    const links = 9;
    let prev = ground;
    let px = postX, py = postY;
    const rope: RopeInfo = { boat, links: [], joints: [], bodyA: [], bodyB: [], anchors: [], post: [postX, postY], postBase: polar(ocean, postT, postBase + 0.2), rest: new Float64Array(0) };
    for (let i = 0; i < links; i++) {
      const t0 = i / links, t1 = (i + 1) / links;
      // a slight sag
      const sag = (t: number) => -0.9 * Math.sin(t * Math.PI);
      const ux = Math.cos(postT), uy = Math.sin(postT);
      const ax = postX + (bowX - postX) * t0 + ux * sag(t0), ay = postY + (bowY - postY) * t0 + uy * sag(t0);
      const cx2 = postX + (bowX - postX) * t1 + ux * sag(t1), cy2 = postY + (bowY - postY) * t1 + uy * sag(t1);
      const mx = (ax + cx2) / 2, my = (ay + cy2) / 2;
      const half = Math.hypot(cx2 - ax, cy2 - ay) / 2;
      const ang = Math.atan2(cy2 - ay, cx2 - ax);
      const link = physics.addBody({ kind: BodyKind.Dynamic, x: mx, y: my, angle: ang, name: 'rope', linearDamping: 0.2, angularDamping: 0.4 });
      physics.addCapsule(link, -half + 0.05, 0, half - 0.05, 0, 0.06, { density: 0.8, buoyant: true, category: CAT_PROP, mask: CAT_TERRAIN });
      const lm = new MeshBuilder();
      lm.line(-half - 0.03, 0, half + 0.03, 0, 0.13, C.rope);
      lm.line(-half, 0.02, half, 0.02, 0.04, shade(C.rope, 1.15));
      link.mesh = lm;
      physics.finishBody(link);
      rope.joints.push(revolute(prev, link, px, py));
      rope.bodyA.push(prev);
      rope.bodyB.push(link);
      rope.anchors.push(px, py);
      rope.links.push(link);
      prev = link;
      px = cx2;
      py = cy2;
    }
    rope.joints.push(revolute(prev, boat, px, py));
    rope.bodyA.push(prev);
    rope.bodyB.push(boat);
    rope.anchors.push(px, py);
    // where everything was at the start (re-mooring puts it back)
    const rest: number[] = [];
    for (const rec of [...rope.links, boat]) {
      const o = 4 * rec.index;
      rest.push(physics.xf[o], physics.xf[o + 1], physics.xf[o + 2], physics.xf[o + 3]);
    }
    rope.rest = new Float64Array(rest);
    level.rope = rope;
    level.revolute = (a: BodyRec, b: BodyRec, x: number, y: number) => revolute(a, b, x, y);

    // the sea arch over the reef: a rock high enough for the boat (with Mizuha aboard) to pass under,
    // on legs drawn behind the water (they are scenery: the sea runs between them)
    {
      const half = 0.21, under = O.oceanRadius + 2.35;
      const top = (u: number) => under + 0.55 + 1.25 * Math.cos(u * Math.PI / 2) ** 1.5;
      const pts: Pt[] = [];
      const n = 16;
      for (let i = 0; i <= n; i++) {
        const u = (i / n) * 2 - 1;
        pts.push(polar(ocean, Math.PI + u * half, under + 0.15 * (1 - u * u)));
      }
      for (let i = n; i >= 0; i--) {
        const u = (i / n) * 2 - 1;
        pts.push(polar(ocean, Math.PI + u * half * 0.97, top(u)));
      }
      // counter-clockwise for a chain that collides on the outside
      const ccw = pts.slice().reverse();
      let area = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        area += a[0] * b[1] - b[0] * a[1];
      }
      physics.addChainLoop(ground, weld(area > 0 ? pts : ccw, 0.05), { friction: 0.85 });
      debugOutlines.push(pts);
      // legs (render only, behind the water)
      for (const side of [-1, 1]) {
        const leg: Pt[] = [];
        const t0 = Math.PI + side * half * 0.62, t1 = Math.PI + side * half * 1.02;
        leg.push(polar(ocean, t0, O.core + 0.3), polar(ocean, t1, O.core + 0.3), polar(ocean, t1, under + 0.6), polar(ocean, t0 - side * 0.05, under + 0.1));
        staticMesh.polygon(leg, shade(C.oceanRim, 0.62), 1);
      }
      staticMesh.polygon(pts, C.oceanRim, 1);
      // grass and a little palm on top
      const crest: Pt[] = [];
      for (let i = 0; i <= n; i++) {
        const u = (i / n) * 2 - 1;
        crest.push(polar(ocean, Math.PI + u * half * 0.95, top(u) + 0.02));
      }
      for (let i = n; i >= 0; i--) {
        const u = (i / n) * 2 - 1;
        crest.push(polar(ocean, Math.PI + u * half * 0.95, top(u) - 0.18));
      }
      staticMesh.polygon(crest, C.sand, 1);
      const [tx0, ty0] = polar(ocean, Math.PI + 0.03, top(0.15) - 0.05);
      const [tx1, ty1] = polar(ocean, Math.PI + 0.06, top(0.15) + 1.9);
      frontMesh.line(tx0, ty0, tx1, ty1, 0.14, C.woodLight);
      for (let k = 0; k < 6; k++) {
        const a = Math.PI + (k / 5 - 0.5) * 2.6;
        const ux = Math.cos(a), uy = Math.sin(a);
        frontMesh.polygon([[tx1, ty1], [tx1 + ux * 0.9 - uy * 0.12, ty1 + uy * 0.9 + ux * 0.12], [tx1 + ux * 1.1, ty1 + uy * 1.1 - 0.25]].map(([x, y]) => [x, y] as Pt), hex(0x4fb04a));
      }
    }

    // floating crates
    for (const ct of O.crates) {
      const [cx, cy] = polar(ocean, ct, O.oceanRadius + 0.6);
      const crate = physics.addBody({ kind: BodyKind.Dynamic, x: cx, y: cy, angle: ct + random(), name: 'crate', magnetic: true });
      const hs = 0.42 + random() * 0.15;
      physics.addBox(crate, hs, hs, 0, 0, 0, { density: 0.55, friction: 0.6, buoyant: true });
      const cm = new MeshBuilder();
      cm.box(0, 0, hs, hs, 0, C.woodDark);
      cm.box(0, 0, hs - 0.07, hs - 0.07, 0, C.woodLight);
      cm.line(-hs + 0.1, -hs + 0.1, hs - 0.1, hs - 0.1, 0.1, C.wood);
      cm.line(-hs + 0.07, 0, hs - 0.07, 0, 0.06, C.wood);
      crate.mesh = cm;
      physics.finishBody(crate);
    }
  }

  // ----------------------------------------------------------------------------- dam moon
  const D = LEVEL.dam;
  const damSurface = (theta: number) => D.radius + 0.18 * Math.sin(5 * theta + 0.5) + 0.12 * Math.sin(11 * theta);
  const dam: PlanetInfo = { name: 'dam', cx: D.x, cy: D.y, radius: D.radius, surface: damSurface, source: -1 };
  let damInfo: DamInfo;
  {
    const ring = radialOutline(D.x, D.y, damSurface, 120);
    physics.addChainLoop(ground, weld(ring, 0.05), { friction: 0.8 });
    debugOutlines.push(ring);
    const inner = ring.map(([x, y]) => [D.x + (x - D.x) * 0.9, D.y + (y - D.y) * 0.9] as Pt);
    staticMesh.fan(D.x, D.y, inner, shade(C.moonCore, 0.7), C.moonCore, 1);
    staticMesh.band(inner, ring, C.moonCore, C.moonRim, 1);
    for (let k = 0; k < 7; k++) {
      const a = random() * TAU, r = random() * 3.5, cr = 0.4 + random() * 0.7;
      staticMesh.circle(D.x + Math.cos(a) * r, D.y + Math.sin(a) * r, cr, shade(C.moonCrater, 0.8), 14, C.moonCrater, 1);
    }
    dam.source = field.add({ x: D.x, y: D.y, radius: D.radius, ...D.gravity });
    atmosphere(dam, D.gravity.outer, D.atmosphere);

    // reservoir: floor and back wall are static, the front wall is a kinematic sluice gate
    const t0 = D.angle;
    const halfW = D.width / 2;
    const rb = minSurface(dam, t0, halfW + D.wall + 1) - 0.25;
    physics.surfaceTag = Surface.Rock;
    solidQuad(dam, t0, rb, -halfW - D.wall, halfW + D.wall + 0.2, -0.6, 0.35, C.stoneDark, C.stoneTop);
    solidQuad(dam, t0, rb, -halfW - D.wall, -halfW, 0.35, D.height, C.stone, C.stoneTop);
    // gate
    const gateArc = halfW + D.wall / 2 + 0.02;
    const gateTheta = t0 + gateArc / rb;
    const gateR = rb + 0.35 + (D.height - 0.35) / 2;
    const [gx, gy] = polar(dam, gateTheta, gateR);
    const gateAngle = gateTheta - Math.PI / 2;
    const gate = physics.addBody({ kind: BodyKind.Kinematic, x: gx, y: gy, angle: gateAngle, name: 'gate' });
    const gh = (D.height - 0.35) / 2;
    physics.addBox(gate, D.wall / 2, gh, 0, 0, 0, { category: CAT_TERRAIN, friction: 0.5 });
    const gm = new MeshBuilder();
    gm.box(0, 0, D.wall / 2, gh, 0, C.metalDark);
    gm.box(0, 0, D.wall / 2 - 0.07, gh - 0.07, 0, C.metal);
    for (let k = -2; k <= 2; k++) gm.box(0, k * gh * 0.38, D.wall / 2 - 0.04, 0.04, 0, C.metalDark);
    gate.mesh = gm;
    // sluice frame: the gate slides up between two rails (drawn in front)
    for (const side of [-1, 1]) {
      const x = gateArc + side * (D.wall / 2 + 0.09);
      frontMesh.polygon(arcQuad(dam, t0, rb, x - 0.08, x + 0.08, 0.35, 2 * D.height + 0.2), C.woodDark);
    }
    frontMesh.polygon(arcQuad(dam, t0, rb, gateArc - D.wall / 2 - 0.3, gateArc + D.wall / 2 + 0.3, 2 * D.height + 0.1, 2 * D.height + 0.4), C.wood);
    // lever beside the gate
    const leverTheta = t0 + (halfW + D.wall + 1.6) / rb;
    const lever = polar(dam, leverTheta, damSurface(leverTheta) + 0.9);
    physics.surfaceTag = Surface.Metal;
    solidQuad(dam, leverTheta, damSurface(leverTheta) - 0.4, -0.25, 0.25, 0, 0.55, C.metalDark, C.metal);
    physics.surfaceTag = Surface.Unset;
    // water
    const box = arcQuad(dam, t0, rb, -halfW + 0.05, halfW - 0.05, 0.4, D.height - 0.25);
    const fill = systems.dam.fillPolygon(box, budget(LEVEL.budget.dam));
    const group = systems.dam.createGroup(fill, { flags: flags.b2_waterParticle, color: [30, 110, 255], material: MAT_WATER, canBeEmpty: true });
    damInfo = {
      gate, closedX: gx, closedY: gy, angle: gateAngle, upx: Math.cos(gateTheta), upy: Math.sin(gateTheta),
      lever, group, fill, state: 0, t: 0, travel: D.height - 0.2,
    };
  }

  // ----------------------------------------------------------------------------- orange features
  {
    const F = LEVEL.orange;
    // stairs up to a platform with a lantern arch, then down again (pogo joint stair climbing)
    const st = F.stairsAngle;
    const steps = 7, stepW = 0.7, stepH = 0.23, platW = 3.4;
    const totalHalf = steps * stepW + platW / 2;
    const surfR = orange.surface(st);
    // risers are spread evenly from the actual surface at each outer end up to the platform
    const outerL = orange.surface(st - (totalHalf - stepW / 2) / surfR);
    const outerR = orange.surface(st + (totalHalf - stepW / 2) / surfR);
    const rb = Math.min(outerL, outerR);
    const platH = Math.max(outerL, outerR) - rb + (steps + 1) * stepH;
    physics.surfaceTag = Surface.Rock;
    for (const [side, outer] of [[-1, outerL], [1, outerR]] as const) {
      const riser = (platH - (outer - rb)) / (steps + 1);
      for (let i = 0; i < steps; i++) {
        const h = outer - rb + (i + 1) * riser;
        const xa = -totalHalf + i * stepW, xb = xa + stepW + 0.02;
        const x0 = side < 0 ? xa : -xb, x1 = side < 0 ? xb : -xa;
        solidQuad(orange, st, rb, x0, x1, -1.6, h, mix(C.stoneDark, C.stone, i / steps), C.stoneTop);
      }
    }
    solidQuad(orange, st, rb, -platW / 2 - 0.01, platW / 2 + 0.01, -1.6, platH, C.stone, C.stoneTop);
    // arch: two posts and a beam
    const postH = platH + 3.4;
    // (render only, so the witch can walk through under the lanterns)
    for (const sx of [-1, 1]) {
      staticMesh.polygon(arcQuad(orange, st, rb, sx * platW / 2 - 0.16 - sx * 0.25, sx * platW / 2 + 0.16 - sx * 0.25, platH - 0.05, postH), C.woodDark, 1);
    }
    staticMesh.polygon(arcQuad(orange, st, rb, -platW / 2 - 0.2, platW / 2 + 0.2, postH, postH + 0.28), C.wood, 1);
    // hanging lanterns: short chains of links on revolute joints
    for (const sx of [-0.7, 0.7]) {
      const theta = st + sx / (rb + postH);
      let prev = ground;
      let r = rb + postH;
      const linkLen = 0.38;
      for (let i = 0; i < 3; i++) {
        const [ax, ay] = polar(orange, theta, r);
        const [lx, ly] = polar(orange, theta, r - linkLen / 2);
        const link = physics.addBody({ kind: BodyKind.Dynamic, x: lx, y: ly, angle: theta, name: 'chain', angularDamping: 0.2 });
        physics.addCapsule(link, -linkLen / 2 + 0.06, 0, linkLen / 2 - 0.06, 0, 0.05, { density: 1, category: CAT_PROP, mask: CAT_PROP });
        const lm = new MeshBuilder();
        lm.line(-linkLen / 2, 0, linkLen / 2, 0, 0.07, C.metalDark);
        link.mesh = lm;
        physics.finishBody(link);
        revolute(prev, link, ax, ay);
        prev = link;
        r -= linkLen;
      }
      const [ax, ay] = polar(orange, theta, r);
      const [lx, ly] = polar(orange, theta, r - 0.35);
      const lantern = physics.addBody({ kind: BodyKind.Dynamic, x: lx, y: ly, angle: theta - Math.PI / 2, name: 'lantern', angularDamping: 0.3, magnetic: true });
      physics.addPolygon(lantern, [[-0.22, -0.3], [0.22, -0.3], [0.28, 0.18], [-0.28, 0.18]], { density: 0.6, category: CAT_PROP });
      const lm = new MeshBuilder();
      lm.polygon([[-0.22, -0.3], [0.22, -0.3], [0.28, 0.18], [-0.28, 0.18]], C.metalDark);
      lm.polygon([[-0.17, -0.24], [0.17, -0.24], [0.21, 0.12], [-0.21, 0.12]], C.lantern, 2);
      lm.polygon([[-0.3, 0.18], [0.3, 0.18], [0.12, 0.36], [-0.12, 0.36]], C.metalDark);
      lantern.mesh = lm;
      physics.finishBody(lantern);
      revolute(prev, lantern, ax, ay);
      lanterns.push(lantern);
    }

    // paint basin: two dyed faucets meet and mix (colour mixing particles, finite lifetime)
    const pt = F.paintAngle;
    const halfB = 2.3, wallH = 0.85;
    const prb = minSurface(orange, pt, halfB + 2.5) - 0.15;
    physics.surfaceTag = Surface.Tile;
    solidQuad(orange, pt, prb, -halfB - 0.35, halfB + 0.35, -0.9, 0.15, C.ceramicDark, C.ceramic);
    // walls with ramps on the outside, so the witch can walk over (and through the paint)
    solidPoly(orange, pt, prb, [-halfB - 2.1, -0.6, -halfB + 1.0, -0.6, -halfB + 1.0, 0.15, -halfB, wallH, -halfB - 0.35, wallH], C.ceramic);
    solidPoly(orange, pt, prb, [halfB - 1.0, -0.6, halfB + 2.1, -0.6, halfB + 0.35, wallH, halfB, wallH, halfB - 1.0, 0.15], C.ceramic);
    let paintEmitters = 0;
    for (const sx of [-1, 1]) {
      // spout post with a pipe pointing into the basin
      // (render only: the witch walks through the posts)
      const postX = sx * (halfB + 1.0);
      staticMesh.polygon(arcQuad(orange, pt, prb, postX - 0.12, postX + 0.12, -0.5, 4.2), C.metalDark, 1);
      const pipeX0 = postX, pipeX1 = sx * (halfB - 0.6);
      const pipe = arcQuad(orange, pt, prb, Math.min(pipeX0, pipeX1), Math.max(pipeX0, pipeX1), 3.9, 4.2);
      staticMesh.polygon(pipe, sx < 0 ? C.red : C.blue, 1);
      const theta = pt + (pipeX1 - sx * 0.1) / prb;
      const [ex, ey] = polar(orange, theta, prb + 3.75);
      const ux = Math.cos(theta), uy = Math.sin(theta);
      // tangent direction pointing towards the basin centre
      const tx = -uy * -sx, ty = ux * -sx;
      const dirx = tx * 0.35 - ux * 0.94, diry = ty * 0.35 - uy * 0.94;
      const color = sx < 0 ? [235, 50, 70] : [40, 90, 255];
      systems.hub.addEmitter({
        x: ex, y: ey, dx: dirx, dy: diry, speed: 3, rate: LEVEL.budget.paintRate * Math.min(1, qualityScale + 0.2),
        width: 0.22, lifetime: LEVEL.budget.paintLifetime, r: color[0], g: color[1], b: color[2],
        material: MAT_PAINT, flags: flags.b2_colorMixingParticle | flags.b2_waterParticle, enabled: true,
      });
      paintEmitters++;
    }

    // honey pot: viscous particles in a low crater
    const ht = F.honeyAngle;
    const hrb = minSurface(orange, ht, 4.5) - 0.15;
    solidQuad(orange, ht, hrb, -2.9, 2.9, -0.9, 0.1, shade(C.honeyPot, 0.7), C.honeyPot);
    solidPoly(orange, ht, hrb, [-4.4, -0.6, -1.6, -0.6, -1.6, 0.1, -2.5, 0.75, -2.8, 0.75], C.honeyPot);
    solidPoly(orange, ht, hrb, [1.6, -0.6, 4.4, -0.6, 2.8, 0.75, 2.5, 0.75, 1.6, 0.1], C.honeyPot);
    physics.surfaceTag = Surface.Unset;
    const honeyBox = arcQuad(orange, ht, hrb, -2.45, 2.45, 0.17, 0.95);
    systems.hub.createGroup(systems.hub.fillPolygon(honeyBox, budget(LEVEL.budget.honey)), {
      flags: flags.b2_viscousParticle | flags.b2_tensileParticle, color: [255, 170, 30], material: MAT_GOO,
    });

    // see-saw (on the tomato, out of the way of laps around the orange): a plank on a revolute joint
    const sst = LEVEL.tomato.seesawAngle;
    const srb = minSurface(tomato, sst, 3) - 0.2;
    physics.surfaceTag = Surface.Rock;
    solidQuad(tomato, sst, srb, -0.3, 0.3, -0.5, 0.55, C.stoneDark, C.stone);
    physics.surfaceTag = Surface.Wood;
    const [sx2, sy2] = polar(tomato, sst, srb + 0.7);
    const plank = physics.addBody({ kind: BodyKind.Dynamic, x: sx2, y: sy2, angle: sst - Math.PI / 2, name: 'seesaw', angularDamping: 0.2 });
    physics.addBox(plank, 2.8, 0.12, 0, 0, 0, { density: 1.0, friction: 0.9 });
    physics.surfaceTag = Surface.Unset;
    const pm = new MeshBuilder();
    pm.box(0, 0, 2.8, 0.12, 0, C.woodLight);
    pm.box(0, -0.06, 2.8, 0.05, 0, C.wood);
    plank.mesh = pm;
    physics.finishBody(plank);
    revolute(ground, plank, sx2, sy2, { lower: -0.25, upper: 0.25 });
    const ball = physics.addBody({ kind: BodyKind.Dynamic, x: sx2 + Math.cos(sst) * 1.2 - Math.sin(sst) * -2.0, y: sy2 + Math.sin(sst) * 1.2 + Math.cos(sst) * -2.0, name: 'ball', magnetic: true });
    physics.addCircle(ball, 0, 0, 0.38, { density: 0.4, restitution: 0.3, friction: 0.6, rollingResistance: 0.05 });
    const ballMesh = new MeshBuilder();
    ballMesh.circle(0, 0, 0.38, hex(0x5ad1ff), 20, hex(0x2a7bd8));
    ballMesh.box(0, 0, 0.38, 0.06, 0, hex(0xffffff));
    ball.mesh = ballMesh;
    physics.finishBody(ball);

    level.paintEmitterCount = paintEmitters;
  }

  // ----------------------------------------------------------------------------- ember and seasons planets
  const worldCtx = {
    physics, systems: { volcano: systems.volcano, weather: systems.weather, bubble: systems.bubble, gum: systems.gum }, staticMesh, frontMesh, atmospheres,
    debugOutlines, budget, qualityScale,
  };
  const volcanoInfo = buildVolcano(worldCtx);
  const weatherInfo = buildWeather(worldCtx);
  const bubbleInfo = buildBubble(worldCtx);
  const gumInfo = buildGum(worldCtx);
  level.gum = gumInfo;
  level.volcano = volcanoInfo;
  level.weather = weatherInfo;
  level.bubble = bubbleInfo;
  // the materials showcase in the west (their particle groups are created by src/lab.ts, atelier.ts, peak.ts)
  const matCtx = { ...worldCtx, systems: { lab: systems.lab, mercury: systems.mercury, atelier: systems.atelier, peak: systems.peak } };
  level.lab = buildLab(matCtx);
  level.atelier = buildAtelier(matCtx);
  level.peak = buildPeak(matCtx);
  const eastInfo = buildEast({
    physics, systems: { bore: systems.bore, ell: systems.ell, softplay: systems.softplay }, staticMesh, frontMesh, atmospheres,
    debugOutlines, budget, revolute: (a, b, x, y) => revolute(a, b, x, y),
  });
  level.east = eastInfo;

  // ----------------------------------------------------------------------------- launch pads
  const planets: Record<PlanetName, PlanetInfo> = {
    orange, tomato, escher, ocean, dam, volcano: volcanoInfo.planet, weather: weatherInfo.planet, bubble: bubbleInfo.planet, gum: gumInfo.planet,
    lab: level.lab.planet, atelier: level.atelier.planet, peak: level.peak.planet,
    bore: eastInfo.bore.planet, ell: eastInfo.ell.planet, softplay: eastInfo.softplay.planet,
  };
  const pads: LaunchPad[] = [];
  for (const def of LAUNCH_PADS) {
    const p = planets[def.planet];
    const rb = minSurface(p, def.angle, 1.0) - 0.15;
    const ux = Math.cos(def.angle), uy = Math.sin(def.angle);
    // a springboard: base plate, a zig-zag spring and a glowing top plate (render only; it is a trigger)
    staticMesh.polygon(arcQuad(p, def.angle, rb, -0.75, 0.75, -0.3, 0.18), C.metalDark, 1);
    for (let k = 0; k < 4; k++) {
      const y0 = 0.18 + k * 0.1, y1 = y0 + 0.1;
      const xa = k % 2 ? -0.45 : 0.45;
      const a = polar(p, def.angle + xa / rb, rb + y0), b = polar(p, def.angle - xa / rb, rb + y1);
      staticMesh.line(a[0], a[1], b[0], b[1], 0.07, C.metal);
    }
    staticMesh.polygon(arcQuad(p, def.angle, rb, -0.7, 0.7, 0.58, 0.7), hex(0xff5fa2), 2);
    const top = polar(p, def.angle, rb + 0.7);
    const target = planets[def.to];
    let dx = target.cx - top[0], dy = target.cy - top[1];
    const dl = Math.hypot(dx, dy);
    dx = dx / dl + ux * 0.6;
    dy = dy / dl + uy * 0.6;
    const l2 = Math.hypot(dx, dy);
    pads.push({ x: top[0], y: top[1], upx: ux, upy: uy, dirx: dx / l2, diry: dy / l2, speed: def.speed ?? 18, reach: def.reach ?? 1.2, to: def.to, bounce: 0 });
  }
  level.pads = pads;
  level.launchMarkers = launchMarkers;
  level.planets = planets;
  level.staticMesh = staticMesh;
  level.frontMesh = frontMesh;
  level.images = images;
  level.atmospheres = atmospheres;
  level.oceans = oceans;
  level.lanterns = lanterns;
  level.wheel = levelWheel!;
  level.boat = levelBoat!;
  level.dam = damInfo;
  level.jellies = jellies;
  level.mist = mistPoint;
  level.escherSource = escher.source;
  level.outlines = debugOutlines;
  return level as Level;
}

// set while building (keeps buildLevel readable)
let levelWheel: BodyRec | null = null;
let levelBoat: BodyRec | null = null;
let mistPoint: Pt = [0, 0];
const level: Partial<Level> = {};
