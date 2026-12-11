// Load-time construction of the two newer planets: the ember planet (lava lake, vent, spring, meteor
// pool) and the seasons planet (two tree characters, hollows for the rain, fruit pools, clouds).
// Called from buildLevel; allocation is fine here.
import { LEVEL } from './level';
import { bump, radialOutline, weld, type Pt } from './geometry';
import { BodyKind, CAT_ALL, CAT_CHARACTER, CAT_PROP, CAT_TREE, type BodyRec, type Physics } from '../physics/physics';
import type { Emitter, Particles } from '../physics/particles';
import { MeshBuilder, hex, mix, shade, type RGBA } from '../render/mesh';
import { MAT_GOO, MAT_LAVA, MAT_MUD, MAT_RAIN, MAT_WATER, mudFlags } from '../physics/materials';
import { rng, TAU } from '../math';
import type { Atmosphere, PlanetInfo } from './build';

/** surface radius sampled over the angle (-pi..pi): lookups without calling a closure per particle */
export const SURFACE_TABLE = 1024;

export function surfaceTable(surface: (theta: number) => number): Float32Array {
  const t = new Float32Array(SURFACE_TABLE + 1);
  for (let i = 0; i <= SURFACE_TABLE; i++) t[i] = surface(-Math.PI + (i / SURFACE_TABLE) * TAU);
  return t;
}

export interface VolcanoInfo {
  planet: PlanetInfo;
  table: Float32Array;
  vent: Emitter;
  spring: Emitter;
  lakeAngle: number;
  lakeHalf: number;
  /** radius of the lava surface when the lake is full */
  lavaLevel: number;
  /** the lake's lava particle count when full (the vent tops it up to this) */
  lavaTarget: number;
  lavaColor: [number, number, number];
  /** warm glows around the lake and the vent */
  glows: Pt[];
  meteors: BodyRec[];
  meteorSizes: number[];
}

export interface TreeInfo {
  name: string;
  /** angle on the planet */
  theta: number;
  /** canopy centre */
  cx: number;
  cy: number;
  /** local up and tangent (counter-clockwise) at the tree */
  upx: number;
  upy: number;
  tx: number;
  ty: number;
  canopyR: number;
  /** the canopy body (kinematic, shaken when the tree inhales or is bumped) */
  canopy: BodyRec;
  /** fruit hanging points (world) */
  hang: Pt[];
  /** where the trunk meets the ground */
  baseX: number;
  baseY: number;
}

export interface WeatherInfo {
  planet: PlanetInfo;
  table: Float32Array;
  spring: TreeInfo;
  autumn: TreeInfo;
  apples: BodyRec[];
  chestnuts: BodyRec[];
  rain: Emitter[];
  /** cloud angles (they drift round the planet) */
  clouds: Float64Array;
  sap: Emitter;
  /** angles of the leaf piles by the autumn tree */
  piles: number[];
  /** the mud wallow: centre angle, half width (rad), radius of its brim */
  mudAngle: number;
  mudHalf: number;
  mudLevel: number;
}

export interface WorldContext {
  physics: Physics;
  systems: { volcano: Particles; weather: Particles; bubble: Particles; gum: Particles };
  staticMesh: MeshBuilder;
  frontMesh: MeshBuilder;
  atmospheres: Atmosphere[];
  debugOutlines: Pt[][];
  budget: (n: number) => number;
  qualityScale: number;
}

const polar = (p: { cx: number; cy: number }, theta: number, r: number): Pt => [p.cx + Math.cos(theta) * r, p.cy + Math.sin(theta) * r];

/** fill between the surface and radius `top` over an angle range with a particle grid (world x, y) */
export function radialFill(p: PlanetInfo, from: number, to: number, top: (t: number) => number, stride: number, max: number): Float32Array {
  const pts: number[] = [];
  for (let rr = top(from) - stride * 0.5; rr > 0 && pts.length / 2 < max; rr -= stride) {
    let any = false;
    for (let t = from; t <= to && pts.length / 2 < max; t += stride / rr) {
      const s = p.surface(t);
      if (rr < s + stride * 0.6 || rr > top(t)) continue;
      const q = polar(p, t, rr);
      pts.push(q[0], q[1]);
      any = true;
    }
    if (!any && rr < p.radius - 4) break;
  }
  return new Float32Array(pts);
}

