// Performance diagnosis and adaptive render scale.
//
// Every half second the monitor turns the frame loop's and the GPU gate's counters into a window:
// rendered fps against the frame budget, the main thread's work (physics steps and render submission)
// and how often the GPU had not finished the previous frame. From that it diagnoses what limits the
// frame rate:
// - "GPU": the guard had to wait for the GPU, or more than one frame was in flight;
// - "CPU": the physics steps (or the frame loop's work as a whole) fill the main thread; a lower
//   resolution would not help, so the render scale is left alone (and the guard stands aside);
// - "slow (cause unclear)": fewer frames than the display's refresh without either (e.g. a browser
//   throttling animation frames); "ok".
// While the diagnosis is persistently "GPU" (smoothed over ~2 s) the adaptive render scale steps the
// device pixel ratio down the ladder (2 → 1.5 → 1.25 → 1 → 0.75 …), and steps it back up after a
// stretch with headroom. A step up that is followed by a step down soon after doubles the wait before
// the next try, so it does not oscillate. Nothing here allocates per frame; text is only built for a
// change (the toast) or by the HUD.
import type { FrameLoop } from './loop';
import type { GpuGate } from './render/gpuGate';
import type { Renderer } from './render/renderer';

/** a ring of recent samples: write the value into v[0], then add() (no boxed double arguments) */
export class RollingStat {
  readonly v = new Float64Array(1);
  private readonly ring: Float64Array;
  private n = 0;
  private i = 0;
  total = 0;

  constructor(size: number) {
    this.ring = new Float64Array(size);
  }

  add(): void {
    this.ring[this.i] = this.v[0];
    this.i = (this.i + 1) % this.ring.length;
    if (this.n < this.ring.length) this.n++;
    this.total++;
  }

  get count(): number {
    return this.n;
  }

  mean(): number {
    let s = 0;
    for (let k = 0; k < this.n; k++) s += this.ring[k];
    return this.n > 0 ? s / this.n : 0;
  }

  max(): number {
    let m = 0;
    for (let k = 0; k < this.n; k++) if (this.ring[k] > m) m = this.ring[k];
    return m;
  }

  reset(): void {
    this.n = 0;
    this.i = 0;
  }
}

export const enum Bound { Ok = 0, Gpu = 1, Cpu = 2, Slow = 3 }

/** device pixel ratios the adaptive scale steps through */
const LADDER = [3, 2.5, 2, 1.5, 1.25, 1, 0.75, 0.6, 0.5];
const WINDOW_MS = 500;

// window snapshot slots (cumulative counters at the start of the window)
const enum W {
  T, Checks, NotReady, Overloaded, Skipped, Rendered, StepsMs, RenderMs, Resyncs, Due, Count,
}

export class PerfMonitor {
  /** input event to the first rendered frame that includes it (submission), ms */
  readonly inputToFrame = new RollingStat(64);
  /** the same for touch input only (pointerdown / pointerup of a finger) */
  readonly touchToFrame = new RollingStat(32);
  /**
   * the earliest input consumed by a physics step and not yet rendered (performance.now() ms, -1
   * none): [0] any input, [1] touch
   */
  readonly pending = new Float64Array(2);

  // the last window's results (for the HUD and the checks)
  fps = 0;
  /** frame budget: the cap's interval or the display's, ms */
  budgetMs = 16.7;
  /** main thread: physics steps per frame-loop tick, render submission per rendered frame (ms) */
  physicsMs = 0;
  renderMs = 0;
  /** fraction of the window's time the frame loop's own work took: all of it, the physics steps */
  load = 0;
  physicsLoad = 0;
  /** fraction of due callbacks where the previous frame's GPU work was not finished */
  gpuNotReady = 0;
  /** fraction of due callbacks where more than one frame was in flight */
  gpuOverloaded = 0;
  /** fraction of due callbacks skipped by the guard */
  skippedFrac = 0;
  bound: Bound = Bound.Ok;
  private slowWindows = 0;
  /** smoothed: how much of the recent windows were GPU-bound / had headroom (0..1) */
  private gpuScore = 0;
  private okScore = 0;

