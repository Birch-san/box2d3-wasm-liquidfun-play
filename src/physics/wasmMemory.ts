// Zero-allocation access to wasm memory, as a workaround for missing allocation-free helpers in the
// bindings (see README "Remaining allocations"):
//
// - Writing b2Vec2 arguments: embind property setters (vec.x = value) box the double argument, and
//   b2Vec2.Set() returns a fresh JS handle. Instead, a Float32Array that aliases the b2Vec2's wasm
//   memory is written directly. The pointer comes from the embind handle ($$.ptr), checked once at
//   startup against the regular setters (falls back to the setters if the layout is unexpected).
// - Reading body transforms: b2Body_GetPosition/GetRotation each return a new wasm-backed handle
//   (~250 bytes of garbage per call). Instead the world is "debug drawn" into box2d3-wasm's C++
//   DebugDrawCommandBuffer (no JS callbacks), with each shape's customColor encoding its body index;
//   the command records (transform per shape) are parsed straight from wasm memory.
import type { Box2D } from './box2d';

export function handlePtr(handle: object): number {
  const internal = (handle as { $$?: { ptr?: number } }).$$;
  return internal?.ptr ?? 0;
}

export class WasmMemory {
  f32!: Float32Array;
  u32!: Uint32Array;
  i32!: Int32Array;
  u8!: Uint8Array;
  private buffer: ArrayBufferLike | null = null;

  constructor(private readonly b2: Box2D) {
    this.refresh();
  }

  /** re-create the views after wasm heap growth (allocation only when the heap actually grew) */
  refresh(): void {
    const buffer = this.b2.HEAPU8.buffer;
    if (buffer === this.buffer) return;
    this.buffer = buffer;
    this.f32 = new Float32Array(buffer);
    this.u32 = new Uint32Array(buffer);
    this.i32 = new Int32Array(buffer);
    this.u8 = new Uint8Array(buffer);
  }
}
