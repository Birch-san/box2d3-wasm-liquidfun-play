// Jump sweep: from every 0.2 rad of every planet, jump standing, running left and running right.
// Only the springboards (skipped here) and the launch points should take her to another planet.
const planets = (new URLSearchParams(location.search).get('planets') || Object.keys(P).join(',')).split(',');
const nearPad = () => g.level.pads.some((p) => Math.hypot(w.x - w.upx * 0.87 - p.x, w.y - w.upy * 0.87 - p.y) < p.reach + 0.3);
for (const name of planets) {
  let left = 0, n = 0, pads = 0, crossed = 0; const where = [];
  for (let a = -Math.PI + 0.03; a < Math.PI; a += 0.2) {
    for (const dir of [0, 1, -1]) {
      drop(name, a);
      if (!w.onGround && !w.swimming) continue;
      if (nearPad()) { pads++; continue; }
      g.input.left = dir > 0; g.input.right = dir < 0;
      g.input.jumpQueued = true; g.input.jumpHeld = true; step(40); g.input.jumpHeld = false; step(130); n++;
      g.input.left = g.input.right = false;
      const end = which();
      // (the rope bridge joins the tunnel and well planets: running across it is the way over)
      const bridged = (name === 'bore' && end === 'ell') || (name === 'ell' && end === 'bore');
      if (bridged) crossed++;
      else if (end !== name) { left++; where.push(`${a.toFixed(2)}/${dir}->${end}`); }
    }
  }
  out.push(`${name}: ${n} jumps (${pads} skipped on springboards), ${left} left the planet${crossed ? ` (${crossed} ran over the rope bridge)` : ''} ${where.join(' ')}`);
}
// high places of the eastern geography: the soft-play tower's diving board (each jump should stay on
// the planet; off the board towards the pit they should come down in it) and the rope bridge
if (g.level.east && planets.includes('softplay')) {
  const S = g.level.east.softplay, p = S.planet, sp = g.east.softplay;
  const mid = [(S.boardTip[0] + S.boardTop[0]) / 2, (S.boardTip[1] + S.boardTop[1]) / 2];
  const spots = [['board tip', S.boardTip], ['board middle', mid], ['board back', S.boardTop]];
  let n = 0, left = 0, pit = 0; const where = [];
  for (const [label, at] of spots) {
    for (const dir of [0, 1, -1]) {
      const a = Math.atan2(at[1] - p.cy, at[0] - p.cx);
      // two kinds: the direction held all the way (steering), and a running jump that lets go of the
      // direction at take-off (where the field alone takes her)
      for (const steer of [true, false]) {
        regionOn('softplay');
        w.teleport(at[0], at[1]); w.upx = Math.cos(a); w.upy = Math.sin(a); w.sync();
        step(50);
        if (!w.onGround) { where.push(`${label}: not standing`); continue; }
        g.input.left = dir > 0; g.input.right = dir < 0;
        if (!steer && dir !== 0) step(12);
        g.input.jumpQueued = true; g.input.jumpHeld = true;
        if (!steer) { step(2); g.input.left = g.input.right = false; }
        step(38); g.input.jumpHeld = false; step(130); n++;
        g.input.left = g.input.right = false;
        step(60);
        const end = which();
        if (end !== 'softplay') { left++; where.push(`${label}/${dir}${steer ? '/steered' : ''}->${end}`); }
        else if (sp.inPit) pit++;
        else where.push(`${label}/${dir}${steer ? '/steered' : ''}: not in the pit`);
      }
    }
  }
  out.push(`softplay tower top: ${n} jumps, ${left} left the planet, ${pit} came down in the pit; the rest: ${where.join(' ')}`);
}
if (g.level.east && planets.includes('bore')) {
  const B = g.level.east.bridge;
  let n = 0, left = 0; const where = [];
  for (let k = 0.1; k < 0.95; k += 0.2) {
    for (const dir of [0, 1, -1]) {
      regionOn('bore'); g.systems.ell.setPaused(false);
      w.teleport(B.ax + (B.bx - B.ax) * k + B.nx * 0.8, B.ay + (B.by - B.ay) * k + B.ny * 0.8);
      w.upx = B.nx; w.upy = B.ny; w.sync();
      step(150);
      if (!w.onGround) { where.push(`${k.toFixed(1)}: not standing`); continue; }
      g.input.left = dir > 0; g.input.right = dir < 0;
      g.input.jumpQueued = true; g.input.jumpHeld = true; step(40); g.input.jumpHeld = false; step(130); n++;
      g.input.left = g.input.right = false;
      const end = which();
      if (end !== 'bore' && end !== 'ell') { left++; where.push(`${k.toFixed(1)}/${dir}->${end}`); }
    }
  }
  out.push(`rope bridge: ${n} jumps, ${left} left the bridge's planets ${where.join(' ')}`);
}
return out;
