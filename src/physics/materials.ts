// Particle "materials" are encoded in the alpha byte of each particle's colour. Colours travel with
// the particles through Box2D's spatial re-sorting, so the material (and the per-grain colour jitter
// of sand) can be read from the zero-copy colour view without any extra buffers or flags lookups.
// Colour mixing (b2_colorMixingParticle) only happens between paint particles, which share a code.
//
// Render passes select materials by alpha range: water pass >= 236 (lava 236..239), sand 210..230,
// jellies 200..207. Foam and mud are drawn by the water pass too, flagged as "opaque matter" into the
// foam target's blue channel (see SPLAT_FS / COMPOSITE_FS).
//
// Colour mixing mixes all four bytes, the material code included, so it is only used between
// particles of one material (paint); mud does not colour-mix with the rain (the rain that touches it is
// tinted muddy by the weather code instead).

export const MAT_WATER = 255;
/** rain: water drawn as streaks while it falls */
export const MAT_RAIN = 254;
export const MAT_PAINT = 250;
/** bubble-bath foam: light, cohesive, floats on the bath water (see GravityField's bath) */
export const MAT_FOAM = 248;
export const MAT_GOO = 245;
/** bubble gum: bonded strings, sticks to bodies; slows Mizuha (opaque matter, like foam and mud) */
export const MAT_GUM = 244;
/** mud: heavy, viscous, a bit cohesive, sticky; slows Mizuha */
export const MAT_MUD = 242;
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

/**
 * Mud's particle flags: viscous + tensile (thick, a little cohesive) + adhesive (each touching particle
 * sticks to the shape it touches, with a bounded force: the system's adhesionStrength; it clings to
 * boots and splats onto walls, and peels off under a harder pull).
 */
export function mudFlags(flags: { b2_viscousParticle: number; b2_tensileParticle: number; b2_adhesiveParticle: number }): number {
  return flags.b2_viscousParticle | flags.b2_tensileParticle | flags.b2_adhesiveParticle;
}

/**
 * Bubble gum: bonded (b2_gumParticle: plastic springs to the gum it touches, that break when stretched
 * too far and re-form where gum touches gum), sticky (b2_adhesiveParticle) and a little viscous.
 */
export function gumFlags(flags: { b2_viscousParticle: number; b2_gumParticle: number; b2_adhesiveParticle: number }): number {
  return flags.b2_gumParticle | flags.b2_adhesiveParticle;
}

/** foam's particle flags: cohesive (tensile) and slow (viscous); lightness comes from the field pass */
export function foamFlags(flags: { b2_viscousParticle: number; b2_tensileParticle: number }): number {
  return flags.b2_viscousParticle | flags.b2_tensileParticle;
}

/** what a surface sounds like underfoot (Physics.surface, the footsteps) */
export const enum Surface {
  Unset = 0,
  Fruit,
  Sand,
  Rock,
  Wood,
  Grass,
  Leaves,
  Tile,
  Mud,
  Foam,
  Water,
  Trampoline,
  Metal,
  Gum,
  Candy,
  /** the materials showcase: crunching gravel, squeaking snow, the lab's glass tiles, rubber */
  Gravel,
  Snow,
  Glass,
  Rubber,
}

// ------------------------------------------------------------------------------------------------
// The materials showcase (the lab, atelier and frost peak planets, src/lab.ts, src/atelier.ts,
// src/peak.ts). Their render passes: gravel, gold nuggets and spring beads are crisp grains in the sand
// pass (210..230); snowflakes and snowballs have a fluffy pass of their own (232..235), settled snow is
// opaque matter in the water pass (240, shaded as snow on the frost peak); molten gold is in the
// lava range (236..239: emissive, its colour makes it gold in the composite); oil and thick paint are
// opaque matter in the water pass (oil: dark, a thin-film sheen; paint: glossy); mercury and rubber are
// soft bodies in the jelly target (mercury: grey, shaded as a mirror; rubber: opaque gloss). Steam,
// methane and flames are not drawn by the particle passes (overlay sprites, see lab.ts).

