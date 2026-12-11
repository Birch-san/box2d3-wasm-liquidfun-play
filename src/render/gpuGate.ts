// GPU frame-queue guard.
//
// When the GPU cannot keep up, browsers let the page's requestAnimationFrame callbacks run ahead of it
// and queue the frames: every queued frame adds a whole (slow) frame to the time from an input to the
// picture showing it. The guard puts a GPU progress marker after each frame's draws and, at the next
// animation frame, polls the markers that are still outstanding (WebGL never lets us block on them:
// MAX_CLIENT_WAIT_TIMEOUT_WEBGL is often 0, and a marker's status only changes between tasks). If the
// GPU is still behind, the frame loop skips rendering for that callback (the physics steps and input
// still run), so the queue stays bounded:
// - mode 1 (default): at most one frame in flight: the CPU may build frame N+1 while the GPU draws
//   frame N, but not N+2;
// - mode 2 (strict): no frame in flight: a frame is only submitted once the previous one is done
//   (lowest latency, but the CPU and GPU no longer overlap, which can halve the frame rate);
// - mode 0: off (the browser's own queueing); the markers are still placed, for the stats.
//
// The marker is a ring of reusable occlusion queries around the frame's last passes (a query's result
// becomes available when the GPU has run the draws inside it): no allocation at all. `?gpusync=fence`
// uses gl.fenceSync instead, the textbook marker, but that is a new WebGLSync object every frame
// (~17 B/frame of garbage in Chromium's sampling heap profiler). Both behaved the same in every test.
//
// It also measures input latency to "GPU done": the earliest input a frame includes (set in `stamp[0]`
// before the frame is drawn) is kept with its marker, and when the marker is seen complete the time
// since the input goes to `latency`.
import { RollingStat } from '../perf';

const RING = 8;
/** render anyway if the GPU has not finished a frame for this long (a marker that never completes) */
const MAX_WAIT_MS = 1000;
/** markers are not trusted for this long after a touch event (see `touch`) */
const TOUCH_QUIET_MS = 200;

export class GpuGate {
  /** 0 off (stats only), 1 one frame in flight, 2 strict */
  mode: number;
  /**
   * set by the perf monitor while the main thread is the bottleneck: then the GPU is not what makes
   * frames late, and a saturated main thread also delays the markers' status updates (they are only
   * delivered between tasks), so waiting for them would only drop frames
   */
  bypass = false;
  readonly useQuery: boolean;
  private readonly fences: (WebGLSync | null)[] = [];
  private readonly queries: WebGLQuery[] = [];
  /** per ring slot: performance.now() of the earliest input the frame includes, or -1 */
  private readonly stamps = new Float64Array(RING);
  private tail = 0;
  private count = 0;
  private querySlot = -1;
  /**
   * [0] the earliest input the next frame includes (set by the game, -1 none); [1] wait start; [2] now
   * (set by the caller before ready(): the animation frame's timestamp, no clock read)
   */
  readonly r = new Float64Array(3);
  /** input to "this frame's GPU work is done" (as observed at the next poll), ms */
  readonly latency = new RollingStat(64);

  // counters (cumulative; the perf monitor takes differences)
  /** frame-loop checks: callbacks where a frame was due */
  checks = 0;
  /** the previous frame was not finished at the check ("GPU not ready") */
  notReady = 0;
  /** more than one frame was in flight at the check (the GPU is a frame or more behind) */
  overloaded = 0;
  /** frames skipped by the guard */
  skipped = 0;
  /** frames rendered anyway after MAX_WAIT_MS */
  forced = 0;
  /** markers dropped unseen (off mode with a deep queue, context loss) */
  lost = 0;
  /**
   * [2]: performance.now() of the latest touch event (Input.stamps). Chromium reports markers late for
   * a few frames around touch events (measured: a tap made ~28% of the checks see the previous frame
   * unfinished, at a steady 60 fps on a fast GPU, with fences and queries alike), so for TOUCH_QUIET_MS
   * after one the guard neither waits nor counts: the browser's default queueing for that moment.
   */
  touch: Float64Array | null = null;
  /** checks ignored after touch events */
  touchIgnored = 0;
  /** timeouts since a marker last completed; three in a row: the markers do not work here */
  private timeouts = 0;
  /** the guard turned itself off because its markers never completed */
  broken = false;

