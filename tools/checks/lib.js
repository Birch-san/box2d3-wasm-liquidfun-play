// Shared prelude of the checks: wait for the game, stop its frame loop, helpers.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 120; i++) { if (window.game?.physics?.stats.steps > 10) break; await wait(300); }
if (!window.game?.physics) return 'the game did not start: ' + document.body.innerText.slice(0, 400);
const g = window.game; g.loop.stop(); clock[0] = 1 / 60; clock[1] = 1 / 60;
const w = g.witch;
const step = (n) => { for (let i = 0; i < n; i++) g.loop.hooks.step(); };
const P = g.level.planets;
/** the planet whose surface she is closest to */
const which = () => { let best = '', bd = 1e9; for (const [n, p] of Object.entries(P)) { const d = Math.hypot(w.x - p.cx, w.y - p.cy) - p.surface(Math.atan2(w.y - p.cy, w.x - p.cx)); if (d < bd) { bd = d; best = n; } } return best; };
/**
 * the frame loop is stopped, so the view never culls the particle systems: run the one of the planet's
 * region (its gum, mud, foam act on her) and pause the others
 */
const regionOn = (name) => { const p = P[name]; const sys = g.systemAt(p.cx, p.cy); for (const s of g.systemList) s.setPaused(s !== sys && !(s !== g.systems.hub && s.contains(p.cx, p.cy, 0))); };
/** drop her on a planet at an angle (from above the tallest feature: warps land just above the outline) */
const drop = (name, a, settle = 55) => { regionOn(name); g.warp(name, a); const p = P[name]; const r = p.surface(a) + 4.2; w.teleport(p.cx + Math.cos(a) * r, p.cy + Math.sin(a) * r); step(settle); };
const out = [];
