// Load-time construction of the frost peak (behaviour in src/peak.ts): a mountain with a gravel scree on
// its east flank and snow on its summit and west flank, a hollow where the drifts collect, clouds that
// snow on it and pines round its foot. Called from buildLevel; allocation is fine here.
import { MATERIALS } from './labLevel';
import type { Emitter, Particles } from '../physics/particles';
import { hex, mix, shade } from '../render/mesh';
import { MAT_GRAVEL, MAT_SNOW, MAT_SNOWFLAKE, Surface } from '../physics/materials';
import { wrapAngle, TAU, rng } from '../math';
import type { PlanetInfo } from './build';
import { surfaceTable } from './buildWorlds';
import { bump, type Pt } from './geometry';
import { bandFill, basin, inset, planetGround, polar, type MaterialsContext } from './materialsKit';

export interface PeakInfo {
  planet: PlanetInfo;
  table: Float32Array;
  snowfall: Emitter[];
  /** cloud angles (they drift a little) and their radius */
  clouds: Float64Array;
  cloudR: number;
  /** the scree and snowfield sectors (angles), the summit angle and radius */
  screeFrom: number;
  screeTo: number;
  snowFrom: number;
  snowTo: number;
  summitAngle: number;
  summitR: number;
  fills: { gravel: Float32Array; snow: Float32Array };
}

export const SNOW_COLOR: [number, number, number] = [236, 244, 255];
export const GRAVEL_COLOR: [number, number, number] = [128, 118, 108];

