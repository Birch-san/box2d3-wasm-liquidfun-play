// Screenshots of scripted moments: node tools/checks/shot.mjs <url> <out.jpg> <setup.js | -e "js"> [more shots...]
// Launches a headless Chromium-family browser (as run.mjs), waits for the game, then for each shot
// evaluates its setup (an async function body with `g` = window.game, `w` = g.witch, `wait(ms)`; the
// frame loop keeps running, so the picture is a live frame) and captures the page as a JPEG.
//   node tools/checks/shot.mjs http://localhost:5182/ docs/screenshots/x.jpg -e "g.warp('bore', 0.5); await wait(3000)"
// Pairs of <out> <setup> can be repeated; the setups run in order in the same page.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url, ...rest] = process.argv.slice(2);
const shots = [];
for (let i = 0; i < rest.length;) {
  const out = rest[i++];
  let code = rest[i++];
  if (code === '-e') code = rest[i++];
  else code = readFileSync(code, 'utf8');
  shots.push({ out, code });
}
const PORT = 9400 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'shot-'));
const size = process.env.SIZE ?? '1280,800';
const edge = spawn(process.env.BROWSER ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', [
  '--headless=new', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run',
  '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', `--window-size=${size}`, 'about:blank'], { stdio: 'ignore' });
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
const events = [];
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  else if (msg.method) events.push(msg);
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url });
const evaluate = async (expr) => {
  const res = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout: 600000 });
  if (res.result?.exceptionDetails) console.log('EXCEPTION', res.result.exceptionDetails.exception?.description ?? JSON.stringify(res.result.exceptionDetails));
  return res.result?.result?.value;
};
for (let i = 0; i < 120; i++) {
  await new Promise((r) => setTimeout(r, 300));
  if (await evaluate('!!(window.game && game.physics.stats.steps > 10)')) break;
}
for (const s of shots) {
  const v = await evaluate(`(async () => { const g = window.game, w = g.witch; const wait = (ms) => new Promise((r) => setTimeout(r, ms)); ${s.code} })()`);
  if (v !== undefined) console.log(s.out, JSON.stringify(v));
  const shot = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
  writeFileSync(s.out, Buffer.from(shot.result.data, 'base64'));
  console.log('wrote', s.out);
}
const errs = events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text);
if (errs.length) console.log('page exceptions:\n' + errs.slice(-5).join('\n'));
ws.close();
cleanup();
process.exit(0);
