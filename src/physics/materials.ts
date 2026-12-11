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
}
