// Every springboard: stand on it, jump (hold to fly), and see where she lands.
for (const pad of g.level.pads) {
  g.warp('orange', 2);
  w.teleport(pad.x + pad.upx * 0.9, pad.y + pad.upy * 0.9); w.upx = pad.upx; w.upy = pad.upy; w.sync(); step(12);
  const from = which();
  g.input.jumpQueued = true; g.input.jumpHeld = true; step(1); const launched = w.flight > 0;
  step(120); g.input.jumpHeld = false; step(400);
  const landed = which(); step(300);
  out.push(`${from} -> ${pad.to}: launched ${launched}, landed on ${landed} ${w.onGround ? '(standing)' : '(airborne)'}, 5 s later on ${which()}`);
}
return out;
