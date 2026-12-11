// Input latency and frame-time diagnosis in a real browser (headless Chromium-family, as run.mjs):
//   node tools/checks/latency.mjs <url> [--area=orange] [--presses=40] [--warmup=8] [--cpu=4]
//     [--gpu=metal|swiftshader] [--window=1280,800] [--scale=1] [--touch] [--trace]
// Warps to the area, waits, then sends key presses (ArrowLeft / ArrowRight down and up, 200–400 ms
// apart; with --touch, finger taps on the canvas instead) and reports:
// - the game's own measurements (src/perf.ts, src/render/gpuGate.ts): input → frame submitted and
//   input → GPU done (mean, max), fps, CPU per frame, the GPU-not-ready / skipped fractions, the
//   diagnosis and the render scale;
// - the browser's Event Timing API (keydown / pointerdown entries: event to the next frame presented
//   after the handlers ran, rounded to 8 ms, only reported from 16 ms). Its "next frame" is not
//   necessarily one with the game's response in it (a frame the GPU guard skipped presents nothing
//   new), so it is a cross-check for the guard-off case, not the main number.
// --cpu=N throttles the page's main thread N times (DevTools protocol). --gpu=swiftshader renders WebGL
// on the CPU (a slow GPU); --scale sets the device pixel ratio. --trace prints the monitor every second.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const url = args[0];
const flag = (name, def) => {
  const a = args.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  if (!a) return def;
  const v = a.split('=')[1];
  return v === undefined ? true : v;
};
const area = flag('area', 'orange');
const presses = Number(flag('presses', 40));
const warmup = Number(flag('warmup', 8));
const cpu = Number(flag('cpu', 1));
const gpu = flag('gpu', 'metal');
const [ww, wh] = String(flag('window', '1280,800')).split(',').map(Number);
const scale = Number(flag('scale', 1));
const touch = !!flag('touch', false);
const trace = !!flag('trace', false);

const PORT = 9400 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'latency-'));
const gpuFlags = gpu === 'swiftshader'
  ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu']
  : ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'];
const edge = spawn(process.env.BROWSER ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', [
  '--headless=new', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run',
  ...gpuFlags, `--window-size=${ww},${wh}`, `--force-device-scale-factor=${scale}`, 'about:blank'], { stdio: 'ignore' });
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
const r2 = (k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);

await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
for (let i = 0; i < 160; i++) {
  await sleep(0.5);
  try { if (await evaluate('!!(window.game && game.physics.stats.steps > 30)')) break; } catch {}
}
const hasPerf = await evaluate('!!game.perf');
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 20, y: wh - 20, button: 'left', clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 20, y: wh - 20, button: 'left', clickCount: 1 });
await evaluate(`(() => { const w = game.warps.find((x) => x.name === ${JSON.stringify(area)}) || game.warps[0]; game.warp(w.name, w.angle); return 1; })()`);
if (cpu > 1) await send('Emulation.setCPUThrottlingRate', { rate: cpu });
const t0 = Date.now();
if (trace) {
  while ((Date.now() - t0) / 1000 < warmup) {
    await sleep(1);
    console.log(JSON.stringify(await evaluate(`(() => { const p = game.perf; return p ? { t: ${'performance.now() / 1000'}, fps: p.fps, bound: p.diagnosis(),
      phys: p.physicsMs, render: p.renderMs, load: p.load, physLoad: p.physicsLoad, notReady: p.gpuNotReady, over: p.gpuOverloaded, skipped: p.skippedFrac,
      dpr: game.renderer.dpr, size: game.renderer.width + 'x' + game.renderer.height } : { frames: game.frames }; })()`), r2));
  }
} else {
  await sleep(warmup);
}

// measurement window
await evaluate(`(() => {
  window.__lat = { et: [], f0: game.frames, s0: game.physics.stats.steps, t0: performance.now() };
  try {
    const po = new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.name === 'keydown' || e.name === 'pointerdown') window.__lat.et.push(e.duration); });
    po.observe({ type: 'event', durationThreshold: 16 });
  } catch {}
  if (game.perf) {
    game.perf.inputToFrame.reset(); game.perf.touchToFrame.reset(); game.gate.latency.reset();
    const g = game.gate, s = game.loop.stats;
    window.__lat.c0 = [g.checks, g.notReady, g.overloaded, g.skipped, s[1], s[2], s[3], s[0]];
  }
  return 1; })()`);
const cx = Math.round(ww / 2), cy = Math.round(wh / 2);
for (let i = 0; i < presses; i++) {
  if (touch) {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy }] });
    await sleep(0.06);
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    const key = i % 2 ? 'ArrowRight' : 'ArrowLeft', code = key, vk = i % 2 ? 39 : 37;
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk });
    await sleep(0.06);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  }
  await sleep(0.2 + Math.random() * 0.2);
}
await sleep(0.5);
const res = await evaluate(`(() => {
  const L = window.__lat, span = (performance.now() - L.t0) / 1000;
  const et = L.et.slice().sort((a, b) => a - b);
  const out = { area: ${JSON.stringify(area)}, cpuThrottle: ${cpu}, gpu: ${JSON.stringify(gpu)}, flavour: game.loaded.flavour, threads: game.loaded.threads,
    fps: (game.frames - L.f0) / span, stepsPerSec: (game.physics.stats.steps - L.s0) / span, size: game.renderer.width + 'x' + game.renderer.height, dpr: game.renderer.dpr,
    eventTiming: et.length ? { n: et.length, mean: et.reduce((a, b) => a + b, 0) / et.length, p50: et[Math.floor(et.length / 2)], max: et[et.length - 1] } : 'none >= 16 ms' };
  if (game.perf) {
    const p = game.perf, g = game.gate, s = game.loop.stats, c = L.c0, checks = g.checks - c[0], rendered = s[1] - c[4];
    Object.assign(out, {
      guard: g.mode, marker: g.useQuery ? 'query' : 'fence', adaptive: p.adaptive, changes: p.changes, diagnosis: p.diagnosis(),
      inputToFrame: { n: p.inputToFrame.count, mean: p.inputToFrame.mean(), max: p.inputToFrame.max() },
      touchToFrame: { n: p.touchToFrame.count, mean: p.touchToFrame.mean(), max: p.touchToFrame.max() },
      inputToGpuDone: { n: g.latency.count, mean: g.latency.mean(), max: g.latency.max() },
      physicsMsPerTick: (s[2] - c[5]) / (s[0] - c[7]), renderMsPerFrame: (s[3] - c[6]) / rendered, physicsLoad: p.physicsLoad, load: p.load,
      gpuNotReady: (g.notReady - c[1]) / checks, gpuOverloaded: (g.overloaded - c[2]) / checks, skipped: (g.skipped - c[3]) / checks,
      forced: g.forced, lost: g.lost });
  }
  return out; })()`);
console.log(JSON.stringify(res, r2));
ws.close();
cleanup();
process.exit(0);
