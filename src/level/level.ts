// The level, as data. Units are metres, angles radians (0 = +x, counter-clockwise), y up.
// build.ts turns this into Box2D bodies, particle groups, gravity sources and render meshes.

export const LEVEL = {
  /** particle radius: smaller looks finer but costs more particles per volume */
  particleRadius: 0.06,
  /** particle budgets at quality "high" (scaled by the quality setting) */
  budget: {
    escher: 11000,
    lava: 1700,
    lavaStream: 26,
    rain: 2300,
    sap: 260,
    leaves: 170,
    /** the bubble-bath planet's tub: bath water, and the foam on top of it */
    bathWater: 700,
    foam: 1000,
    /** the mud wallow on the seasons planet */
    mud: 600,
    /** the gum planet: two puddles and the blobs under the wafer ledge (gum bonds are serial: modest) */
    gumPuddle: 420,
    gumBlobs: 2,
    dam: 4200,
    beachSand: 4200,
    surf: 3200,
    honey: 1200,
    jelly: 1, // jellies are sized by their edge length, not the quality setting
    paintRate: 45,
    paintLifetime: 9,
    burst: 220,
    spare: 2600,
  },
  spawn: { planet: 'orange', angle: Math.PI / 2 + 0.25 },

  orange: {
    image: 'orange', x: 0, y: 0, radius: 14, angle: 0,
    // (strong up to 7 m: a jump from the stair platform must not reach the fade)
    gravity: { g: 10, inner: 7, outer: 10.5 },
    atmosphere: [255, 170, 80] as const,
    stairsAngle: Math.PI / 4,
    paintAngle: (3 * Math.PI) / 4,
    honeyAngle: (5 * Math.PI) / 4,
  },

  /**
   * Upside down, with the stalk pointing at the orange: the stalk tip is a launch point (a normal jump
   * from the tip, or from the orange right below it, crosses into the other planet's field).
   * y is computed from the gap between the stalk tip and the orange's surface.
   */
  tomato: {
    image: 'tomato', x: 0, y: 0, radius: 7.5, angle: Math.PI,
    stalkGap: 3.4,
    /** stalk capsule in image pixels (tip, base) and radius, unioned with the body for gravity */
    stalk: { tip: [149, 5], base: [139, 196], radius: 7, smooth: 1.6 },
    gravity: { g: 10, inner: 5, outer: 9 },
    atmosphere: [255, 90, 80] as const,
    seesawAngle: Math.PI / 2 + 0.55,
  },

  /** the perpetual waterfall: one turn of a spiral ramp + tangential (swirl) gravity */
  escher: {
    x: 36, y: 0, r0: 7.5, r1: 12, cliffAngle: 3.6,
    /** plunge pool depth just after the cliff */
    poolDepth: 0.25,
    gravity: { g: 10, inner: 3.5, outer: 8, swirl: 3.4, drag: 0.3 },
    atmosphere: [120, 160, 255] as const,
    wheel: { u: 0.052, height: 2.8, radius: 1.35, paddles: 8 },
  },

  /** analytic ocean (b2Shape_ApplyBuoyancy) around a rocky core, with a beach of particle sand */
  ocean: {
    x: -41, y: 0, core: 9.6, oceanRadius: 12,
    gravity: { g: 10, inner: 6.5, outer: 10 },
    atmosphere: [90, 220, 220] as const,
    /** island facing the hub: plateau, then the beach slope down into the sea */
    plateau: { from: -0.3, to: 0.16, radius: 13.7 },
    beach: { to: 0.72 },
    sand: { from: 0.18, to: 0.44 },
    surf: { angle: 0.82, half: 0.42, amp: -9, period: 4.2 },
    boat: { angle: -0.62 },
    post: { angle: -0.27 },
    crates: [-1.05, -1.4, 2.3, -2.45],
    chair: { angle: -0.11 },
    parasol: { angle: -0.05 },
    /** jelly characters: square elastic particle groups with faces and outfits */
    jellies: [
      { place: 'chair', angle: -0.11, size: 0.85, color: 0xff9ecf, outfit: 'sunglasses' },
      { place: 'beach', angle: 0.1, size: 0.95, color: 0x8fe8ff, outfit: 'none' },
      { place: 'beach', angle: 0.17, size: 0.8, color: 0xc4ff8a, outfit: 'none' },
      { place: 'sea', angle: 0.98, size: 0.85, color: 0xffd27a, outfit: 'ring' },
      { place: 'sea', angle: 1.25, size: 0.8, color: 0xd5a8ff, outfit: 'swimsuit' },
      { place: 'sea', angle: -1.75, size: 0.9, color: 0x9effc8, outfit: 'goggles' },
    ] as JellyDef[],
  },

  /**
   * Ember planet: a lava lake fed by a vent, a spring whose water cools lava into obsidian, and a
   * bounded, replenishing meteor shower (a fixed pool of meteor bodies with a state machine)
   */
  volcano: {
    x: 38, y: -40, radius: 9,
    // (strong up to 7 m: a running jump off the vent cone must not reach the fade)
    gravity: { g: 10, inner: 7, outer: 10 },
    atmosphere: [255, 110, 60] as const,
    /** lava lake basin: centre angle, half width (rad), depth (m) */
    lake: { angle: -0.8, half: 0.42, depth: 1.7 },
    /** the vent cone beside the lake (lava wells up from its crater and runs down into the lake) */
    cone: { angle: -0.05, half: 0.36, height: 2.6 },
    /** a spring on the rocks across the lake: its stream runs into the lava */
    spring: { angle: -1.42 },
    meteors: { count: 12, size: [0.22, 0.38] as const, spawnHeight: 10, seed: 20261 },
  },

  /**
   * Seasons planet: spring on one side, autumn on the other, rain all round. Kazehiko (a plum tree
   * with a face) blows the wind one way, turns round and blows the other way; Grandpa Momiji (an old
   * maple) breathes in like a vacuum, holds it, and sneezes.
   */
  weather: {
    x: -36, y: -38, radius: 10,
    gravity: { g: 10, inner: 6.5, outer: 10 },
    spring: { angle: 2.0, atmosphere: [150, 230, 170] as const },
    autumn: { angle: 2.0 - Math.PI, atmosphere: [255, 160, 80] as const },
    /** hollows where the rain collects */
    hollows: [1.25, 2.75, -0.35, 0.35],
    /** the mud wallow on the autumn side, past the leaf piles */
    mud: { angle: -2.06, half: 0.4, depth: 1.1 },
    cloudHeight: 7.2,
  },

  /**
   * Bubble-bath planet, above the tomato (springboard from the tomato's crown): a sunken tub of bath
   * water under a thick layer of foam (one light particle system), an in-ground trampoline beside it, a
   * golden tap that tops the tub up, rubber ducks and soap bubbles.
   */
  bubble: {
    x: 0, y: 64, radius: 9,
    // strong up to 11 m: the highest trampoline bounces (~9.6 m) stay in the full-strength shell
    gravity: { g: 10, inner: 11, outer: 14 },
    atmosphere: [255, 175, 235] as const,
    /** the tub: centre angle, half width (rad), depth (m), rim height above the ground (m) */
    tub: { angle: Math.PI / 2 + 0.52, half: 0.36, depth: 1.9, rim: 0.55 },
    /** in-ground trampoline: centre angle, half length of the bed (m), pit depth (m) */
    trampoline: { angle: Math.PI / 2 - 0.42, half: 2.1, pit: 2.0, segments: 12 },
    ducks: [-0.12, 0.14],
  },

  /**
   * Gum planet (springboard from the tomato's east side): a candy planetoid with two bubble-gum puddles
   * that stick to her boots and pull strings, gum blobs that cling under a wafer ledge and drip in
   * strings, and a gumball machine whose jawbreakers bounce off the candy and stick in the gum.
   */
  gum: {
    x: 38, y: 36, radius: 8,
    gravity: { g: 10, inner: 7, outer: 10 },
    atmosphere: [255, 140, 205] as const,
    /** puddles: centre angle, half width (rad), depth (m), colour */
    puddles: [
      { angle: Math.PI / 2 - 0.8, half: 0.3, depth: 0.7, color: [255, 96, 176] as [number, number, number] },
      { angle: Math.PI / 2 + 0.95, half: 0.28, depth: 0.65, color: [110, 200, 255] as [number, number, number] },
    ],
    /** the wafer ledge the blobs hang from: centre angle, height of its underside (m), half length (m) */
    ledge: { angle: Math.PI / 2 + 0.05, height: 2.7, half: 1.9 },
    /** the gumball machine: angle, and its jawbreakers */
    machine: { angle: -0.15, balls: 6 },
  },

  /** small moon with a reservoir held back by a kinematic sluice gate */
  dam: {
    x: 0, y: -31, radius: 6,
    gravity: { g: 10, inner: 5.4, outer: 9 },
    atmosphere: [170, 150, 255] as const,
    angle: -Math.PI / 2 - 0.35,
    width: 7.2, height: 4.2, wall: 0.45,
  },
};