  // adaptive render scale
  adaptive: boolean;
  /** the device pixel ratio the adaptive scale allows (Infinity: the base, min(devicePixelRatio, maxDpr)) */
  level = Infinity;
  /** time of the last change (ms) and of the last step up */
  private lastChange = 0;
  private lastUp = -1e9;
  /** headroom needed before a step up (ms); doubles when a step up is soon undone */
  private upHoldMs = 5000;
  changes = 0;
  /** last change, for the toast: '' none */
  lastChangeText = '';

  private readonly snap = new Float64Array(W.Count);

  constructor(private readonly loop: FrameLoop, private readonly gate: GpuGate, private readonly renderer: Renderer,
    adaptive: boolean, private readonly onChange: () => void) {
    this.adaptive = adaptive;
    this.pending.fill(-1);
    this.snap[W.T] = -1;
  }

  /** the resolution the renderer would use without the adaptive scale */
  get baseDpr(): number {
    return Math.min(window.devicePixelRatio || 1, this.renderer.maxDpr);
  }

  setAdaptive(on: boolean): void {
    this.adaptive = on;
    this.level = Infinity;
    this.renderer.dprLimit = Infinity;
    this.gpuScore = this.okScore = 0;
    this.upHoldMs = 5000;
  }

  /** a physics step consumes the input events that arrived before it (Input.stamps) */
  consume(stamps: Float64Array): void {
    const p = this.pending;
    if (stamps[0] >= 0) {
      if (p[0] < 0 || stamps[0] < p[0]) p[0] = stamps[0];
      stamps[0] = -1;
    }
    if (stamps[1] >= 0) {
      if (p[1] < 0 || stamps[1] < p[1]) p[1] = stamps[1];
      stamps[1] = -1;
    }
  }

  /** a frame including the pending inputs has just been submitted */
  rendered(): void {
    const p = this.pending;
    if (p[0] < 0 && p[1] < 0) return;
    const now = performance.now();
    if (p[0] >= 0) {
      this.inputToFrame.v[0] = now - p[0];
      this.inputToFrame.add();
      p[0] = -1;
    }
    if (p[1] >= 0) {
      this.touchToFrame.v[0] = now - p[1];
      this.touchToFrame.add();
      p[1] = -1;
    }
  }

  /** once per rendered frame (cheap unless a window is complete) */
  frame(): void {
    // the animation frame's timestamp (performance.now() would be a new heap number per frame)
    const now = this.loop.stats[5];
    const s = this.snap, loop = this.loop, gate = this.gate, st = loop.stats;
    if (s[W.T] < 0) {
      this.take(now);
      return;
    }
    const span = now - s[W.T];
    if (span < WINDOW_MS) return;
    const checks = gate.checks - s[W.Checks];
    const rendered = st[1] - s[W.Rendered];
    // the tab was hidden (the loop resynced): not a useful window
    if (loop.resyncs !== s[W.Resyncs]) {
      this.take(now);
      return;
    }
    // very slow: wait for a few frames (up to 10 s)
    if (rendered < 3 || checks < 3) {
      if (span > 10000) this.take(now);
      return;
    }
    this.fps = (rendered * 1000) / span;
    this.budgetMs = loop.budgetMs();
    const stepsMs = st[2] - s[W.StepsMs];
    // physics per frame-loop tick (a render the guard skips still runs its steps), render per frame
    this.physicsMs = stepsMs / Math.max(1, st[0] - s[W.Due]);
    this.renderMs = (st[3] - s[W.RenderMs]) / rendered;
    this.physicsLoad = stepsMs / span;
    this.load = (stepsMs + st[3] - s[W.RenderMs]) / span;
    this.gpuNotReady = (gate.notReady - s[W.NotReady]) / checks;
    this.gpuOverloaded = (gate.overloaded - s[W.Overloaded]) / checks;
    this.skippedFrac = (gate.skipped - s[W.Skipped]) / checks;
    this.take(now);

    const interval = 1000 / this.fps;
    const slow = interval > 1.2 * this.budgetMs;
    // The diagnosis needs direct evidence (a frame rate below the display's could also be a browser
    // throttling animation frames, e.g. iOS Low Power Mode at 30 Hz, which no setting here fixes):
    // - CPU: the physics steps, or the loop's work as a whole, fill the main thread;
    // - GPU: the guard had to wait for the GPU, or more than one frame was in flight.
    const cpu = this.physicsLoad > 0.7 || this.load > 0.85;
    const gpu = !cpu && (this.skippedFrac > 0.15 || this.gpuOverloaded > 0.15);
    // (a single slow window is a hitch: loading, a DOM change; "slow" needs two in a row)
    this.slowWindows = slow ? this.slowWindows + 1 : 0;
    this.bound = cpu ? Bound.Cpu : gpu ? Bound.Gpu : this.slowWindows >= 2 ? Bound.Slow : Bound.Ok;
    // CPU-bound: the guard stands aside (see GpuGate.bypass)
    this.gate.bypass = cpu;
    const headroom = !cpu && this.skippedFrac < 0.03 && this.gpuOverloaded < 0.03 && this.gpuNotReady < 0.35;
    this.gpuScore = this.gpuScore * 0.6 + (gpu ? 0.4 : 0);
    this.okScore = headroom ? this.okScore + span : 0;
    if (this.adaptive) this.adapt(now, interval);
  }

