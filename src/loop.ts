import { clock } from './math';

// Fixed timestep frame loop driven by requestAnimationFrame timestamps.
//
// - Physics advances in fixed steps of 1/physicsHz from an accumulator of real time, so the distance
//   travelled per real second does not depend on the display refresh rate or dropped frames.
// - The render rate is capped by scheduling against target times (not by counting callbacks): on a
//   120 Hz display with a 60 fps cap every other callback is skipped, without drifting. When the
//   display (or the page) runs at or below the cap, every callback renders.
// - Accumulated time within a small tolerance of a whole number of steps is snapped to it, so jitter
//   in the frame interval does not alternate 0-step and 2-step frames.
// - Catch-up is clamped to maxSteps per frame, and stops early once the frame's steps have taken two
//   frames of the cap (or of 60 Hz) (a device too slow for real time then gets more, shorter frames: the simulation
//   rate is about the same either way); any further backlog is dropped (no spiral of death).
// - GPU frame-queue guard: before rendering, `gpuReady()` is asked whether the GPU has caught up. If
//   not, the steps of this callback still run (input is consumed), the render is skipped and is due
//   again on the next callback (the cap's schedule does not advance).
// - Hidden tabs pause cleanly: the time spent hidden is not simulated.
//
// The steady state allocates nothing: the rAF callback is a single bound function.

export interface LoopHooks {
  /** one physics step of clock[1] seconds */
  step(): void;
  /** render the latest state; clock[0] is the real time since the previous rendered frame (s) */
  render(steps: number): void;
  /** may a frame be submitted now? (false: the GPU is still busy with earlier frames) */
  gpuReady(): boolean;
}

export class FrameLoop {
  stepMs = 1000 / 60;
  /** 0: render every animation frame */
  capHz = 60;
  maxSteps = 3;
  /**
   * a frame's catch-up steps stop once they have taken this many frames of the cap (or of 60 Hz).
   * Lower: more frames and lower input latency on a CPU too slow for real time, but a slower
   * simulation there (measured at 4x CPU throttle, compat, dam: 2 → 19.5 fps, 0.47x real time;
   * without the limit, i.e. maxSteps alone: 12.6 fps, 0.63x)
   */
  catchUpFrames = 2;
  /** fraction of a step that counts as "close enough" to a whole number of steps */
  snapFraction = 0.12;

  private accumulator = 0;
  private lastTime = -1;
  private lastRenderTime = -1;
  private nextRenderTime = 0;
  /** smoothed interval between animation frame callbacks (the display refresh), ms */
  private displayInterval = 1000 / 60;
  private lastCallbackTime = -1;
  /**
   * the display's refresh interval as the shortest callback interval of the last two seconds (the
   * smoothed interval above follows the page's own frame rate when it is slow; callbacks are
   * vsync-aligned, so the shortest is the refresh or a multiple of it)
   */
  private refreshMs = 1000 / 60;
  private winMin = 1.5e9;
  private prevWinMin = 1.5e9;
  private winStart = -1;
  private running = false;
  private hidden = false;
  private handle = 0;
  /** steps run since the last rendered frame (renders skipped by the GPU guard) */
  private pendingSteps = 0;
  private readonly onFrameBound: (time: number) => void;

  /** statistics for the HUD */
  droppedMs = 0;
  stepsLastFrame = 0;
  /** times the loop restarted its clock (start, tab shown again) */
  resyncs = 0;
  /**
   * cumulative counters (doubles in a typed array: no boxing): [0] callbacks with a frame due,
   * [1] frames rendered, [2] ms in physics steps, [3] ms in render submission (both added by the
   * hooks, which time themselves: every performance.now() is a new heap number), [4] steps;
   * [5] the current callback's timestamp
   */
  readonly stats = new Float64Array(6);

  constructor(private readonly hooks: LoopHooks) {
    this.onFrameBound = (time: number) => this.onFrame(time);
    document.addEventListener('visibilitychange', () => {
      this.hidden = document.visibilityState === 'hidden';
      if (!this.hidden) this.resync();
    });
  }