// ------------------------------------------------------------------------------------------- volcano
export function buildVolcano(ctx: WorldContext): VolcanoInfo {
  const { physics, staticMesh, frontMesh } = ctx;
  const V = LEVEL.volcano;
  const lava = ctx.systems.volcano;
  const flags = lava.flags;
  const ground = physics.ground;
  const random = rng(V.meteors.seed);
  const L = V.lake, K = V.cone;
  const basin = (t: number) => {
    let d = Math.atan2(Math.sin(t - L.angle), Math.cos(t - L.angle));
    d = Math.abs(d);
    if (d >= L.half) return 0;
    // flat bottom, sloped banks
    const k = (d - L.half * 0.55) / (L.half * 0.45);
    return k <= 0 ? 1 : 1 - k * k * (3 - 2 * k);
  };
  const surface = (theta: number) => {
    const t = Math.atan2(Math.sin(theta), Math.cos(theta));
    let r = V.radius + 0.28 * Math.sin(4 * t + 0.3) + 0.14 * Math.sin(9 * t + 1.0) + 0.06 * Math.sin(17 * t);
    r -= L.depth * basin(t);
    // vent cone with a crater on top
    r += K.height * bump(t, K.angle, K.half) - 0.55 * bump(t, K.angle, 0.06);
    // the rocks the spring comes out of
    r += 1.1 * bump(t, V.spring.angle, 0.2);
    return r;
  };
  const planet: PlanetInfo = { name: 'volcano', cx: V.x, cy: V.y, radius: V.radius, surface, source: -1 };
  const ring = radialOutline(V.x, V.y, surface, 300);
  physics.addChainLoop(ground, weld(ring, 0.05), { friction: 0.8 });
  ctx.debugOutlines.push(ring);
  // basalt core with glowing fissures, a dark crust band
  const core = hex(0x2a1d1f), rim = hex(0x5a3a33), crust = hex(0x3b2724), ember = hex(0xff6a2a);
  const inner = ring.map(([x, y]) => {
    const dx = x - V.x, dy = y - V.y, d = Math.hypot(dx, dy);
    return [V.x + (dx / d) * (d - 0.8), V.y + (dy / d) * (d - 0.8)] as Pt;
  });
  staticMesh.fan(V.x, V.y, inner, shade(core, 0.6), core, 1);
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const t = Math.atan2(ring[i][1] - V.y, ring[i][0] - V.x);
    const hot = Math.max(basin(t), bump(t, K.angle, K.half * 0.5));
    const ci = mix(crust, shade(ember, 0.55), hot * 0.6), co = mix(rim, hex(0x8a4a30), hot);
    staticMesh.triangle(inner[i], ring[i], ring[j], ci, co, co, 1);
    staticMesh.triangle(inner[i], ring[j], inner[j], ci, co, ci, 1);
  }
  // fissures on the core (glow kind)
  for (let k = 0; k < 9; k++) {
    const a = random() * TAU, r0 = 2 + random() * 4;
    let x = V.x + Math.cos(a) * r0, y = V.y + Math.sin(a) * r0;
    for (let s = 0; s < 4; s++) {
      const b = a + (random() - 0.5) * 1.6;
      const nx = x + Math.cos(b) * 0.7, ny = y + Math.sin(b) * 0.7;
      staticMesh.line(x, y, nx, ny, 0.07, hex(0xff7a30, 200), 2);
      x = nx;
      y = ny;
    }
  }
  // boulders
  for (let k = 0; k < 7; k++) {
    const t = random() * TAU;
    if (basin(t) > 0 || bump(t, K.angle, K.half) > 0.1 || Math.abs(Math.atan2(Math.sin(t - 2.36), Math.cos(t - 2.36))) < 0.25) continue;
    const r = surface(t) - 0.15, s = 0.35 + random() * 0.4;
    const [bx, by] = polar(planet, t, r + s * 0.5);
    staticMesh.circle(bx, by, s, shade(rim, 0.8), 9, rim, 1);
  }
  planet.source = physics.field.add({ x: V.x, y: V.y, radius: V.radius, ...V.gravity });
  ctx.atmospheres.push({ cx: V.x, cy: V.y, radius: V.radius, reach: V.gravity.outer, color: V.atmosphere, swirl: 0 });

  // lava lake
  const stride = lava.stride * 1.05;
  const lavaLevel = V.radius - 0.3;
  const want = ctx.budget(LEVEL.budget.lava);
  const fill = radialFill(planet, L.angle - L.half, L.angle + L.half, () => lavaLevel, stride, want);
  const lavaColor: [number, number, number] = [255, 96, 24];
  lava.createGroup(fill, {
    flags: flags.b2_viscousParticle | flags.b2_tensileParticle, color: lavaColor, material: MAT_LAVA, canBeEmpty: true,
  });
  const lavaTarget = fill.length / 2;

  // the vent: lava wells out of the crater and runs down the cone's flank into the lake
  const ventT = K.angle - 0.015;
  const [vx, vy] = polar(planet, ventT, surface(ventT) + 0.35);
  const vu = [Math.cos(ventT), Math.sin(ventT)], vt = [Math.sin(ventT), -Math.cos(ventT)]; // towards the lake
  const vent = lava.addEmitter({
    x: vx, y: vy, dx: vu[0] * 0.8 + vt[0] * 0.6, dy: vu[1] * 0.8 + vt[1] * 0.6, speed: 2.2, rate: 0, width: 0.3,
    lifetime: 0, r: lavaColor[0], g: lavaColor[1], b: lavaColor[2], material: MAT_LAVA,
    flags: flags.b2_viscousParticle | flags.b2_tensileParticle, enabled: true,
  });
  // the spring: water runs from the rocks across the lake into the lava
  const sT = V.spring.angle + 0.12;
  const [sx, sy] = polar(planet, sT, surface(sT) + 0.3);
  const su = [Math.cos(sT), Math.sin(sT)], st = [-Math.sin(sT), Math.cos(sT)]; // towards the lake (counter-clockwise)
  const spring = lava.addEmitter({
    x: sx, y: sy, dx: st[0] * 0.9 + su[0] * 0.2, dy: st[1] * 0.9 + su[1] * 0.2, speed: 2.4,
    rate: LEVEL.budget.lavaStream, width: 0.18, lifetime: 9, r: 70, g: 170, b: 255, material: MAT_WATER,
    flags: flags.b2_waterParticle, enabled: true,
  });
  // a little pool basin of rock where the spring rises (render) and the stream's channel
  frontMesh.circle(sx - su[0] * 0.15, sy - su[1] * 0.15, 0.32, hex(0x6a4a3a), 12, hex(0x4a3028));
  const glows: Pt[] = [];
  for (let k = -2; k <= 2; k++) glows.push(polar(planet, L.angle + (k / 2) * L.half * 0.7, lavaLevel + 0.4));
  glows.push(polar(planet, ventT, surface(ventT) + 0.6));

  // meteors: a fixed pool of small dynamic bodies, disabled until the shower spawns them
  const meteors: BodyRec[] = [];
  const meteorSizes: number[] = [];
  const n = Math.max(6, Math.round(V.meteors.count * Math.min(1, 0.4 + ctx.qualityScale * 0.6)));
  for (let k = 0; k < n; k++) {
    const size = V.meteors.size[0] + (V.meteors.size[1] - V.meteors.size[0]) * random();
    const m = physics.addBody({ kind: BodyKind.Dynamic, x: V.x + 30 + k, y: V.y + 30, name: 'meteor', bullet: true, magnetic: true, angularDamping: 0.4 });
    physics.addCircle(m, 0, 0, size, { density: 2.2, friction: 0.7, restitution: 0.25, rollingResistance: 0.15 });
    physics.finishBody(m);
    physics.b2.b2Body_Disable(m.id);
    physics.refreshBody(m);
    meteors.push(m);
    meteorSizes.push(size);
  }
  return {
    planet, table: surfaceTable(surface), vent, spring, lakeAngle: L.angle, lakeHalf: L.half, lavaLevel, lavaTarget,
    lavaColor, glows, meteors, meteorSizes,
  };
}

