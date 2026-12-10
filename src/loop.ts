import { clock } from './math';

// Fixed timestep frame loop driven by requestAnimationFrame timestamps.
//
// - Physics advances in fixed steps of 1/physicsHz from an accumulator of real time, so the distance
//   travelled per real second does not depend on the display refresh rate or dropped frames.
// - The render rate is capped by scheduling against target times (not by counting callbacks): on a
//   120 Hz display with a 60 fps cap every other callback is skipped, without drifting.
// - Accumulated time within a small tolerance of a whole number of steps is snapped to it, so jitter
//   in the frame interval does not alternate 0-step and 2-step frames.
// - Catch-up is clamped to maxSteps per frame; any further backlog is dropped (no spiral of death).
// - Hidden tabs pause cleanly: the time spent hidden is not simulated.
//
// The steady state allocates nothing: the rAF callback is a single bound function.

export interface LoopHooks {
  /** one physics step of clock[1] seconds */
  step(): void;
  /** render the latest state; clock[0] is the real time since the previous rendered frame (s) */
  render(steps: number): void;
}

export class FrameLoop {
  stepMs = 1000 / 60;
  /** 0: render every animation frame */
  capHz = 60;
  maxSteps = 3;
  /** fraction of a step that counts as "close enough" to a whole number of steps */
  snapFraction = 0.12;

  private accumulator = 0;
  private lastTime = -1;
  private nextRenderTime = 0;
  /** smoothed interval between animation frame callbacks (the display refresh), ms */
  private displayInterval = 1000 / 60;
  private lastCallbackTime = -1;
  private running = false;
  private hidden = false;
  private handle = 0;
  private readonly onFrameBound: (time: number) => void;

  /** statistics for the HUD */
  droppedMs = 0;
  stepsLastFrame = 0;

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

  private resync(): void {
    this.lastTime = -1;
    this.lastCallbackTime = -1;
    this.accumulator = 0;
  }

  private onFrame(time: number): void {
    if (!this.running) return;
    this.handle = requestAnimationFrame(this.onFrameBound);
    if (this.hidden) return;

    if (this.lastCallbackTime >= 0) {
      const interval = time - this.lastCallbackTime;
      if (interval > 0 && interval < 100) this.displayInterval += (interval - this.displayInterval) * 0.1;
    }
    this.lastCallbackTime = time;

    if (this.lastTime < 0) {
      this.lastTime = time;
      this.nextRenderTime = time;
      return;
    }

    if (this.capHz > 0) {
      const target = 1000 / this.capHz;
      // a callback that arrives a little early (vsync jitter) still counts
      const tolerance = Math.min(0.5 * this.displayInterval, 4);
      if (time < this.nextRenderTime - tolerance) return;
      this.nextRenderTime += target;
      // fell far behind (stall, breakpoint): restart the schedule from now
      if (this.nextRenderTime < time - target) this.nextRenderTime = time + target;
    }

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
    for (let i = 0; i < steps; i++) {
      this.hooks.step();
      this.accumulator -= stepMs;
    }
    if (this.accumulator < 0) this.accumulator = 0;
    this.stepsLastFrame = steps;
    clock[0] = Math.min(frameMs, 250) / 1000;
    this.hooks.render(steps);
  }
}
