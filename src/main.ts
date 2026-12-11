import { loadSettings } from './config';
import { loadBox2D } from './physics/box2d';
import { Game } from './game';
import { loadImage } from './render/gl';
import { clock } from './math';
import { blockPageZoom } from './pageZoom';
import { avoidThreads } from './platform';

// before anything loads: the loading screen must not be zoomable either
blockPageZoom();

const status = document.getElementById('loading-text')!;
const say = (s: string) => { status.textContent = s; };

/**
 * Cross-origin isolation for static hosts that cannot send COOP/COEP headers: register a service
 * worker that adds them, then reload once. Returns false if the page is still not isolated (the
 * game then falls back to the single threaded compat build).
 */
async function ensureIsolation(): Promise<void> {
  if (avoidThreads()) {
    // no isolation (?coi=0, or iPhone/iPad: see platform.ts): remove a service worker left by an earlier visit
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistrations().then((regs) => { for (const r of regs) void r.unregister(); }).catch(() => {});
    }
    return;
  }
  if (globalThis.crossOriginIsolated) return;
  const params = new URLSearchParams(location.search);
  if (params.get('coi') === '0' || !('serviceWorker' in navigator) || !isSecureContext) return;
  const reloadedKey = 'coi-sw-reloaded';
  try {
    const registration = await navigator.serviceWorker.register(new URL('coi-serviceworker.js', document.baseURI));
    if (navigator.serviceWorker.controller) {
      // controlled but still not isolated: the worker cannot help (e.g. an extension or the host
      // overrides headers). Don't loop.
      return;
    }
    if (sessionStorage.getItem(reloadedKey)) return;
    const worker = registration.installing ?? registration.waiting ?? registration.active;
    if (worker && worker.state !== 'activated') {
      await new Promise<void>((resolve) => {
        worker.addEventListener('statechange', () => { if (worker.state === 'activated') resolve(); });
        setTimeout(resolve, 3000);
      });
    }
    sessionStorage.setItem(reloadedKey, '1');
    say('enabling threads (cross-origin isolation)…');
    location.reload();
    await new Promise(() => {}); // wait for the reload
  } catch (e) {
    console.warn('cross-origin isolation service worker failed, falling back to the compat build', e);
  }
}

// surface failures on the loading screen: there is no console on a phone
window.addEventListener('error', (e) => { if (!loaded) say(`Something went wrong:\n${e.message}`); });
window.addEventListener('unhandledrejection', (e) => {
  if (!loaded) say(`Something went wrong:\n${e.reason instanceof Error ? e.reason.message : String(e.reason)}`);
});
let loaded = false;

async function main(): Promise<void> {
  await ensureIsolation();
  const settings = loadSettings();
  say('loading Box2D…');
  const [box2d, orange, tomato] = await Promise.all([
    loadBox2D(settings.flavour, settings.threads, say),
    loadImage(new URL('assets/orange.png', document.baseURI).href),
    loadImage(new URL('assets/tomato.png', document.baseURI).href),
  ]);
  say('building planets…');
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const game = new Game(box2d, settings, canvas, { orange, tomato }, document.getElementById('hud')!);
  // handles for debugging / automated checks from the console
  Object.assign(globalThis, { game, clock });
  game.start();
  loaded = true;
  (globalThis as { __teacupLoaded?: boolean }).__teacupLoaded = true;
  document.getElementById('rescue')!.style.display = 'none';
  document.getElementById('loading')!.classList.add('done');
}

main().catch((e: unknown) => {
  console.error(e);
  say(`Something went wrong:\n${e instanceof Error ? e.message : String(e)}`);
});
