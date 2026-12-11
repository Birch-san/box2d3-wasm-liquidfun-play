// The materials showcase, as data: three planets in the west of the cosmos (x < -65, well clear of the
// older planets' gravity fields), reached by springboard from the seasons planet:
//   seasons <-> the alchemist's lab <-> the toy atelier <-> the frost peak
// - the alchemist's lab: liquid gold poured from a crucible and quenched into nuggets in a basin whose
//   water boils to steam and condenses again under a cold glass dome (a water cycle); a bog that bubbles
//   methane, and a torch that sets it alight; a density column of mercury, water and oil, and a mercury
//   dish (its own particle system: strong surface tension);
// - the toy atelier: thick paint in three vats and a splat canvas (colour mixing, sticky), rubber balls
//   and blocks (elastic groups) to bounce on, and a spring net beside an elastic strip;
// - the frost peak: a gravel scree that avalanches, and snow that falls, drifts in the mountain wind,
//   takes footprints and packs into snowballs.
// Units: metres, angles in radians (0 = +x, counter-clockwise). Particle budgets are at quality "high".

export const MATERIALS = {
  budget: {
    /** the lab: liquid gold in the crucible's pour, the quench basin's water, steam, the bog */
    /** room for gold poured from the crucible over the tub's nuggets (the tub's fill is quench) */
    gold: 260,
    quench: 520,
    bog: 420,
    methane: 150,
    /** the lab's mercury system: the density column (mercury, water, oil) and the mercury dish */
    columnMercury: 120,
    columnWater: 190,
    columnOil: 150,
    dish: 300,
    /** the atelier: three paint vats, the rubber toys, the spring net and the elastic strip */
    paintVat: 230,
    rubber: 1,
    springs: 1,
    /** the frost peak: the scree and the snow */
    gravel: 900,
    snow: 1300,
    snowfall: 260,
  },

  /** the alchemist's lab: dark stone, brass, glass tiles */
  lab: {
    x: -80, y: -45, radius: 10,
    gravity: { g: 10, inner: 7, outer: 10 },
    atmosphere: [150, 110, 255] as const,
    /** crucible, quench basin and the cold dome above it: centre angle, basin half width (m), depth (m) */
    gold: { angle: 0.92, half: 1.45, depth: 1.25 },
    /** the bog: centre angle, half width (m), depth (m); the torch beside it (arc offset, m) */
    bog: { angle: -2.45, half: 1.5, depth: 1.3, torch: 2.2 },
    /** the density column (mercury, water, oil): centre angle, inner half width, height (m) */
    column: { angle: 2.62, half: 0.8, height: 2.7 },
    /** the mercury dish: centre angle, half width (m), depth (m) */
    dish: { angle: -1.2, half: 1.5, depth: 0.55 },
  },

  /** the toy atelier: a painted wooden planetoid */
  atelier: {
    x: -85, y: 0, radius: 9,
    gravity: { g: 10, inner: 7, outer: 10 },
    atmosphere: [255, 200, 120] as const,
    /** three paint vats (red, yellow, blue) on stands (she walks under them), the splat canvas beside them */
    vats: { angle: 0.12, half: 0.55, depth: 0.78, gap: 1.5, height: 1.62 },
    canvas: { angle: -0.55, height: 3.4, width: 0.3 },
    /** the rubber pen: centre angle, half width (m), wall height */
    pen: { angle: 2.55, half: 3.1, wall: 0.7 },
    /** the spring hammock and the elastic bridge side by side: centre angle, span of each (m), height */
    springs: { angle: -2.55, half: 2.1, net: 1.85, strip: 1.85 },
  },

  /** the frost peak: a snowy mountain with a gravel scree */
  peak: {
    x: -80, y: 45, radius: 8.5,
    // strong up to 9 m: the summit stands 4.6 m above the idealised circle
    gravity: { g: 10, inner: 9.5, outer: 12.5 },
    atmosphere: [190, 225, 255] as const,
    /** the mountain: centre angle (the summit), half width (rad), height (m) */
    mountain: { angle: Math.PI / 2 + 0.05, half: 0.95, height: 4.6 },
    /** the scree (gravel) on the east flank, the snowfield on the west flank and the drift hollow */
    scree: { from: 0.72, to: 1.36 },
    snow: { from: 1.72, to: 2.62 },
    hollow: { angle: 2.86, half: 0.2, depth: 0.7 },
    cloudHeight: 6.0,
  },
};
