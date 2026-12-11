// Mooring rope, untie and sailing: 2 minutes of bobbing and 12 boarding jumps must not snap the rope;
// sailing off hard, a ground pound on the seaward end and a magic pull each must; the post unties it;
// aboard, the boat sails past the sea arch to the beach and back; re-mooring restores it.
const B = g.boat;
const O = P.ocean;
const bo = 4 * B.rope.boat.index, xf = g.physics.xf;
const boatPos = () => [xf[bo], xf[bo + 1]];
const bth = () => Math.atan2(xf[bo + 1] - O.cy, xf[bo] - O.cx);
const board = () => { const [x, y] = boatPos(); const a = Math.atan2(y - O.cy, x - O.cx); w.teleport(x + Math.cos(a) * 2.3, y + Math.sin(a) * 2.3); step(80); };
const res = {};
g.warp('ocean', 0.3); step(60);
// 1. two minutes of idle bobbing, then repeated boarding jumps
step(60 * 120); res.idle120 = `broke=${B.brokeAt} max=${B.maxForce.toFixed(1)} sustained=${B.maxSustained.toFixed(1)}`;
for (let k = 0; k < 12; k++) { board(); g.input.jumpQueued = true; step(60); }
res.boarding12 = `broke=${B.brokeAt} sustained=${B.maxSustained.toFixed(1)}`;
// 2. snaps: sailing away hard while moored
board(); res.aboard = B.aboard.toFixed(2);
let t = 0; g.input.right = true; while (B.moored && t < 900) { step(1); t++; } g.input.right = false;
res.snapSail = `broke at joint ${B.brokeAt} after ${(t / 60).toFixed(2)} s`;
step(120); B.remoor(); step(120);
// ground pound on the seaward end
t = 0; let pounds = 0;
while (B.moored && pounds < 6) {
  const [x, y] = boatPos(); const a = Math.atan2(y - O.cy, x - O.cx); const tx = Math.sin(a), ty = -Math.cos(a);
  w.teleport(x + Math.cos(a) * 4 + tx * 1.4, y + Math.sin(a) * 4 + ty * 1.4); step(20); g.input.poundQueued = true; pounds++;
  for (let i = 0; i < 80 && B.moored; i++) step(1);
}
res.snapPound = `broke=${B.brokeAt} after ${pounds} pound(s)`;
step(120); B.remoor(); step(60);
// magic pull seaward
w.teleport(O.cx + Math.cos(0.3) * 15, O.cy + Math.sin(0.3) * 15); step(60);
{
  t = 0; g.input.mouseInside = true; g.input.attract = true;
  while (B.moored && t < 600) { const [x, y] = boatPos(); const a = Math.atan2(y - O.cy, x - O.cx); g.mouseWorld[0] = x + Math.sin(a) * 2.5; g.mouseWorld[1] = y - Math.cos(a) * 2.5; step(1); t++; }
  g.input.attract = false; g.input.mouseInside = false;
}
res.snapMagic = `broke=${B.brokeAt} after ${(t / 60).toFixed(2)} s`;
step(120); B.remoor(); step(60);
// 3. untie at the post
const pb = B.rope.postBase; const pa = Math.atan2(pb[1] - O.cy, pb[0] - O.cx);
g.warp('ocean', pa + 0.03); step(90); res.nearPost = B.nearPost();
g.input.useQueued = true; step(2); res.untie = `untied=${B.untied} broke=${B.brokeAt}`;
// 4. a lap: aboard, sail clockwise past the sea arch to the beach, then back
board(); const th0 = bth(); res.lapStart = `boat th=${th0.toFixed(2)} aboard=${B.aboard.toFixed(2)}`;
const track = [];
g.input.right = true; let unwrapped = 0, prev = th0;
for (let i = 0; i < 60 * 40; i++) {
  step(1); const th = bth(); let d = th - prev; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; unwrapped += d; prev = th;
  if (i % 120 === 0) track.push(`${th.toFixed(2)}${B.aboard > 0 ? '' : '(off)'}`);
  if (unwrapped < -(2 * Math.PI - 1.45)) break;
}
g.input.right = false;
res.lapOut = `travelled ${unwrapped.toFixed(2)} rad, boat th=${bth().toFixed(2)}, still aboard=${B.aboard > 0}; track ${track.join(' ')}`;
const track2 = []; g.input.left = true; unwrapped = 0; prev = bth();
for (let i = 0; i < 60 * 40; i++) {
  step(1); const th = bth(); let d = th - prev; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; unwrapped += d; prev = th;
  if (i % 120 === 0) { track2.push(`${th.toFixed(2)}${B.aboard > 0 ? '' : '(off)'} s${B.sailing}`); }
  if (unwrapped > (2 * Math.PI - 1.45)) break;
}
g.input.left = false;
res.lapBack = `travelled ${unwrapped.toFixed(2)} rad, boat th=${bth().toFixed(2)}, aboard=${B.aboard > 0}; track ${track2.join(' ')}`;
// 5. re-moor
B.remoor(); step(240); res.remoor = `moored=${B.moored} boat th=${bth().toFixed(2)} sustained since=${B.maxSustained.toFixed(1)}`;
return res;