/** gravel: chunky powder grains, heavy; settled grains hold a slope until shoved */
export const MAT_GRAVEL = 224;
/** spring net beads (b2_springParticle; the springs themselves are drawn as strands) */
export const MAT_SPRING = 226;
/** solid gold: liquid gold quenched in water (powder grains, gold glints) */
export const MAT_NUGGET = 228;
/**
 * settled snow: light powder that holds where it settles (opaque matter in the water pass: a smooth,
 * matte white mass in the composite); falling snowflakes are drawn as crisp puffs until they land
 */
export const MAT_SNOW = 240;
export const MAT_SNOWFLAKE = 233;
/**
 * a snowball packed by the wand (an elastic group of snow): a soft body in the jelly target (the last,
 * unused jelly code), shaded as snow on the frost peak
 */
export const MAT_SNOWBALL = 207;
/** molten gold: viscous, heavy, glowing (the lava range: emissive) */
export const MAT_GOLD = 237;
/**
 * cast gold: molten gold that set in the air, gum bonded into a solid lump (the lab system's gum is stiff
 * and elastic). Kept in the lava range so it draws as one smooth mass with the molten gold; its lower red
 * byte tells the composite to shade it as cold polished metal (no glow)
 */
export const MAT_GOLD_LUMP = 236;
/** oil: lighter than water (floats as a layer), viscous; dark with a thin-film sheen */
export const MAT_OIL = 241;
/** thick paint on the atelier (colour mixing, glossy and opaque) */
export const MAT_PAINT_THICK = 243;
/** mercury: very high surface tension, heavy; a mirror (jelly target, grey) */
export const MAT_MERCURY = 208;
/** rubber: elastic groups, opaque and glossy (jelly target) */
export const MAT_RUBBER = 209;
/** gases and flames: overlay sprites only */
export const MAT_STEAM = 120;
export const MAT_METHANE = 121;
export const MAT_FLAME = 122;

/**
 * Per material multipliers of the field pass (GravityField.applyToParticles): the gravity scale gives
 * different effective densities inside one particle system (the library has one density per system):
 * oil rises through water and floats on it, mercury and gold sink, gases rise. Plus air drag (1/s), and a
 * "rest" speed under which settled grains are held (static friction: piles keep their slope until shoved).
 */
export const MAT_GRAVITY = new Float32Array(256).fill(1);
export const MAT_DRAG = new Float32Array(256);
export const MAT_REST = new Float32Array(256);
MAT_GRAVITY[MAT_GRAVEL] = 1.3;
MAT_REST[MAT_GRAVEL] = 0.75;
MAT_GRAVITY[MAT_SNOW] = 0.6;
MAT_DRAG[MAT_SNOW] = 0.6;
MAT_REST[MAT_SNOW] = 0.45;
MAT_GRAVITY[MAT_SNOWFLAKE] = 0.3;
MAT_DRAG[MAT_SNOWFLAKE] = 1.2;
MAT_GRAVITY[MAT_NUGGET] = 1.6;
MAT_REST[MAT_NUGGET] = 0.5;
MAT_GRAVITY[MAT_GOLD] = 1.7;
MAT_GRAVITY[MAT_GOLD_LUMP] = 1.6;
MAT_REST[MAT_GOLD_LUMP] = 0.5;
MAT_DRAG[MAT_GOLD] = 0.6;
MAT_GRAVITY[MAT_OIL] = 0.55;
MAT_DRAG[MAT_OIL] = 0.3;
MAT_GRAVITY[MAT_MERCURY] = 2.0;
MAT_GRAVITY[MAT_STEAM] = -0.25;
MAT_DRAG[MAT_STEAM] = 2.2;
MAT_GRAVITY[MAT_METHANE] = -0.1;
MAT_DRAG[MAT_METHANE] = 1.6;
MAT_GRAVITY[MAT_FLAME] = -0.9;
MAT_DRAG[MAT_FLAME] = 2;
MAT_GRAVITY[MAT_SPRING] = 1;