/**
 * Springboards: the way to travel between planets (besides the tomato's stalk). Jumping while on
 * one launches her towards its target planet and grants a few seconds of flight (hold jump to fly).
 */
export const LAUNCH_PADS: { planet: PlanetName; angle: number; to: PlanetName; speed?: number; reach?: number }[] = [
  { planet: 'orange', angle: 0.02, to: 'escher' },
  { planet: 'orange', angle: Math.PI - 0.02, to: 'ocean' },
  { planet: 'orange', angle: -Math.PI / 2 + 0.05, to: 'dam' },
  // on the waterfall's lip, under the river: a stronger kick to get out of the water
  { planet: 'escher', angle: 3.6 - 0.16, to: 'orange', speed: 22, reach: 2.4 },
  // past the deck chair and parasol, well clear of the mooring post (jumping over the post must not launch her)
  { planet: 'ocean', angle: 0.01, to: 'orange' },
  { planet: 'dam', angle: Math.PI / 2, to: 'orange' },
  { planet: 'orange', angle: -Math.PI / 4, to: 'volcano' },
  { planet: 'orange', angle: -1.95, to: 'weather' },
  { planet: 'volcano', angle: (3 * Math.PI) / 4, to: 'orange', speed: 21 },
  { planet: 'weather', angle: 0.76, to: 'orange', speed: 21 },
  // the tomato's crown (world up) to the bubble-bath planet above it, and back down
  { planet: 'tomato', angle: Math.PI / 2 - 0.36, to: 'bubble' },
  { planet: 'bubble', angle: -Math.PI / 2 - 0.3, to: 'tomato', speed: 19 },
  // the tomato's east side to the gum planet, and back
  { planet: 'tomato', angle: 0.12, to: 'gum', speed: 20 },
  { planet: 'gum', angle: Math.PI + 0.32, to: 'tomato', speed: 20 },
  // the materials showcase in the west: seasons <-> lab <-> atelier <-> frost peak
  { planet: 'weather', angle: -2.98, to: 'lab', speed: 20 },
  { planet: 'lab', angle: 0.16, to: 'weather', speed: 20 },
  { planet: 'lab', angle: 1.7, to: 'atelier', speed: 20 },
  { planet: 'atelier', angle: -1.46, to: 'lab', speed: 20 },
  { planet: 'atelier', angle: 1.46, to: 'peak', speed: 20 },
  { planet: 'peak', angle: -1.68, to: 'atelier', speed: 20 },
  // the eastern geography: gum <-> tunnel planet, ember planet <-> soft play, tunnel <-> soft play
  { planet: 'gum', angle: -0.78, to: 'bore', speed: 20 },
  { planet: 'bore', angle: 2.55, to: 'gum', speed: 20 },
  { planet: 'volcano', angle: 0.62, to: 'softplay', speed: 20 },
  { planet: 'softplay', angle: Math.PI - 0.05, to: 'volcano', speed: 20 },
  { planet: 'bore', angle: -1.92, to: 'softplay', speed: 16 },
  { planet: 'softplay', angle: 1.62, to: 'bore' },
];

