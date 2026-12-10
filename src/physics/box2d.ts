// Loads box2d3-wasm. The runtime files are served verbatim from ./vendor/box2d3-wasm (copied there by
// scripts/copy-box2d.mjs) and imported at runtime; the types come from the package (a file:
// dependency on the local box2d3-wasm build).
import type { Box2DModule } from 'box2d3-wasm';
import type { FlavourRequest } from '../config';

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

export async function loadBox2D(request: FlavourRequest, threads: number): Promise<LoadedBox2D> {
  const simd = WebAssembly.validate(SIMD_PROBE);
  const isolated = globalThis.crossOriginIsolated === true && typeof SharedArrayBuffer !== 'undefined';
  let flavour: Flavour;
  let reason: string;
  if (request === 'compat') {
    flavour = 'compat';
    reason = 'compat requested';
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
  const url = new URL(`vendor/box2d3-wasm/entry-${flavour}.mjs`, document.baseURI).href;
  const module = (await import(/* @vite-ignore */ url)) as { default: Factory };
  const options: Record<string, unknown> = {};
  if (flavour === 'deluxe') {
    // the pthread pool must be big enough for the task system's workers; 0 keeps the pool empty
    options['pthreadCount'] = Math.max(0, threads);
  } else {
    threads = 0;
  }
  const box2d = await module.default(options);
  return { box2d, flavour, threads, simd, isolated, reason };
}
