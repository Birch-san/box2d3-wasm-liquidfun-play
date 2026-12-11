// Particle "materials" are encoded in the alpha byte of each particle's colour. Colours travel with
// the particles through Box2D's spatial re-sorting, so the material (and the per-grain colour jitter
// of sand) can be read from the zero-copy colour view without any extra buffers or flags lookups.
// Colour mixing (b2_colorMixingParticle) only happens between paint particles, which share a code.
//
// Render passes select materials by alpha range: water pass >= 236 (lava 236..239), sand 210..230,
// jellies 200..207.

export const MAT_WATER = 255;
/** rain: water drawn as streaks while it falls */
export const MAT_RAIN = 254;
export const MAT_PAINT = 250;
export const MAT_GOO = 245;
/** lava: drawn in the water pass, flagged into the foam target's green channel, composited emissive */
export const MAT_LAVA = 238;
export const MAT_SAND = 220;
/** obsidian: lava cooled by water (powder grains, drawn crisp like sand) */
export const MAT_ROCK = 216;
export const MAT_JELLY0 = 200;
export const MAT_JELLY_COUNT = 8;

/** water and paint float on the analytic ocean and get pushed by the surf */
export function isWaterLike(mat: number): boolean {
  return mat >= MAT_PAINT;
}
