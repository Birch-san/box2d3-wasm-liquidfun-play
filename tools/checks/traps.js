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

// The eastern geography's insides: the tunnel planet's shaft and core water ball, the well planet's
// well, elbow and corridor, the soft-play pit and diving board. From each spot, (1) the same test as
// above (hold a direction; else jump, the other way, a pound), and (2) an escape: can she get back out
// onto the planet's surface with the moves the place is designed for (pump with jump in the core; stroke
// up and clamber in the well; walk or jump out of the pit) within 25 s? A spot where either fails is a
// trap.
if (g.level.east) {
  const E = g.level.east;
  const spots = [];
  if (planets.includes('bore')) {
    const B = E.bore, c = B.planet;
    for (const u of [-7, -5, -3, -1.2, 0, 1.2, 3, 5, 7]) {
      for (const v of [0, 0.75, -0.75]) {
        spots.push({ planet: 'bore', label: `shaft u=${u} v=${v}`, x: c.cx + B.ax * u - B.ay * v, y: c.cy + B.ay * u + B.ax * v });
      }
    }
    for (const a of [0.8, 2.4, -2.4]) spots.push({ planet: 'bore', label: `chamber edge ${a}`, x: c.cx + Math.cos(a) * 2.6, y: c.cy + Math.sin(a) * 2.6 });
  }
  if (planets.includes('ell')) {
    const L = E.ell;
    for (const d of [1, 3, 5, 7, 9, 11]) {
      for (const v of [0, 0.5, -0.5]) {
        spots.push({ planet: 'ell', label: `well depth ${d} v=${v}`, x: L.kx + v, y: L.ky + L.level - d });
        spots.push({ planet: 'ell', label: `corridor depth ${d} v=${v}`, x: L.kx - L.level + d, y: L.ky + v });
      }
    }
    spots.push({ planet: 'ell', label: 'elbow', x: L.kx + 0.3, y: L.ky - 0.3 });
    spots.push({ planet: 'ell', label: 'elbow inner', x: L.kx - 0.6, y: L.ky + 0.6 });
  }
  if (planets.includes('softplay')) {
    const S = E.softplay, c = S.planet;
    for (let k = -0.9; k <= 0.91; k += 0.3) {
      const a = S.pitAngle + k * S.pitHalf, r = c.surface(a) + 0.95;
      spots.push({ planet: 'softplay', label: `pit ${k.toFixed(1)}`, x: c.cx + Math.cos(a) * r, y: c.cy + Math.sin(a) * r });
    }
    spots.push({ planet: 'softplay', label: 'board tip', x: S.boardTip[0], y: S.boardTip[1] });
    spots.push({ planet: 'softplay', label: 'board back', x: S.boardTop[0], y: S.boardTop[1] });
  }
  const traps = [], blocked = [], escapes = [];
  let tests = 0;
  const u0 = w.unsticks;
  const place = (sp) => {
    regionOn(sp.planet);
    if (sp.planet === 'bore' || sp.planet === 'ell') { g.systems.bore.setPaused(false); g.systems.ell.setPaused(false); }
    g.warp(sp.planet, 0.5);
    w.teleport(sp.x, sp.y);
    const f = g.physics.field; f.at[0] = sp.x; f.at[1] = sp.y; f.sample();
    const gm = Math.hypot(f.gx, f.gy);
    if (gm > 0.3) { w.upx = -f.gx / gm; w.upy = -f.gy / gm; }
    w.sync();
  };
  /** out: standing on the planet's outer surface (not in the shaft, the tube or the pit) */
  const outside = (sp) => {
    if (!w.onGround || w.swimming) return false;
    if (sp.planet === 'bore') return !g.east.bore.inShaft;
    if (sp.planet === 'ell') return Math.abs(w.x - E.ell.kx) > E.ell.half + 0.4 && Math.abs(w.y - E.ell.ky) > E.ell.half + 0.4;
    return !g.east.softplay.inPit;
  };
  for (const sp of spots) {
    for (const dir of [1, -1]) {
      g.input.left = g.input.right = false;
      place(sp); tests++;
      step(45);
      const x0 = w.x, y0 = w.y;
      g.input.left = dir > 0; g.input.right = dir < 0; step(180);
      if (Math.hypot(w.x - x0, w.y - y0) < 1) {
        let x1 = w.x, y1 = w.y; g.input.jumpQueued = true; g.input.jumpHeld = true; step(20); g.input.jumpHeld = false; step(70);
        const jump = Math.hypot(w.x - x1, w.y - y1);
        x1 = w.x; y1 = w.y; g.input.left = dir < 0; g.input.right = dir > 0; step(150); const rev = Math.hypot(w.x - x1, w.y - y1);
        x1 = w.x; y1 = w.y; g.input.left = g.input.right = false; g.input.poundQueued = true; step(60); const pound = Math.hypot(w.x - x1, w.y - y1);
        const entry = `${sp.label} ${dir > 0 ? 'left' : 'right'}: jump ${jump.toFixed(2)} m, other way ${rev.toFixed(2)} m, pound ${pound.toFixed(2)} m`;
        if (jump < 0.5 && rev < 0.5 && pound < 0.5) traps.push(entry); else blocked.push(entry);
      }
      g.input.left = g.input.right = false;
    }
    // the escape, with the moves the place is designed for
    place(sp); step(30);
    let t = 0, out = false;
    const T = 60 * 25;
    for (; t < T && !out; t++) {
      const phase = Math.floor(t / 90) % 4;
      if (sp.planet === 'bore') {
        // pump with jump while in the shaft; once out of the hole, steer aside to land
        const inside = g.east.bore.inShaft && Math.hypot(w.x - E.bore.planet.cx, w.y - E.bore.planet.cy) < E.bore.planet.radius - 0.3;
        g.input.jumpHeld = inside;
        if (inside && t % 30 === 0) g.input.jumpQueued = true;
        g.input.right = !inside; g.input.left = false;
      } else if (sp.planet === 'ell') {
        // stroke up (jump held), and at the surface clamber: a direction held, a jump press now and then
        g.input.jumpHeld = true;
        if (t % 45 === 0) g.input.jumpQueued = true;
        g.input.left = phase < 2; g.input.right = phase >= 2;
      } else {
        // walk out one way, then the other, with a jump now and then
        g.input.left = phase < 2; g.input.right = phase >= 2;
        if (t % 70 === 0) { g.input.jumpQueued = true; g.input.jumpHeld = true; }
        if (t % 70 === 30) g.input.jumpHeld = false;
      }
      step(1);
      if (t > 30 && outside(sp)) out = true;
    }
    g.input.left = g.input.right = g.input.jumpHeld = false;
    escapes.push(`${sp.label}: ${out ? `out in ${(t / 60).toFixed(1)} s` : 'NOT OUT in 25 s'}`);
    if (!out) traps.push(`${sp.label}: no way out in 25 s (at ${w.x.toFixed(1)}, ${w.y.toFixed(1)})`);
  }
  report.eastInsides = { tests: tests + spots.length, traps, blockedButEscapable: blocked, escapes, lastResortUnsticks: w.unsticks - u0 };
}
return report;
