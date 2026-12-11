// Preallocated vertex batches: writing into them allocates nothing.
import { compile, uniforms, type Uniforms } from './gl';
import { MESH_FS, MESH_VS, SPRITE_FS, SPRITE_VS } from './shaders';
import type { MeshBuilder } from './mesh';

/** static triangles uploaded once */
export class StaticMesh {
  private readonly vao: WebGLVertexArrayObject;
  readonly count: number;

  constructor(gl: WebGL2RenderingContext, mesh: MeshBuilder) {
    this.count = mesh.vertexCount;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const pos = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, pos);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh.pos), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const col = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, col);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(mesh.col), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    const kind = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, kind);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh.kind), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  draw(gl: WebGL2RenderingContext): void {
    if (this.count === 0) return;
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.count);
  }
}

export interface BodyMesh {
  index: number;
  local: Float32Array;
}

/**
 * All body meshes in one buffer: the local vertices of each body are transformed on the CPU with the
 * body's cached transform into one Float32Array, uploaded with a single bufferSubData per frame.
 * Colours and kinds are static.
 */
export class BodyBatch {
  private readonly vao: WebGLVertexArrayObject;
  private readonly posBuffer: WebGLBuffer;
  private readonly out: Float32Array;
  readonly count: number;

  constructor(gl: WebGL2RenderingContext, private readonly bodies: { index: number; mesh: MeshBuilder }[]) {
    let n = 0;
    for (const b of bodies) n += b.mesh.vertexCount;
    this.count = n;
    this.out = new Float32Array(n * 2);
    const cols = new Uint8Array(n * 4);
    const kinds = new Float32Array(n);
    let v = 0;
    for (const b of bodies) {
      cols.set(b.mesh.col, v * 4);
      kinds.set(b.mesh.kind, v);
      v += b.mesh.vertexCount;
    }
    this.locals = bodies.map((b) => new Float32Array(b.mesh.pos));
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.posBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.out.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const col = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, col);
    gl.bufferData(gl.ARRAY_BUFFER, cols, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    const kind = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, kind);
    gl.bufferData(gl.ARRAY_BUFFER, kinds, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  private readonly locals: Float32Array[];

  draw(gl: WebGL2RenderingContext, xf: Float32Array): void {
    if (this.count === 0) return;
    const out = this.out;
    let w = 0;
    for (let b = 0; b < this.bodies.length; b++) {
      const o = 4 * this.bodies[b].index;
      const x = xf[o], y = xf[o + 1], c = xf[o + 2], s = xf[o + 3];
      const local = this.locals[b];
      for (let i = 0; i < local.length; i += 2) {
        const lx = local[i], ly = local[i + 1];
        out[w++] = x + c * lx - s * ly;
        out[w++] = y + s * lx + c * ly;
      }
    }
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, out);
    gl.drawArrays(gl.TRIANGLES, 0, this.count);
  }
}

export class MeshProgram {
  readonly program: WebGLProgram;
  readonly u: Uniforms;
  constructor(gl: WebGL2RenderingContext) {
    this.program = compile(gl, MESH_VS, MESH_FS, 'mesh');
    this.u = uniforms(gl, this.program);
  }
}

export const enum SpriteMode {
  Texture = 0,
  Glow = 1,
  Atmosphere = 2,
  Sparkle = 3,
  Mist = 4,
  /** an atmosphere brightest towards one side (the angle in the alpha byte) */
  Seasonal = 5,
  /** a flat tinted quad from the atlas (vertex colour multiplies the texture, alpha too) */
  Tinted = 6,
  /** a soft cloud puff (premultiplied, lit from the top) */
  Cloud = 7,
  /** a soap bubble: thin-film rim (param: hue offset) */
  Bubble = 8,
  /** a strand of gum: a thin string across v (quad: a along the strand, b across it) */
  Strand = 9,
}

const SPRITE_FLOATS = 6; // x, y, u, v, mode, param
const SPRITE_VERTS_PER_QUAD = 6;

/**
 * Textured / procedural quads with per-vertex colour. Quads are written into preallocated arrays;
 * flush() uploads and draws them (one draw per texture change).
 */
export class SpriteBatch {
  private readonly vao: WebGLVertexArrayObject;
  private readonly vbo: WebGLBuffer;
  private readonly cbo: WebGLBuffer;
  private readonly data: Float32Array;
  private readonly colors: Uint8Array;
  private quads = 0;
  readonly program: WebGLProgram;
  readonly u: Uniforms;
  texture: WebGLTexture | null = null;
  private readonly f1 = new Float32Array(1);

