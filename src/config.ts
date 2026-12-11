// Settings: URL parameters override values saved in localStorage, which override the defaults.
// Settings that need a restart (flavour, threads, quality) are applied by reloading the page with
// the new parameters; the frame loop settings (fps cap, physics rate) apply live.

export type Quality = 'low' | 'medium' | 'high' | 'ultra';
export type FlavourRequest = 'auto' | 'deluxe' | 'compat';
export type GpuGuard = 0 | 1 | 2;

export interface Settings {
  /** render frame rate cap in Hz; 0 renders on every animation frame */
  fpsCap: number;
  /** physics steps per second */
  physicsHz: number;
  /** particle budget preset */
  quality: Quality;
  /** worker threads for Box2D's task system (deluxe only); 0 = single threaded world */
  threads: number;
  flavour: FlavourRequest;
  /** maximum physics steps per frame before simulated time is dropped */
  maxSteps: number;
  /** device pixel ratio cap */
  maxDpr: number;
  /**
   * adaptive render scale: step the resolution down (below maxDpr) while the GPU cannot keep up, and
   * back up when there is headroom. `?dpr=<n>` fixes the resolution (off), `?dpr=auto` turns it on
   */
  adaptiveDpr: boolean;
  /**
   * GPU frame-queue guard: don't submit a frame while the GPU is still working on earlier ones (lower
   * input latency on a slow GPU). 0 off (the browser queues frames), 1 one frame in flight, 2 strict
   * (no frame in flight). `?gpuguard=0|1|2`
   */
  gpuGuard: GpuGuard;
  stats: boolean;
  /** camera rotation speed multiplier */
  camTurn: number;
  /** character skin */
  skin: 'magical' | 'witch';
  /** draw collision outlines over the art */
  debug: boolean;
  /** never pause the particle systems of regions out of view (for measurements: ?nopause=1) */
  noPause: boolean;
  /** on-screen touch button size */
  touchSize: 'small' | 'medium' | 'large';
  /** debug: draw the composite pass this many extra times (an artificially slow GPU: ?gpuload=N) */
  gpuLoad: number;
  /**
   * the GPU progress marker of the frame-queue guard: a reusable occlusion query (default: allocates
   * nothing) or a fence (?gpusync=fence: a new WebGLSync object per frame, ~17 B of garbage)
   */
  gpuSync: 'fence' | 'query';
  /** sound off (M, or the speaker button) */
  muted: boolean;
  /** master volume 0..1 */
  volume: number;
}

export const QUALITY_SCALE: Record<Quality, number> = {
  low: 0.4,
  medium: 0.7,
  high: 1.0,
  ultra: 1.5,
};

const STORAGE_KEY = 'liquidfun-play-settings';

function defaultThreads(): number {
  const cores = navigator.hardwareConcurrency || 4;
  // Measured on this scene (19k particles, M3 Pro): 1 worker 14.1 ms/step, 2: 8.2 ms, 4: 5.4 ms,
  // 8: 4.6 ms; the workers spin while a step runs, so 8 cost ~230% CPU against ~145% for 4.
  // Beyond 4 the frame time barely improves: be conservative.
  return Math.max(1, Math.min(4, Math.floor(cores / 2)));
}

const defaults = (): Settings => ({
  fpsCap: 60,
  physicsHz: 60,
  quality: 'high',
  threads: defaultThreads(),
  flavour: 'auto',
  maxSteps: 3,
  maxDpr: 2,
  adaptiveDpr: true,
  gpuGuard: 1,
  touchSize: 'medium',
  stats: false,
  debug: false,
  camTurn: 1,
  skin: 'magical',
  noPause: false,
  gpuLoad: 0,
  gpuSync: 'query',
  muted: false,
  volume: 0.7,
});

function num(value: string | null, fallback: number, min: number, max: number): number {
  if (value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function loadSettings(): Settings {
  const s = defaults();
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) Object.assign(s, JSON.parse(saved) as Partial<Settings>);
  } catch {
    // ignore unreadable storage
  }
  const p = new URLSearchParams(location.search);
  s.fpsCap = num(p.get('fps'), s.fpsCap, 0, 1000);
  s.physicsHz = num(p.get('hz'), s.physicsHz, 15, 240);
  const q = p.get('quality');
  if (q === 'low' || q === 'medium' || q === 'high' || q === 'ultra') s.quality = q;
  s.threads = Math.round(num(p.get('threads'), s.threads, 0, 32));
  const f = p.get('flavour');
  if (f === 'auto' || f === 'deluxe' || f === 'compat') s.flavour = f;
  s.maxSteps = Math.round(num(p.get('maxSteps'), s.maxSteps, 1, 10));
  const dpr = p.get('dpr');
  if (dpr === 'auto') s.adaptiveDpr = true;
  else if (dpr !== null && dpr !== '' && Number.isFinite(Number(dpr))) {
    s.maxDpr = num(dpr, s.maxDpr, 0.5, 4);
    s.adaptiveDpr = false;
  }
  const ts = p.get('touchsize');
  if (ts === 'small' || ts === 'medium' || ts === 'large') s.touchSize = ts;
  const guard = p.get('gpuguard');
  if (guard === '0' || guard === '1' || guard === '2') s.gpuGuard = Number(guard) as GpuGuard;
  if (p.has('stats')) s.stats = p.get('stats') !== '0';
  s.camTurn = num(p.get('camTurn'), s.camTurn, 0.3, 3);
  const skin = p.get('skin');
  if (skin === 'witch' || skin === 'magical') s.skin = skin;
  if (p.has('debug')) s.debug = p.get('debug') !== '0';
  s.noPause = p.has('nopause') && p.get('nopause') !== '0';
  // debug flags: from the address only, never from storage
  s.gpuLoad = Math.round(num(p.get('gpuload'), 0, 0, 2000));
  s.gpuSync = p.get('gpusync') === 'fence' ? 'fence' : 'query';
  if (p.has('mute')) s.muted = p.get('mute') !== '0';
  s.volume = num(p.get('volume'), s.volume, 0, 1);
  return s;
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // ignore
  }
}

/** reload with settings that only apply at startup */
export function reloadWith(s: Settings): void {
  saveSettings(s);
  const url = new URL(location.href);
  for (const key of ['quality', 'threads', 'flavour', 'fps', 'hz']) url.searchParams.delete(key);
  location.href = url.toString();
}
