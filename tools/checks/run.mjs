// Scripted checks in a real browser: node tools/checks/run.mjs <url> <check> [flags]
// Launches a headless Chromium-family browser (BROWSER, default: Microsoft Edge on macOS) with a
// temporary profile, waits for the game, evaluates tools/checks/lib.js + <check>.js (an async function
// body) in the page and prints the JSON result. Checks drive the game deterministically: the frame
// loop is stopped and fixed steps are run from the script (game.loop.hooks.step()).
//   node tools/checks/run.mjs http://localhost:5173/ shoreline     (beach planet: shore and sea floor)
//   node tools/checks/run.mjs http://localhost:5173/ traps          (every planet: input but no movement)
//   node tools/checks/run.mjs http://localhost:5173/ jumps          (every planet: jumps that leave it)
//   node tools/checks/run.mjs http://localhost:5173/ boat           (mooring rope, untie, sailing)
//   node tools/checks/run.mjs http://localhost:5173/ pads           (every springboard route)
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const [url, check, ...flags] = process.argv.slice(2);
const scriptFile = join(here, check + '.js');
const PORT = Number(process.env.PORT ?? (9400 + Math.floor(Math.random() * 500)));
const profile = mkdtempSync(join(tmpdir(), 'checks-'));
const edge = spawn(process.env.BROWSER ?? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', [
  '--headless=new', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--no-first-run',
  '--enable-precise-memory-info', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist',
  '--window-size=1280,800', ...flags, 'about:blank'], { stdio: ['ignore', process.env.EDGE_OUT ? 'inherit' : 'ignore', process.env.EDGE_OUT ? 'inherit' : 'pipe'] });
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { edge.kill('SIGKILL'); process.exit(1); });
process.on('exit', () => { try { edge.kill('SIGKILL'); } catch {} try { rmSync(profile, { recursive: true, force: true }); } catch {} });
process.on('uncaughtException', (e) => { console.log('harness error', e); try { edge.kill('SIGKILL'); } catch {} process.exit(1); });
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
await new Promise((r) => setTimeout(r, Number(process.env.WAIT ?? 3000)));
const script = readFileSync(join(here, 'lib.js'), 'utf8') + '\n' + readFileSync(scriptFile, 'utf8');
const res = await send('Runtime.evaluate', { expression: `(async () => { ${script} })()`, awaitPromise: true, returnByValue: true, timeout: 3600000 });
if (res.result?.exceptionDetails) console.log('EXCEPTION', JSON.stringify(res.result.exceptionDetails.exception?.description ?? res.result.exceptionDetails, null, 1));
console.log(JSON.stringify(res.result?.result?.value ?? res.result, null, 1));
const errs = events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text);
if (errs.length) console.log('page exceptions:\n' + errs.slice(-5).join('\n'));
const logs = events.filter((e) => e.method === 'Runtime.consoleAPICalled').map((e) => e.params.type + ': ' + e.params.args.map((a) => a.value ?? a.description).join(' '));
if (logs.length) console.log('console:\n' + logs.slice(-15).join('\n'));
ws.close();
edge.kill();
process.exit(0);