export interface JellyDef {
  place: 'chair' | 'beach' | 'sea';
  angle: number;
  /** edge length, metres */
  size: number;
  color: number;
  outfit: 'none' | 'sunglasses' | 'ring' | 'swimsuit' | 'goggles';
}

export type PlanetName = 'orange' | 'tomato' | 'escher' | 'ocean' | 'dam' | 'volcano' | 'weather' | 'bubble' | 'gum'
  | 'lab' | 'atelier' | 'peak'
  | 'bore' | 'ell' | 'softplay';

/** particle systems, one per region (the orange and the tomato share one) */
export type RegionName = 'hub' | 'escher' | 'ocean' | 'dam' | 'volcano' | 'weather' | 'bubble' | 'gum'
  | 'lab' | 'mercury' | 'atelier' | 'peak'
  | 'bore' | 'ell' | 'softplay';

export const WARPS: { name: PlanetName; label: string; angle: number }[] = [
  { name: 'orange', label: 'Orange', angle: Math.PI / 2 + 0.25 },
  { name: 'tomato', label: 'Tomato', angle: Math.PI / 2 + 0.25 },
  { name: 'escher', label: 'Waterfall', angle: 2.6 },
  { name: 'ocean', label: 'Beach', angle: -0.235 },
  { name: 'dam', label: 'Dam', angle: Math.PI / 2 },
  { name: 'volcano', label: 'Meteors', angle: (3 * Math.PI) / 4 - 0.12 },
  { name: 'weather', label: 'Seasons', angle: 0.62 },
  { name: 'bubble', label: 'Bubbles', angle: Math.PI / 2 - 0.05 },
  { name: 'gum', label: 'Gum', angle: Math.PI / 2 - 0.3 },
  { name: 'lab', label: 'Lab', angle: 0.45 },
  { name: 'atelier', label: 'Atelier', angle: 0.75 },
  { name: 'peak', label: 'Frost peak', angle: 2.2 },
  // the eastern geography (east.ts)
  { name: 'bore', label: 'Tunnel', angle: 0.55 },
  { name: 'ell', label: 'Deep well', angle: Math.PI / 2 - 0.05 },
  { name: 'softplay', label: 'Soft play', angle: 0.75 },
];