  private take(now: number): void {
    const s = this.snap, gate = this.gate, st = this.loop.stats;
    s[W.T] = now;
    s[W.Checks] = gate.checks;
    s[W.NotReady] = gate.notReady;
    s[W.Overloaded] = gate.overloaded;
    s[W.Skipped] = gate.skipped;
    s[W.Rendered] = st[1];
    s[W.StepsMs] = st[2];
    s[W.RenderMs] = st[3];
    s[W.Resyncs] = this.loop.resyncs;
    s[W.Due] = st[0];
  }

  private adapt(now: number, interval: number): void {
    const since = now - this.lastChange;
    const current = Math.min(this.level, this.baseDpr);
    if (this.gpuScore > 0.8 && since > 2500) {
      // much too slow: two rungs at once
      let next = this.below(current);
      if (interval > 2 * this.budgetMs) next = this.below(next);
      if (next < current - 0.01) {
        if (now - this.lastUp < 15000) this.upHoldMs = Math.min(120000, this.upHoldMs * 2);
        this.set(next, now, 'GPU busy');
      }
    } else if (this.okScore > this.upHoldMs && since > this.upHoldMs && current < this.baseDpr - 0.01) {
      this.lastUp = now;
      this.set(this.above(current), now, 'headroom');
    }
  }

  private below(d: number): number {
    for (let i = 0; i < LADDER.length; i++) if (LADDER[i] < d - 0.01) return LADDER[i];
    return d;
  }

  private above(d: number): number {
    const base = this.baseDpr;
    for (let i = LADDER.length - 1; i >= 0; i--) if (LADDER[i] > d + 0.01) return Math.min(base, LADDER[i]);
    return base;
  }

  private set(dpr: number, now: number, why: string): void {
    const from = this.renderer.dpr;
    this.level = dpr >= this.baseDpr - 0.01 ? Infinity : dpr;
    this.renderer.dprLimit = this.level;
    this.lastChange = now;
    this.gpuScore = 0;
    this.okScore = 0;
    this.changes++;
    this.lastChangeText = `Resolution ${fmt(from)}× → ${fmt(Math.min(dpr, this.baseDpr))}× (${why})`;
    this.onChange();
  }

  /** for the stats: what limits the frame rate */
  diagnosis(): string {
    switch (this.bound) {
      case Bound.Gpu: return 'GPU-bound';
      case Bound.Cpu: return this.physicsLoad > 0.7 ? 'CPU-bound (physics)' : 'CPU-bound (main thread)';
      case Bound.Slow: return 'slow (cause unclear: throttled animation frames?)';
      default: return 'ok';
    }
  }
}

function fmt(d: number): string {
  return String(Math.round(d * 100) / 100);
}
