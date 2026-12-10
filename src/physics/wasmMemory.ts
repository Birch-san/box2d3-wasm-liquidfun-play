// Long-lived typed array views over the whole wasm heap, for box2d3-wasm's zero-garbage helpers
// (README "Zero-garbage hot paths" of box2d3-wasm):
//
// - the ...Into helpers write their results as float64 at a byte offset (here the module's scratch
//   block): read them with f64[s + k];
// - the ...From helpers read their floating point arguments as float64 from a byte offset (here the
//   `args` block): write them into `r`, a Float64Array over that block. A double passed as an argument
//   would be a new heap number in code V8 has not optimized (per step code often is not);
// - BodyStateBuffer and b2ParticleSystem_GetBufferOffsets report byte offsets of float32 / byte
//   buffers: read them with f32[(offset >> 2) + k] and u8[offset + k].
//
// The heap's ArrayBuffer is replaced when the heap grows, so refresh() rebuilds the views, but only
// when b2Heap_GetPageCount() changed (an allocation free check). The game pre-grows the heap at
// startup, so this does not happen during play.
import type { Box2D } from './box2d';

export class WasmMemory {
  f64!: Float64Array;
  f32!: Float32Array;
  i32!: Int32Array;
  u8!: Uint8Array;
  /** byte offset of the module's scratch block (results of the ...Into helpers) */
  readonly scratch: number;
  /** float64 index of the scratch block */
  readonly s: number;
  /** byte offset of the argument block of the ...From helpers (32 float64 values) */
  readonly args: number;
  /** the argument block */
  r!: Float64Array;
  private pages = -1;

  constructor(private readonly b2: Box2D) {
    this.scratch = b2.b2Scratch_GetPointer();
    this.s = this.scratch >> 3;
    this.args = b2._malloc(8 * 32);
    this.refresh();
  }

  /** re-create the views after wasm heap growth (allocation only when the heap actually grew) */
  refresh(): void {
    const pages = this.b2.b2Heap_GetPageCount();
    if (pages === this.pages) return;
    this.pages = pages;
    // in the threaded build the heap can grow on a worker: make the module's own views current first
    this.b2.b2Heap_RefreshViews();
    const buffer = this.b2.HEAPU8.buffer;
    this.f64 = new Float64Array(buffer);
    this.f32 = new Float32Array(buffer);
    this.i32 = new Int32Array(buffer);
    this.u8 = new Uint8Array(buffer);
    this.r = new Float64Array(buffer, this.args, 32);
  }

  /** wasm heap size in bytes (allocation free) */
  heapBytes(): number {
    return this.b2.b2Heap_GetPageCount() * 65536;
  }
}
