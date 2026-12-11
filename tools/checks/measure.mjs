// Measurements per area in a real browser (headless Chromium-family, as run.mjs):
//   node tools/checks/measure.mjs <url> [area,area...] [--garbage] [--seconds=15] [--warmup=7]
// For each area (a warp target: orange, escher, ocean, dam, volcano, weather, bubble, or "all" for
// ?nopause=1 style everything) it warps there, waits for the warm-up, then samples every frame for the
// given seconds: b2World_Step time (mean, p95), the field pass, the render CPU, fps and the particles of
// the running systems. With --garbage it instead records the JS garbage with the sampling heap profiler
// (objects already collected included) over the window and reports bytes per frame and the top
// allocation sites. A click on the canvas first starts the sound (the audio path is part of the frame).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const url = args[0];
const areas = (args[1] && !args[1].startsWith('--') ? args[1] : 'orange,escher,ocean,dam,volcano,weather,bubble').split(',');
const flag = (name, def) => {
  const a = args.find((x) => x.startsWith(`--${name}`));
  if (!a) return def;
  const v = a.split('=')[1];
  return v === undefined ? true : Number(v);
};
const garbage = flag('garbage', false);
const seconds = flag('seconds', garbage ? 30 : 15);
const warmup = flag('warmup', garbage ? 45 : 7);
const PORT = 9400 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'measure-'));
const edge = spawn(process.env.BROWSER ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', [
  '--headless=new', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run',
  '--enable-precise-memory-info', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist',
  '--window-size=1280,800', 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { try { edge.kill('SIGKILL'); } catch {} try { rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on('exit', cleanup);
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { cleanup(); process.exit(1); });

let wsUrl;
for (let i = 0; i < 150 && !wsUrl; i++) {
  await new Promise((r) => setTimeout(r, 200));
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
  } catch {}
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => {
  const res = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) throw new Error(JSON.stringify(res.result.exceptionDetails));
  return res.result?.result?.value;
};
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
for (let i = 0; i < 120; i++) {
  await sleep(0.5);
  try { if (await evaluate('!!(window.game && game.physics.stats.steps > 30)')) break; } catch {}
}
const info = await evaluate(`({ flavour: game.loaded.flavour, threads: game.loaded.threads, w: game.renderer.width, h: game.renderer.height, quality: game.settings.quality })`);
// a click: a user gesture, which starts the sound
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 640, y: 400, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 640, y: 400, button: 'left', clickCount: 1 });
await sleep(1);
const sound = await evaluate(`game.sound ? { live: game.sound.engine.live, shared: game.sound.engine.shared, status: game.sound.engine.status } : 'none'`);
console.log(JSON.stringify({ url, ...info, sound }));

const results = [];
for (const area of areas) {
  await evaluate(`(() => { const w = game.warps.find((x) => x.name === ${JSON.stringify(area)}) || game.warps[0]; game.warp(w.name, w.angle); return 1; })()`);
  await sleep(warmup);
  if (!garbage) {
    // per frame samples (the sampler itself allocates: not run in the garbage pass)
    await evaluate(`(() => {
      const s = window.__m = { step: [], field: [], render: [], t0: performance.now(), f0: game.frames, running: 0 };
      const tick = () => { if (!window.__m) return; s.step.push(game.physics.stats.stepMs); s.field.push(game.physics.field.particlePassMs);
        s.render.push(game.frameMs); requestAnimationFrame(tick); };
      requestAnimationFrame(tick); return 1; })()`);
    await sleep(seconds);
    const r = await evaluate(`(() => { const s = window.__m; window.__m = null;
      const q = (a, p) => { const b = a.slice().sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]; };
      const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
      let running = 0; for (const p of game.systemList) if (!p.paused) running += p.count;
      return { area: ${JSON.stringify(area)}, running, fps: (game.frames - s.f0) / ((performance.now() - s.t0) / 1000),
        stepMean: mean(s.step), stepP95: q(s.step, 0.95), fieldMean: mean(s.field), renderMean: mean(s.render),
        heapGrowths: game.heapGrowths }; })()`);
    results.push(r);
    console.log(JSON.stringify(r, (k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
  } else {
    const f0 = await evaluate('game.frames');
    await send('HeapProfiler.enable');
    await send('HeapProfiler.collectGarbage');
    await send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    await sleep(seconds);
    const prof = await send('HeapProfiler.stopSampling');
    const f1 = await evaluate('game.frames');
    const sites = new Map();
    let total = 0, game = 0, vendor = 0;
    const name = (cf) => `${cf.functionName || '(anonymous)'} ${cf.url.replace(/^.*\/(src|node_modules|vendor|assets)\//, '$1/')}:${cf.lineNumber + 1}`;
    const walk = (n, caller) => {
      const cf = n.callFrame;
      // native frames (":0") are named with their caller
      const here = cf.url ? name(cf) : `${cf.functionName || '(native)'} <- ${caller}`;
      const self = n.selfSize;
      if (self > 0) {
        total += self;
        const owner = cf.url ? cf.url : caller;
        if (/(^|\/)src\//.test(owner) || owner.includes('assets/index')) game += self;
        else if (/(^|\/)vendor\//.test(owner)) vendor += self;
        sites.set(here, (sites.get(here) ?? 0) + self);
      }
      for (const c of n.children) walk(c, cf.url ? name(cf) : caller);
    };
    walk(prof.result.profile.head, '(root)');
    const frames = f1 - f0;
    const top = [...sites.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${(v / frames).toFixed(0)} B/frame ${k}`);
    // game: allocations in the game's own sources; box2d: in the vendored box2d3-wasm glue (the threaded
    // build's wait loop); total: everything sampled in the page
    const r = { area, frames, gameBytesPerFrame: Math.round(game / frames), box2dBytesPerFrame: Math.round(vendor / frames),
      totalBytesPerFrame: Math.round(total / frames), top };
    results.push(r);
    console.log(JSON.stringify(r, null, 1));
  }
}
ws.close();
cleanup();
process.exit(0);
