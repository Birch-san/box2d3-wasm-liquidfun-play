// The eastern geography, as data (the planets east of the waterfall and the gum planet, x 65..122):
// - the tunnel planet ("bore"): a uniform planet with a shaft right through it and a ball of water
//   floating at its core (a gravity train);
// - the well planet ("ell"): an L-shaped block with flat faces (directional gravity on each face) and
//   a flooded tube bent through 90 degrees inside it: down the deep well, round the bend, up the
//   corridor and out of the end face (a closed U-tube under a bent field), with a plain column
//   beside the well to compare static pressure against;
// - a long rope bridge between the two, with its own "down" relative to the bridge;
// - the soft-play planet: a pit of foam cubes under a climbing tower, in a column of gravity that does
//   not fade with height and bends jumps off the top into the pit.
// Units: metres, radians, y up (as level.ts). Built by buildEast.ts.

export const EAST = {
  /** particle budgets (at quality "high", like LEVEL.budget) */
  budget: {
    /** the ball of water at the tunnel planet's core */
    boreBall: 1300,
  },

  bore: {
    x: 76, y: 4, radius: 8.5,
    gravity: { g: 10, inner: 6, outer: 9 },
    atmosphere: [150, 200, 255] as const,
    /** the shaft's axis (one opening at this angle, the other opposite) and half width */
    shaftAngle: -1.35,
    shaftHalf: 1.25,
    /** the chamber at the core (where the water ball floats) */
    chamber: 3.1,
    /** the water ball's radius when it is at rest */
    ball: 1.85,
    /** the ground dips towards the openings (so spilt water runs back in, and the holes read) */
    lip: { depth: 0.55, half: 0.55 },
  },

  ell: {
    /** outer bottom right corner of the L (the V arm stands on the right, the H arm reaches left) */
    x: 112.4, y: 4,
    vWidth: 7.6, vHeight: 17,
    hLength: 17, hHeight: 7,
    /** rounded outer corners (collision and gravity), smooth-min radius of the inside corner */
    round: 1.5, smooth: 2.2,
    gravity: { g: 10, inner: 6, outer: 9 },
    atmosphere: [120, 170, 255] as const,
    /** half width of the flooded tube; water level below the openings (m) */
    tubeHalf: 0.85,
    freeboard: 0.2,
    /**
     * the plain column (no static pressure) beside the well: x offsets from the right face, bottom height
     * (0.42 m: too narrow for her to fall into)
     */
    column: { left: 2.2, right: 1.78, bottom: 3.6 },
  },

  bridge: {
    /** the bore planet's end: angle on it; the well planet's end: distance from the H arm's tip */
    boreAngle: 0.96,
    ellFromTip: 2.6,
    planks: 28,
    /** chain length over the chord (the sag) */
    slack: 1.018,
    plankThick: 0.13,
  },

  softplay: {
    x: 82, y: -32, radius: 7.5,
    // (a little more reach than most: the tower's platforms stand 2-8 m up)
    gravity: { g: 10, inner: 9, outer: 13 },
    atmosphere: [255, 200, 120] as const,
    /** the pit: centre angle, half width (rad), depth (m) */
    pit: { angle: -0.42, half: 0.55, depth: 2.0 },
    /** the climbing tower beside the pit (counter-clockwise of it): its foot angle and top height */
    tower: { angle: 0.0, height: 8.2 },
    /** the column of full-strength gravity: centre angle (between the pit and the tower), half angle */
    column: { angle: -0.25, half: 1.05 },
    cubes: 64,
    cube: 0.3,
  },
};
