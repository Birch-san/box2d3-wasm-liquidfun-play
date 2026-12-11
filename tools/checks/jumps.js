// Jump sweep: from every 0.2 rad of every planet, jump standing, running left and running right.
// Only the springboards (skipped here) and the launch points should take her to another planet.
const planets = (new URLSearchParams(location.search).get('planets') || Object.keys(P).join(',')).split(',');
const nearPad = () => g.level.pads.some((p) => Math.hypot(w.x - w.upx * 0.87 - p.x, w.y - w.upy * 0.87 - p.y) < p.reach + 0.3);
for (const name of planets) {
  let left = 0, n = 0, pads = 0; const where = [];
  for (let a = -Math.PI + 0.03; a < Math.PI; a += 0.2) {
    for (const dir of [0, 1, -1]) {
      drop(name, a);
      if (!w.onGround && !w.swimming) continue;
      if (nearPad()) { pads++; continue; }
      g.input.left = dir > 0; g.input.right = dir < 0;
      g.input.jumpQueued = true; g.input.jumpHeld = true; step(40); g.input.jumpHeld = false; step(130); n++;
      g.input.left = g.input.right = false;
      const end = which(); if (end !== name) { left++; where.push(`${a.toFixed(2)}/${dir}->${end}`); }
    }
  }
  out.push(`${name}: ${n} jumps (${pads} skipped on springboards), ${left} left the planet ${where.join(' ')}`);
}
return out;
