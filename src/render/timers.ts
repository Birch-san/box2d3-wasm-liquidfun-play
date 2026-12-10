// GPU pass timing via EXT_disjoint_timer_query_webgl2 (when the browser exposes it). Each pass keeps a
// small ring of queries; results are read a few frames later and smoothed. No allocation per frame.

const PASSES = ['scene', 'splat', 'blur', 'composite', 'overlay'] as const;
type PassName = (typeof PASSES)[number];
const RING = 4;

export class GpuTimers {
  readonly supported: boolean;
  enabled = false;
  readonly ms = new Float64Array(PASSES.length);
  readonly names = PASSES;
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private readonly queries: (WebGLQuery | null)[] = [];
  private readonly pending = new Uint8Array(PASSES.length * RING);
  private frame = 0;
  private active = -1;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
    this.supported = this.ext !== null;
    if (this.supported) for (let i = 0; i < PASSES.length * RING; i++) this.queries.push(gl.createQuery());
  }

  frameStart(): void {
    if (!this.enabled || !this.ext) return;
    const gl = this.gl;
    const disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean;
    for (let i = 0; i < this.queries.length; i++) {
      if (!this.pending[i]) continue;
      const q = this.queries[i]!;
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) continue;
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      this.pending[i] = 0;
      if (disjoint) continue;
      const pass = Math.floor(i / RING);
      this.ms[pass] += (ns / 1e6 - this.ms[pass]) * 0.1;
    }
  }

  begin(name: PassName): void {
    if (!this.enabled || !this.ext) return;
    const pass = PASSES.indexOf(name);
    const slot = pass * RING + (this.frame % RING);
    if (this.pending[slot]) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.queries[slot]!);
    this.pending[slot] = 1;
    this.active = slot;
  }

  end(): void {
    if (this.active < 0 || !this.ext) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.active = -1;
  }

  frameEnd(): void {
    this.frame++;
  }
}
