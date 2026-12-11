// Turnaround: on flat ground, run at full speed one way for 1.5 s, then hold the other way; report the
// time until her ground speed in the new direction reaches walking speed (3 m/s) and full speed
// (90%), how long the skid pose showed, and when her facing changed. Both directions, several planets.
// Also from a slow walk (1.5 m/s: no skid, an instant turn).
const results = [];
const run = (planet, angle, dir, startSpeed) => {
  drop(planet, angle, 70);
  g.input.right = dir > 0; g.input.left = dir < 0;
  if (startSpeed >= 6) step(90);
  else { for (let i = 0; i < 200 && Math.abs(w.walkSpeed) < startSpeed; i++) step(1); }
  const v0 = w.walkSpeed;
  g.input.right = dir < 0; g.input.left = dir > 0;
  let t = 0, tWalk = -1, tFull = -1, skidSteps = 0, tFacing = -1;
  for (; t < 120; t++) {
    step(1);
    if (w.skidding) skidSteps++;
    if (tFacing < 0 && w.facing === -dir) tFacing = t + 1;
    const vNew = -dir * w.walkSpeed;
    if (tWalk < 0 && vNew >= 3) tWalk = t + 1;
    if (tFull < 0 && vNew >= 0.9 * w.maxSpeed) { tFull = t + 1; break; }
  }
  g.input.right = g.input.left = false;
  step(30);
  const ms = (n) => (n < 0 ? null : Math.round((n * 1000) / 60));
  return { planet, dir, v0: +v0.toFixed(2), toWalkMs: ms(tWalk), toFullMs: ms(tFull), skidMs: ms(skidSteps), facingAfterMs: ms(tFacing) };
};
for (const [planet, angle] of [['orange', 1.2], ['ocean', 1.9], ['bubble', 2.6], ['weather', 0.9]]) {
  for (const dir of [1, -1]) results.push(run(planet, angle, dir, 6.5));
}
results.push(run('orange', 1.2, 1, 1.5));
return results;
