// Loads box2d3-wasm. The runtime files are served verbatim from ./vendor/box2d3-wasm (copied there by
// scripts/copy-box2d.mjs) and imported at runtime; the types come from the package (a file:
// dependency on the local box2d3-wasm build).
import type { Box2DModule } from 'liquidfun3-wasm';
import type { FlavourRequest } from '../config';
import { avoidThreads, isolationRefused } from '../platform';

export type Box2D = Box2DModule;
export type Flavour = 'deluxe' | 'compat';

export interface LoadedBox2D {
  box2d: Box2D;
  flavour: Flavour;
  /** worker threads requested from the task system (0: single threaded) */
  threads: number;
  simd: boolean;
  isolated: boolean;
  /** why the flavour was chosen, for the HUD */
  reason: string;
}

// wasm-feature-detect's SIMD probe (Apache-2.0, Google), as used by box2d3-wasm's own entry point
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

type Factory = (options?: Record<string, unknown>) => Promise<Box2D>;

const DELUXE_START_TIMEOUT_MS = 12000;

export async function loadBox2D(
  request: FlavourRequest,
  threads: number,
  onStatus?: (message: string) => void,
): Promise<LoadedBox2D> {
  const simd = WebAssembly.validate(SIMD_PROBE);
  const isolated = globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer !== 'undefined';
  let flavour: Flavour;
  let reason: string;
  if (request === 'compat') {
    flavour = 'compat';
    reason = 'compat requested';
  } else if (request === 'auto' && avoidThreads()) {
    flavour = 'compat';
    reason = isolationRefused() ? 'threads turned off with ?coi=0' : 'iPhone/iPad: threads are off by default there (add ?coi=1 to try them)';
  } else if (!simd) {
    flavour = 'compat';
    reason = 'no WASM SIMD';
  } else if (!isolated) {
    flavour = 'compat';
    reason = 'page is not cross-origin isolated (no SharedArrayBuffer)';
  } else {
    flavour = 'deluxe';
    reason = 'SIMD + cross-origin isolated';
  }
  const instantiate = async (which: Flavour): Promise<Box2D> => {
    const url = new URL(`vendor/box2d3-wasm/entry-${which}.mjs`, document.baseURI).href;
    const module = (await import(/* @vite-ignore */ url)) as { default: Factory };
    const options: Record<string, unknown> = {};
    if (which === 'deluxe') {
      // the pthread pool must be big enough for the task system's workers; 0 keeps the pool empty
      options['pthreadCount'] = Math.max(0, threads);
    }
    return module.default(options);
  };

  let box2d: Box2D;
  if (flavour === 'deluxe') {
    // The threaded build can fail or hang while starting (shared memory or worker threads refused,
    // seen on iOS Safari after a few reloads): give it a deadline, then use the compat build.
    let timer = 0;
    const deadline = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('timed out starting worker threads')), DELUXE_START_TIMEOUT_MS);
    });
    try {
      box2d = await Promise.race([instantiate('deluxe'), deadline]);
    } catch (e) {
      console.warn('threaded build failed to start, falling back to compat', e);
      onStatus?.('threads unavailable, loading the single-threaded build…');
      flavour = 'compat';
      reason = `threaded build failed to start (${e instanceof Error ? e.message : String(e)})`;
      box2d = await instantiate('compat');
    } finally {
      clearTimeout(timer);
    }
  } else {
    box2d = await instantiate('compat');
  }
  if (flavour === 'compat') threads = 0;
  return { box2d, flavour, threads, simd, isolated, reason };
}