  setPhysicsHz(hz: number): void {
    this.stepMs = 1000 / hz;
    this.accumulator = 0;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.resync();
    this.handle = requestAnimationFrame(this.onFrameBound);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.handle);
  }

  /** the frame budget: the cap's interval, or the display's refresh when that is longer (ms) */
  budgetMs(): number {
    const cap = this.capHz > 0 ? 1000 / this.capHz : 0;
    return Math.max(cap, this.refreshMs);
  }

  private resync(): void {
    this.resyncs++;
    this.lastTime = -1;
    this.lastCallbackTime = -1;
    this.lastRenderTime = -1;
    this.pendingSteps = 0;
    this.accumulator = 0;
  }

  private onFrame(time: number): void {
    if (!this.running) return;
    this.handle = requestAnimationFrame(this.onFrameBound);
    if (this.hidden) return;

    if (this.lastCallbackTime >= 0) {
      const interval = time - this.lastCallbackTime;
      if (interval > 0 && interval < 100) {
        this.displayInterval += (interval - this.displayInterval) * 0.1;
        if (interval > 3 && interval < this.winMin) this.winMin = interval;
      }
    }
    if (this.winStart < 0 || time - this.winStart > 1000) {
      const m = Math.min(this.winMin, this.prevWinMin);
      if (m < 1e9) this.refreshMs = m;
      this.prevWinMin = this.winMin;
      this.winMin = 1.5e9;
      this.winStart = time;
    }
    this.lastCallbackTime = time;

    if (this.lastTime < 0) {
      this.lastTime = time;
      this.lastRenderTime = time;
      this.nextRenderTime = time;
      return;
    }

    let capped = false;
    if (this.capHz > 0) {
      const target = 1000 / this.capHz;
      // a display at (or slower than) the cap: every callback is a frame. (Scheduling against it would
      // drop a frame now and then on a display a little faster than the cap, e.g. 60.5 Hz.)
      if (this.displayInterval < target * 0.92) {
        capped = true;
        // a callback that arrives a little early (vsync jitter) still counts
        const tolerance = Math.min(0.5 * this.displayInterval, 4);
        if (time < this.nextRenderTime - tolerance) return;
      }
    }
    this.stats[0]++;
    this.stats[5] = time;

    const frameMs = time - this.lastTime;
    this.lastTime = time;
    this.accumulator += frameMs;

    const stepMs = this.stepMs;
    const whole = Math.round(this.accumulator / stepMs);
    if (Math.abs(this.accumulator - whole * stepMs) < this.snapFraction * stepMs) {
      this.accumulator = whole * stepMs;
    }
    let steps = Math.floor(this.accumulator / stepMs + 1e-9);
    if (steps > this.maxSteps) {
      this.droppedMs += (steps - this.maxSteps) * stepMs;
      steps = this.maxSteps;
      this.accumulator = steps * stepMs;
    }
    clock[1] = stepMs / 1000;
    const t0 = this.stats[2];
    // two frames of the cap (or of 60 Hz): not the measured refresh, which a page that is slow every
    // frame cannot observe. (Inline: a double returned from a call V8 does not inline is boxed.)
    const budget = this.catchUpFrames * Math.max(this.capHz > 0 ? 1000 / this.capHz : 0, 1000 / 60);
    let done = 0;
    for (let i = 0; i < steps; i++) {
      this.hooks.step();
      this.accumulator -= stepMs;
      done++;
      // too slow for real time: the rest of the catch-up would only make this frame longer
      if (i + 1 < steps && this.stats[2] - t0 > budget) {
        this.droppedMs += (steps - done) * stepMs;
        this.accumulator = 0;
        break;
      }
    }
    if (this.accumulator < 0) this.accumulator = 0;
    this.stats[4] += done;
    this.pendingSteps += done;

    // the GPU guard: skip this render (the cap's schedule stays due, so the next callback retries)
    if (!this.hooks.gpuReady()) return;

    if (capped) {
      const target = 1000 / this.capHz;
      this.nextRenderTime += target;
      // fell far behind (stall, breakpoint, skipped renders): restart the schedule from now
      if (this.nextRenderTime < time - target) this.nextRenderTime = time + target;
    } else {
      this.nextRenderTime = time;
    }
    const sinceRender = time - this.lastRenderTime;
    this.lastRenderTime = time;
    this.stepsLastFrame = this.pendingSteps;
    clock[0] = Math.min(sinceRender, 250) / 1000;
    const n = this.pendingSteps;
    this.pendingSteps = 0;
    this.hooks.render(n);
    this.stats[1]++;
  }
}