  constructor(private readonly gl: WebGL2RenderingContext, mode: number, kind: 'fence' | 'query') {
    this.mode = mode;
    this.useQuery = kind === 'query';
    for (let i = 0; i < RING; i++) {
      this.fences.push(null);
      if (this.useQuery) this.queries.push(gl.createQuery()!);
    }
    this.stamps.fill(-1);
    this.r[0] = -1;
    this.r[1] = -1;
  }

  /** frames submitted whose GPU work has not been seen complete */
  get inFlight(): number {
    return this.count;
  }

  private done(i: number): boolean {
    const gl = this.gl;
    if (this.useQuery) return gl.getQueryParameter(this.queries[i], gl.QUERY_RESULT_AVAILABLE) !== false;
    const f = this.fences[i];
    // (null: context lost; treat as done)
    return f === null || gl.getSyncParameter(f, gl.SYNC_STATUS) !== gl.UNSIGNALED;
  }

  private retire(record: boolean): void {
    const i = this.tail;
    const f = this.fences[i];
    if (f !== null) {
      this.gl.deleteSync(f);
      this.fences[i] = null;
    }
    const s = this.stamps[i];
    if (s >= 0) {
      if (record) {
        this.latency.v[0] = this.r[2] - s;
        this.latency.add();
      }
      this.stamps[i] = -1;
    }
    this.tail = (i + 1) % RING;
    this.count--;
  }

  /** retire every marker the GPU has completed (in order) */
  /** (r[2] must hold the current time: the frame loop's callback timestamp) */
  private poll(): void {
    if (this.gl.isContextLost()) {
      while (this.count > 0) {
        this.lost++;
        this.retire(false);
      }
      return;
    }
    while (this.count > 0 && this.done(this.tail)) {
      this.retire(true);
      this.timeouts = 0;
    }
  }

  /**
   * Called once per animation frame callback in which a frame is due: may it be rendered now? Polls
   * the markers and counts the outcome for the stats.
   */
  ready(): boolean {
    this.poll();
    const t = this.touch;
    if (t !== null && t[2] > 0 && this.r[2] - t[2] < TOUCH_QUIET_MS) {
      this.touchIgnored++;
      this.r[1] = -1;
      return true;
    }
    this.checks++;
    const n = this.count;
    if (n > 0) this.notReady++;
    if (n > 1) this.overloaded++;
    const allowed = this.mode === 2 ? 0 : 1;
    if (this.mode === 0 || this.bypass || n <= allowed) {
      this.r[1] = -1;
      return true;
    }
    const now = this.r[2];
    if (this.r[1] < 0) this.r[1] = now;
    else if (now - this.r[1] > MAX_WAIT_MS) {
      this.forced++;
      this.r[1] = -1;
      if (++this.timeouts >= 3) {
        this.broken = true;
        this.mode = 0;
      }
      return true;
    }
    this.skipped++;
    return false;
  }

  /** a free ring slot for the next marker (in off mode a deep queue drops its oldest marker) */
  private slot(): number {
    if (this.count === RING) {
      this.lost++;
      this.retire(false);
    }
    return (this.tail + this.count) % RING;
  }

  /** the renderer: before the frame's last passes (opens the occlusion query) */
  begin(): void {
    if (!this.useQuery) return;
    const i = this.slot();
    this.gl.beginQuery(this.gl.ANY_SAMPLES_PASSED_CONSERVATIVE, this.queries[i]);
    this.querySlot = i;
  }

  /** the renderer: after the frame's last draw */
  end(): void {
    const gl = this.gl;
    let i: number;
    if (this.useQuery) {
      if (this.querySlot < 0) return;
      gl.endQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
      i = this.querySlot;
      this.querySlot = -1;
    } else {
      i = this.slot();
      this.fences[i] = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    }
    this.stamps[i] = this.r[0];
    this.count++;
  }
}