// ------------------------------------------------------------------------------------------- weather
export function buildWeather(ctx: WorldContext): WeatherInfo {
  const { physics, staticMesh, frontMesh } = ctx;
  const W = LEVEL.weather;
  const rain = ctx.systems.weather;
  const flags = rain.flags;
  const ground = physics.ground;
  const random = rng(4242);
  const surface = (theta: number) => {
    const t = Math.atan2(Math.sin(theta), Math.cos(theta));
    let r = W.radius + 0.22 * Math.sin(3 * t + 1) + 0.1 * Math.sin(7 * t + 0.4);
    for (const h of W.hollows) r -= 0.6 * bump(t, h, 0.13);
    r -= W.mud.depth * bump(t, W.mud.angle, W.mud.half);
    return r;
  };
  const planet: PlanetInfo = { name: 'weather', cx: W.x, cy: W.y, radius: W.radius, surface, source: -1 };
  /** 1 on the spring side, 0 on the autumn side */
  const springness = (t: number) => 0.5 + 0.5 * Math.cos(t - W.spring.angle);
  const ring = radialOutline(W.x, W.y, surface, 280);
  physics.addChainLoop(ground, weld(ring, 0.05), { friction: 0.85 });
  ctx.debugOutlines.push(ring);
  const soilS = hex(0x6b4a2e), soilA = hex(0x5c3b25), grassS = hex(0x7fd65a), grassA = hex(0xd08a3a);
  const inner = ring.map(([x, y]) => {
    const dx = x - W.x, dy = y - W.y, d = Math.hypot(dx, dy);
    return [W.x + (dx / d) * (d - 0.6), W.y + (dy / d) * (d - 0.6)] as Pt;
  });
  staticMesh.fan(W.x, W.y, inner, shade(soilA, 0.55), mix(soilA, soilS, 0.5), 1);
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const ti = Math.atan2(ring[i][1] - W.y, ring[i][0] - W.x), tj = Math.atan2(ring[j][1] - W.y, ring[j][0] - W.x);
    const si = springness(ti), sj = springness(tj);
    const ci = mix(soilA, soilS, si), cj = mix(soilA, soilS, sj);
    const gi = mix(grassA, grassS, si), gj = mix(grassA, grassS, sj);
    staticMesh.triangle(inner[i], ring[i], ring[j], ci, gi, gj, 1);
    staticMesh.triangle(inner[i], ring[j], inner[j], ci, gj, cj, 1);
  }
  planet.source = physics.field.add({ x: W.x, y: W.y, radius: W.radius, ...W.gravity });
  // two atmospheres, each brightest over its own season's half
  ctx.atmospheres.push({ cx: W.x, cy: W.y, radius: W.radius, reach: W.gravity.outer, color: W.spring.atmosphere, swirl: 0, season: W.spring.angle });
  ctx.atmospheres.push({ cx: W.x, cy: W.y, radius: W.radius, reach: W.gravity.outer, color: W.autumn.atmosphere, swirl: 0, season: W.autumn.angle });

  // ground dressing: flowers and tufts on the spring side, mushrooms and fallen leaves on the autumn side
  for (let k = 0; k < 90; k++) {
    const t = -Math.PI + random() * TAU;
    const s = springness(t);
    const r = surface(t);
    const [x, y] = polar(planet, t, r - 0.02);
    const ux = Math.cos(t), uy = Math.sin(t);
    if (random() < s) {
      // flower: stem and blossom
      const h = 0.25 + random() * 0.3;
      frontMesh.line(x, y, x + ux * h, y + uy * h, 0.04, hex(0x3f9a3a));
      const colors = [0xffffff, 0xffc0e0, 0xfff27a, 0xc8a8ff];
      frontMesh.circle(x + ux * h, y + uy * h, 0.08 + random() * 0.05, hex(colors[k % 4]), 6, hex(0xffe066));
    } else if (random() < 0.35) {
      // mushroom
      const h = 0.18 + random() * 0.15;
      frontMesh.line(x, y, x + ux * h, y + uy * h, 0.07, hex(0xf2e6d0));
      const cxp = x + ux * h, cyp = y + uy * h;
      const cap: Pt[] = [];
      for (let q = 0; q <= 8; q++) {
        const a = (q / 8) * Math.PI;
        const lx = Math.cos(a) * 0.17, ly = Math.sin(a) * 0.12;
        cap.push([cxp - uy * lx + ux * ly, cyp + ux * lx + uy * ly]);
      }
      frontMesh.polygon(cap, hex(random() < 0.5 ? 0xd9442f : 0xb87333));
    } else {
      // a fallen leaf flat on the ground
      const c = [0xd9502a, 0xf09a28, 0xe8c23a][k % 3];
      frontMesh.circle(x + ux * 0.03, y + uy * 0.03, 0.09, hex(c), 5);
    }
  }

  // ------------------------------------------------------------ trees
  const tree = (name: string, theta: number, trunkH: number, trunkW: number, canopyR: number, colors: number[], bark: RGBA): TreeInfo => {
    const rb = Math.min(surface(theta - 0.05), surface(theta), surface(theta + 0.05)) - 0.25;
    const ux = Math.cos(theta), uy = Math.sin(theta), tx = -uy, ty = ux;
    const at = (x: number, y: number): Pt => [W.x + ux * (rb + y) + tx * x, W.y + uy * (rb + y) + ty * x];
    // trunk: rain and fruit hit it (CAT_TREE), Mizuha walks past in front of it
    const trunk: Pt[] = [at(-trunkW * 0.75, 0), at(trunkW * 0.75, 0), at(trunkW * 0.42, trunkH), at(-trunkW * 0.42, trunkH)];
    physics.addPolygon(ground, trunk, { category: CAT_TREE, mask: CAT_ALL & ~CAT_CHARACTER & ~CAT_PROP, friction: 0.8 });
    staticMesh.polygon(trunk, bark, 1);
    // roots and bark lines
    for (const s of [-1, 1]) staticMesh.polygon([at(s * trunkW * 0.5, 0.0), at(s * trunkW * 1.25, -0.05), at(s * trunkW * 0.45, 0.45)], shade(bark, 0.85), 1);
    for (let k = 0; k < 4; k++) {
      const x = (random() - 0.5) * trunkW * 0.6;
      const a = at(x, 0.3 + random() * trunkH * 0.3), b = at(x * 0.8, trunkH * (0.6 + random() * 0.3));
      staticMesh.line(a[0], a[1], b[0], b[1], 0.05, shade(bark, 0.7), 1);
    }
    // branches into the canopy
    for (const s of [-1, 1]) {
      const a = at(0, trunkH * 0.85), b = at(s * canopyR * 0.6, trunkH + canopyR * 0.4);
      staticMesh.line(a[0], a[1], b[0], b[1], trunkW * 0.28, bark, 1);
    }
    // canopy: a kinematic body (shaken by the tree's moods) with a circle that the rain lands on
    const [ccx, ccy] = at(0, trunkH + canopyR * 0.78);
    const canopy = physics.addBody({ kind: BodyKind.Kinematic, x: ccx, y: ccy, angle: theta - Math.PI / 2, name: name + ' canopy' });
    physics.addCircle(canopy, 0, 0, canopyR * 0.9, { category: CAT_TREE, mask: CAT_ALL & ~CAT_CHARACTER & ~CAT_PROP, friction: 0.6 });
    const cm = new MeshBuilder();
    const blobs = 15;
    for (let k = 0; k < blobs; k++) {
      const a = (k / blobs) * TAU + random() * 0.3;
      const rr = canopyR * (0.55 + random() * 0.25);
      const br = canopyR * (0.38 + random() * 0.14);
      const c = hex(colors[k % colors.length]);
      cm.circle(Math.cos(a) * rr * 1.05, Math.sin(a) * rr * 0.85, br, shade(c, 0.9), 14, c);
    }
    cm.circle(0, 0, canopyR * 0.78, hex(colors[0]), 20, shade(hex(colors[0]), 1.08));
    for (let k = 0; k < 26; k++) {
      const a = random() * TAU, rr = random() * canopyR * 0.85;
      cm.circle(Math.cos(a) * rr, Math.sin(a) * rr * 0.85, 0.06 + random() * 0.08, hex(colors[1 + (k % (colors.length - 1))]), 6);
    }
    canopy.mesh = cm;
    // fruit hang under the canopy's lower rim
    const hang: Pt[] = [];
    // fruit hang round the canopy's lower part (clear of the face in the middle)
    const spots = [[-0.72, -0.12], [0.74, -0.2], [-0.42, -0.62], [0.36, -0.66], [0.0, -0.8], [-0.82, 0.3], [0.8, 0.28]];
    for (const [fx, fy] of spots) hang.push(at(fx * canopyR, trunkH + canopyR * 0.78 + fy * canopyR));
    const base = at(0, 0.25);
    return { name, theta, cx: ccx, cy: ccy, upx: ux, upy: uy, tx, ty, canopyR, canopy, hang, baseX: base[0], baseY: base[1] };
  };
  const springTree = tree('Kazehiko', W.spring.angle, 3.0, 0.62, 1.9, [0xffd2e6, 0xffffff, 0xff9fc8, 0xfff0f6, 0x9be07a], hex(0x8a5a3b));
  const autumnTree = tree('Grandpa Momiji', W.autumn.angle, 2.5, 1.05, 2.15, [0xe0572a, 0xf2a03a, 0xc9302c, 0xf6c445, 0xb5482a], hex(0x6e4a32));
  // moss beard and a knot (where the sap drips from) on the old maple's trunk
  {
    const t = autumnTree;
    const knot = [t.baseX + t.upx * 1.45 + t.tx * 0.42, t.baseY + t.upy * 1.45 + t.ty * 0.42];
    staticMesh.circle(knot[0], knot[1], 0.13, hex(0x3d2618), 10, hex(0x8a5a2b), 1);
  }

  // fruit pools: dynamic bodies, kinematic and weightless while they hang
  const fruit = (hang: Pt[], radius: number, density: number, restitution: number, name: string): BodyRec[] => {
    const out: BodyRec[] = [];
    for (const [x, y] of hang) {
      const f = physics.addBody({ kind: BodyKind.Dynamic, x, y, name, magnetic: true, angularDamping: 0.3 });
      physics.addCircle(f, 0, 0, radius, { density, friction: 0.7, restitution, rollingResistance: 0.02, category: CAT_PROP });
      physics.finishBody(f);
      out.push(f);
    }
    return out;
  };
  const apples = fruit(springTree.hang, 0.17, 0.7, 0.2, 'apple');
  const chestnuts = fruit(autumnTree.hang.filter((_, i) => i % 2 === 0 || i === 3).slice(0, 5), 0.13, 1.1, 0.6, 'chestnut');

  // rain from clouds all round the planet (bounded: rate x lifetime)
  const clouds = 10;
  const cloudAngles = new Float64Array(clouds);
  const rainEmitters: Emitter[] = [];
  const lifetime = 5.2;
  const rate = ctx.budget(LEVEL.budget.rain) / lifetime / clouds;
  for (let k = 0; k < clouds; k++) {
    const t = (k / clouds) * TAU + 0.2;
    cloudAngles[k] = t;
    const [x, y] = polar(planet, t, W.radius + W.cloudHeight - 0.4);
    rainEmitters.push(rain.addEmitter({
      x, y, dx: -Math.cos(t), dy: -Math.sin(t), speed: 3, rate, width: 3.2, lifetime, r: 150, g: 200, b: 255,
      material: MAT_RAIN, flags: flags.b2_waterParticle | flags.b2_tensileParticle, enabled: true,
    }));
  }
  // amber sap from the old maple's knot (viscous, slow: a sticky pool at his feet)
  const t = autumnTree;
  const sapAt = [t.baseX + t.upx * 1.4 + t.tx * 0.55, t.baseY + t.upy * 1.4 + t.ty * 0.55];
  const sap = rain.addEmitter({
    x: sapAt[0], y: sapAt[1], dx: t.tx * 0.6 - t.upx * 0.8, dy: t.ty * 0.6 - t.upy * 0.8, speed: 0.6,
    rate: LEVEL.budget.sap / 45, width: 0.06, lifetime: 45, r: 230, g: 135, b: 25, material: MAT_GOO,
    flags: flags.b2_viscousParticle | flags.b2_tensileParticle, enabled: true,
  });
  const piles = [W.autumn.angle + 0.32, W.autumn.angle - 0.42, W.autumn.angle + 0.75];
  // the mud wallow: heavy, viscous, a little cohesive particles (mudFlags) with a grainy colour jitter;
  // dark wet earth round its brim (render)
  const M = W.mud;
  const mudLevel = Math.min(surface(M.angle - M.half * 0.8), surface(M.angle + M.half * 0.8)) + 0.05;
  const mudFill = radialFill(planet, M.angle - M.half, M.angle + M.half, () => mudLevel, rain.stride * 1.02, ctx.budget(LEVEL.budget.mud));
  rain.createGroup(mudFill, { flags: mudFlags(flags), color: [104, 70, 42], material: MAT_MUD, jitter: 12 });
  {
    const pts: Pt[] = [];
    for (let k = 0; k <= 24; k++) {
      const tt = M.angle + ((k / 24) * 2 - 1) * M.half * 1.25;
      pts.push(polar(planet, tt, surface(tt) + 0.03));
    }
    for (let k = 24; k >= 0; k--) {
      const tt = M.angle + ((k / 24) * 2 - 1) * M.half * 1.25;
      pts.push(polar(planet, tt, surface(tt) - 0.35));
    }
    for (let k = 0; k < 24; k++) {
      staticMesh.triangle(pts[k], pts[k + 1], pts[49 - k - 1], hex(0x4a3020), hex(0x4a3020), hex(0x3a2416), 1);
      staticMesh.triangle(pts[k], pts[49 - k - 1], pts[49 - k], hex(0x4a3020), hex(0x3a2416), hex(0x3a2416), 1);
    }
  }
  // the leaf piles' mounds (the loose leaves on top are sprites)
  for (const pa of piles) {
    const pts: Pt[] = [];
    for (let k = 0; k <= 10; k++) {
      const u = (k / 10) * 2 - 1, tt = pa + u * 0.09;
      pts.push(polar(planet, tt, surface(tt) - 0.05 + 0.22 * (1 - u * u)));
    }
    for (let k = 10; k >= 0; k--) {
      const u = (k / 10) * 2 - 1, tt = pa + u * 0.09;
      pts.push(polar(planet, tt, surface(tt) - 0.08));
    }
    frontMesh.polygon(pts, hex(0xc8572a));
  }
  return {
    planet, table: surfaceTable(surface), spring: springTree, autumn: autumnTree, apples, chestnuts, rain: rainEmitters,
    clouds: cloudAngles, sap, piles, mudAngle: M.angle, mudHalf: M.half, mudLevel,
  };
}

/** the surface radius at angle theta from a table (linear interpolation, no closure call) */
export function tableSurface(table: Float32Array, theta: number): number {
  let u = (theta + Math.PI) / TAU;
  u -= Math.floor(u);
  const f = u * SURFACE_TABLE;
  const i = f | 0;
  const k = f - i;
  return table[i] + (table[i + 1] - table[i]) * k;
}