  constructor(private readonly gl: WebGL2RenderingContext, readonly capacity: number) {
    this.program = compile(gl, SPRITE_VS, SPRITE_FS, 'sprite');
    this.u = uniforms(gl, this.program);
    this.data = new Float32Array(capacity * SPRITE_VERTS_PER_QUAD * SPRITE_FLOATS);
    this.colors = new Uint8Array(capacity * SPRITE_VERTS_PER_QUAD * 4);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    const stride = SPRITE_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, stride, 16);
    this.cbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.colors.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 0, 0);
    gl.bindVertexArray(null);
  }

  begin(view: Float32Array, time: Float64Array): void {
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.uniformMatrix3fv(this.u['u_view'], false, view);
    this.f1[0] = time[0];
    gl.uniform1fv(this.u['u_time'], this.f1);
    gl.uniform1i(this.u['u_tex'], 0);
    this.quads = 0;
  }

  setTexture(t: WebGLTexture | null): void {
    if (t !== this.texture) {
      this.flush();
      this.texture = t;
    }
  }

  /**
   * Argument registers for quad() / centred(). Doubles passed as arguments to a function that V8 does
   * not inline are boxed into heap numbers (garbage), so the per-quad values are written into this
   * Float64Array instead and the calls take no double arguments.
   *
   * quad():     0 x0, 1 y0 (corner with uv (u0, v1)), 2-3 edge a (u direction), 4-5 edge b (v direction)
   * centred():  0 x, 1 y (centre), 2 half width, 3 half height, 4 angle
   * both:       6 u0, 7 v0, 8 u1, 9 v1, 10 mode, 11 param, 12-15 r, g, b, a (0-255)
   */
  readonly q = new Float64Array(16);

  /** reset uv to the full texture, mode and colour; returns the registers */
  args(mode: number, r: number, g: number, b: number, a: number): Float64Array {
    const q = this.q;
    q[6] = 0;
    q[7] = 0;
    q[8] = 1;
    q[9] = 1;
    q[10] = mode;
    q[11] = 0;
    q[12] = r;
    q[13] = g;
    q[14] = b;
    q[15] = a;
    return q;
  }

  quad(): void {
    if (this.quads >= this.capacity) this.flush();
    const q = this.q;
    const d = this.data, c = this.colors;
    const x0 = q[0], y0 = q[1], ax = q[2], ay = q[3], bx = q[4], by = q[5];
    const u0 = q[6], v0 = q[7], u1 = q[8], v1 = q[9], mode = q[10], param = q[11];
    const r = q[12], g = q[13], b = q[14], a = q[15];
    // corners: origin (u0, v1: bottom left of the image), +a, +a+b | origin, +a+b, +b
    // (written inline: a helper taking doubles would box them unless V8 inlines it)
    let o = this.quads * SPRITE_VERTS_PER_QUAD * SPRITE_FLOATS;
    let oc = this.quads * SPRITE_VERTS_PER_QUAD * 4;
    for (let v = 0; v < 6; v++) {
      const ca = v === 1 || v === 2 || v === 4 ? 1 : 0;
      const cb = v === 2 || v === 4 || v === 5 ? 1 : 0;
      d[o] = x0 + ax * ca + bx * cb;
      d[o + 1] = y0 + ay * ca + by * cb;
      d[o + 2] = ca ? u1 : u0;
      d[o + 3] = cb ? v0 : v1;
      d[o + 4] = mode;
      d[o + 5] = param;
      c[oc] = r;
      c[oc + 1] = g;
      c[oc + 2] = b;
      c[oc + 3] = a;
      o += SPRITE_FLOATS;
      oc += 4;
    }
    this.quads++;
  }

  /** a rectangle centred at (q[0], q[1]) with half sizes q[2], q[3], rotated by q[4] */
  centred(): void {
    const q = this.q;
    const x = q[0], y = q[1], hw = q[2], hh = q[3], angle = q[4];
    const c = Math.cos(angle), s = Math.sin(angle);
    q[0] = x - c * hw + s * hh;
    q[1] = y - s * hw - c * hh;
    q[2] = c * hw * 2;
    q[3] = s * hw * 2;
    q[4] = -s * hh * 2;
    q[5] = c * hh * 2;
    this.quad();
  }

  flush(): void {
    if (this.quads === 0) return;
    const gl = this.gl;
    const n = this.quads * SPRITE_VERTS_PER_QUAD;
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, n * SPRITE_FLOATS);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.colors, 0, n * 4);
    gl.drawArrays(gl.TRIANGLES, 0, n);
    this.quads = 0;
  }
}
