// "Input but no movement" sweep: on every planet, from every 0.12 rad, hold left / right for 3 s. If she
// moves less than 1 m, try a jump with the direction held, the other direction, and a ground pound.
// A trap is a spot where none of them moves her 0.5 m (the soft-lock the beach hill used to have).
// The beach planet is also swept in the sea (surface, mid water, just above the sea floor).
const planets = (new URLSearchParams(location.search).get('planets') || Object.keys(P).join(',')).split(',');
const report = {};
for (const name of planets) {
  const p = P[name];
  const depths = name === 'ocean' ? ['land', 'surface', 'mid', 'floor'] : ['land'];
  const traps = [], blocked = [];
  let tests = 0, unsticks = 0;
  for (let a = -Math.PI; a < Math.PI - 1e-6; a += 0.12) {
    for (const depth of depths) {
      for (const dir of [1, -1]) {
        g.input.left = g.input.right = false;
        if (depth === 'land') drop(name, a, 40);
        else {
          const surf = p.surface(a);
          const r = depth === 'surface' ? 12.1 : depth === 'mid' ? 11.0 : surf + 0.95;
          if (r < surf + 0.95 || (depth !== 'surface' && r > 11.6)) continue;
          g.warp(name, a); w.teleport(p.cx + Math.cos(a) * r, p.cy + Math.sin(a) * r);
        }
        g.witchAnim.skin = (tests & 1) ? 'witch' : 'magical';
        tests++;
        step(45);
        g.time += (tests * 0.37) % 4.2; // different tides / wave phases
        const u0 = w.unsticks, x0 = w.x, y0 = w.y;
        g.input.left = dir > 0; g.input.right = dir < 0; step(180);
        unsticks += w.unsticks - u0;
        if (Math.hypot(w.x - x0, w.y - y0) >= 1) continue;
        const at = `${name} ${a.toFixed(2)} ${depth} ${dir > 0 ? 'left' : 'right'}`;
        let x1 = w.x, y1 = w.y; g.input.jumpQueued = true; g.input.jumpHeld = true; step(20); g.input.jumpHeld = false; step(70);
        const jump = Math.hypot(w.x - x1, w.y - y1);
        x1 = w.x; y1 = w.y; g.input.left = dir < 0; g.input.right = dir > 0; step(150); const rev = Math.hypot(w.x - x1, w.y - y1);
        x1 = w.x; y1 = w.y; g.input.left = g.input.right = false; g.input.poundQueued = true; step(60); const pound = Math.hypot(w.x - x1, w.y - y1);
        const entry = `${at}: jump ${jump.toFixed(2)} m, other way ${rev.toFixed(2)} m, pound ${pound.toFixed(2)} m`;
        if (jump < 0.5 && rev < 0.5 && pound < 0.5) traps.push(entry); else blocked.push(entry);
      }
    }
  }
  g.input.left = g.input.right = false;
  report[name] = { tests, traps, blockedButEscapable: blocked, lastResortUnsticks: unsticks };
}
return report;