export function buildPeak(ctx: MaterialsContext): PeakInfo {
  const { staticMesh, frontMesh } = ctx;
  const K = MATERIALS.peak, M = K.mountain, H = K.hollow;
  const R = K.radius;
  const sys = ctx.systems.peak;
  const random = rng(7171);
  const mountain = (t: number) => {
    const d = Math.abs(wrapAngle(t - M.angle)) / M.half;
    if (d >= 1) return 0;
    // a peaked profile, smooth at the foot
    return Math.pow(1 - d, 1.4) * (0.75 + 0.25 * Math.cos(d * Math.PI * 0.5));
  };
  const surface = (theta: number) => {
    const t = wrapAngle(theta);
    let r = R + 0.12 * Math.sin(7 * t + 0.5) + 0.05 * Math.sin(17 * t + 2.1);
    r += M.height * mountain(t);
    // rocky knuckles on the mountain
    r += 0.18 * mountain(t) * Math.sin(23 * t);
    r -= H.depth * basin(t, H.angle, H.half * R, 0.8, R);
    return r;
  };
  const planet: PlanetInfo = { name: 'peak', cx: K.x, cy: K.y, radius: R, surface, source: -1 };
  const ring = planetGround(ctx, planet, surface, 360, K.gravity, K.atmosphere, Surface.Rock, 0.9);

  // ---------------------------------------------------------------- look: blue-grey granite, a white rim
  // where the snow lies, a brown scree band, pines
  const rock = hex(0x5d6a80), rockDark = hex(0x2e3648), snowC = hex(0xf2f8ff), scree = hex(0x8a7a68);
  const in1 = inset(planet, ring, 0.6);
  staticMesh.fan(K.x, K.y, in1, shade(rockDark, 0.7), rock, 1);
  {
    const ci: Pt[] = [], co: Pt[] = [];
    for (let i = 0; i < ring.length; i++) { ci.push(in1[i]); co.push(ring[i]); }
    for (let i = 0; i < ring.length; i++) {
      const j = (i + 1) % ring.length;
      const ti = Math.atan2(ring[i][1] - K.y, ring[i][0] - K.x);
      const snowy = ti > K.snow.from - 0.25 && ti < Math.PI - 0.1 ? 1 : 0;
      const sc = ti > K.scree.from - 0.05 && ti < K.scree.to + 0.05 ? 1 : 0;
      const top = snowy ? hex(0xa9b9d0) : sc ? scree : mix(rock, hex(0x8fa0b8), 0.5);
      staticMesh.triangle(ci[i], co[i], co[j], rock, top, top, 1);
      staticMesh.triangle(ci[i], co[j], ci[j], rock, top, rock, 1);
    }
  }
  // strata lines in the mountain
  for (let k = 0; k < 7; k++) {
    const pts: Pt[] = [];
    for (let i = 0; i <= 20; i++) {
      const t = M.angle + ((i / 20) * 2 - 1) * M.half * (0.9 - k * 0.1);
      pts.push(polar(planet, t, surface(t) - 0.9 - k * 0.55));
    }
    for (let i = 0; i < 20; i++) staticMesh.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], 0.05, hex(0x47536a, 160));
  }
  // pines round the foot (front: she walks behind them), snow on their boughs on the snowy side
  for (let k = 0; k < 16; k++) {
    const t = -Math.PI + random() * TAU;
    if (mountain(t) > 0.12 || Math.abs(wrapAngle(t + 1.68)) < 0.18 || Math.abs(wrapAngle(t - H.angle)) < 0.3) continue;
    const r = surface(t) - 0.05;
    const ux = Math.cos(t), uy = Math.sin(t), tx = -uy, ty = ux;
    const h = 1.2 + random() * 1.1, w = 0.45 + random() * 0.25;
    const at = (x: number, y: number): Pt => [K.x + ux * (r + y) + tx * x, K.y + uy * (r + y) + ty * x];
    frontMesh.line(...at(0, 0), ...at(0, h * 0.35), 0.12, hex(0x5a3a24));
    const green = hex(0x2f6b4f);
    for (let tier = 0; tier < 3; tier++) {
      const y0 = h * (0.25 + tier * 0.25), ww = w * (1 - tier * 0.25);
      frontMesh.polygon([at(-ww, y0), at(ww, y0), at(0, y0 + h * 0.45)], shade(green, 1 - tier * 0.08));
      if (t > 1.2 || t < -2.6) frontMesh.polygon([at(-ww * 0.55, y0 + h * 0.18), at(ww * 0.4, y0 + h * 0.2), at(0, y0 + h * 0.43)], snowC);
    }
  }

  // ---------------------------------------------------------------- gravel and snow
  const stride = sys.stride;
  const ramp = (t: number, a: number, b: number, w: number) => Math.max(0, Math.min(1, (t - a) / w, (b - t) / w));
  const gravel = bandFill(planet, K.scree.from, K.scree.to, (t) => 0.62 * ramp(t, K.scree.from, K.scree.to, 0.1),
    stride, ctx.budget(MATERIALS.budget.gravel));
  // snow on the summit cap and the west flank, deeper in the hollow at its foot
  const snow = bandFill(planet, K.snow.from - 0.3, Math.PI - 0.1,
    (t) => (0.6 + 0.6 * basin(t, H.angle, H.half * R + 0.4, 0.6, R)) * ramp(t, K.snow.from - 0.3, Math.PI - 0.1, 0.12),
    stride, ctx.budget(MATERIALS.budget.snow));

  // ---------------------------------------------------------------- clouds and the snowfall
  const clouds = new Float64Array([1.25, 1.75, 2.25, 2.75]);
  const cloudR = R + M.height + 2.9;
  const lifetime = 26;
  const rate = ctx.budget(MATERIALS.budget.snowfall) / lifetime / clouds.length;
  const snowfall: Emitter[] = [];
  for (let k = 0; k < clouds.length; k++) {
    const [x, y] = polar(planet, clouds[k], cloudR - 0.4);
    snowfall.push(sys.addEmitter({
      x, y, dx: -Math.cos(clouds[k]), dy: -Math.sin(clouds[k]), speed: 0.4, rate, width: 2.6, lifetime,
      r: SNOW_COLOR[0], g: SNOW_COLOR[1], b: SNOW_COLOR[2], material: MAT_SNOWFLAKE, flags: sys.flags.b2_powderParticle, enabled: true,
    }));
  }
  void bump;

  return {
    planet, table: surfaceTable(surface), snowfall, clouds, cloudR, screeFrom: K.scree.from, screeTo: K.scree.to,
    snowFrom: K.snow.from, snowTo: K.snow.to, summitAngle: M.angle, summitR: surface(M.angle), fills: { gravel, snow },
  };
}

/** the initial gravel and snow (at load, and again on a reset) */
export function fillPeak(sys: Particles, info: PeakInfo): void {
  const fl = sys.flags;
  sys.createGroup(info.fills.gravel, { flags: fl.b2_powderParticle, color: GRAVEL_COLOR, material: MAT_GRAVEL, jitter: 34, canBeEmpty: true });
  sys.createGroup(info.fills.snow, { flags: fl.b2_powderParticle, color: SNOW_COLOR, material: MAT_SNOW, jitter: 6, canBeEmpty: true });
}
