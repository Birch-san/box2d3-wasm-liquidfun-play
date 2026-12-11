// WebGL2 renderer.
//
// Per frame:
//  1. scene target (full res, RGBA8): starfield + nebula, atmospheres, planet sprites, terrain, bodies,
//     sand grains (crisp, straight from the particle views), witch, jelly faces, analytic ocean, glows
//  2. water accumulation (reduced res, RGBA16F, two targets): every water/paint/honey particle is a
//     soft blob adding (colour * w, w) and (foam * w, w) - one instanced draw over the zero-copy views
//  3. jelly accumulation (same resolution, one target): the jelly particles
//  4. separable, edge-aware blur of the water thickness/colour (2 passes)
//  5. composite to the screen: water surface from the thickness threshold, normals from its gradient,
//     refraction of the scene (with slight dispersion), Beer-Lambert absorption, caustics, Fresnel rim,
//     sun glint (sun fixed in the world, so highlights stay coherent while the camera turns), foam and
//     spray; jellies with subsurface glow and a thick rim; vignette
//  6. additive overlays: mist, sparkles, cursor
//
// Particle data is uploaded with one bufferSubData per attribute per frame (positions, colours,
// velocities, weights), directly from Box2D's views (SharedArrayBuffer-backed in the threaded build).
import { compile, deleteTarget, imageTexture, target, uniforms, type Target, type Uniforms } from './gl';
import {
  BACKGROUND_FS, BLUR_FS, COMPOSITE_FS, FULLSCREEN_VS, OCEAN_FS, OCEAN_VS, PARTICLE_VS, SAND_FS, SPLAT_FS,
} from './shaders';
import { BodyBatch, MeshProgram, SpriteBatch, SpriteMode, StaticMesh } from './batches';
import { MeshBuilder } from './mesh';
import type { Level } from '../level/build';
import type { Physics } from '../physics/physics';
import type { Particles } from '../physics/particles';
import { Atlas } from './art';
import { GpuTimers } from './timers';
import type { GpuGate } from './gpuGate';
import { TAU } from '../math';

export interface View {
  x: number;
  y: number;
  angle: number;
  /** visible height in metres */
  height: number;
  time: number;
}

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  width = 1;
  height = 1;
  dpr = 1;
  readonly view = new Float32Array(9);
  pxPerMetre = 1;
  halfW = 1;
  halfH = 1;
  readonly atlas: Atlas;
  readonly sprites: SpriteBatch;
  readonly timers: GpuTimers;
  floatTargets: boolean;

  private readonly mesh: MeshProgram;
  private readonly staticMesh: StaticMesh;
  private readonly frontMesh: StaticMesh;
  private readonly debugMesh: StaticMesh;
  private readonly bodies: BodyBatch;
  private readonly bg: { p: WebGLProgram; u: Uniforms };
  private readonly splat: { p: WebGLProgram; u: Uniforms };
  private readonly sand: { p: WebGLProgram; u: Uniforms };
  private readonly blur: { p: WebGLProgram; u: Uniforms };
  private readonly composite: { p: WebGLProgram; u: Uniforms };
  private readonly ocean: { p: WebGLProgram; u: Uniforms; vao: WebGLVertexArrayObject; count: number };
  private readonly emptyVao: WebGLVertexArrayObject;
  /** per particle system: instance buffers (positions, colours, velocities, weights) and their VAO */
  private readonly gpu: { p: Particles; vao: WebGLVertexArrayObject; buffers: WebGLBuffer[] }[] = [];
  private readonly textures: Record<string, WebGLTexture> = {};
  private atlasTexture: WebGLTexture;
  private scene: Target | null = null;
  private water: Target | null = null;
  private waterBlur: Target | null = null;
  private jelly: Target | null = null;
  private fluidScale: number;
  private gain = 1;
  private accScale = 1;
  showDebug = false;
  /** falling meteors (x, y, vx, vy for up to 4) for the background's distant streaks */
  skyMeteors: Float32Array | null = null;
  /** current time, passed by reference (doubles passed as arguments get boxed) */
  readonly timeRef = new Float64Array(1);
  /** scratch arrays for uniforms: uniform*f with double arguments would box them (garbage) */
  private readonly f1 = new Float32Array(1);
  private readonly f2 = new Float32Array(2);
  /** the adaptive render scale's device pixel ratio limit (Infinity: none) */
  dprLimit = Infinity;
  /** the GPU frame-queue guard: a progress marker after the frame's last draws */
  gate: GpuGate | null = null;
  /** debug (?gpuload=N): draw the composite this many extra times, an artificially slow GPU */
  extraComposites = 0;
  /**
   * the materials showcase's regions (x, y, radius): molten matter there is gold, opaque matter oil (lab)
   * or paint (atelier), soft bodies mercury (lab) or rubber (atelier); radius -1: none
   */
  readonly labRegion = new Float32Array([0, 0, -1]);
  readonly atelierRegion = new Float32Array([0, 0, -1]);
  /** the frost peak: opaque matter there is snow */
  readonly peakRegion = new Float32Array([0, 0, -1]);
  /** profiling aid: bit 1 background, 2 sprites+meshes, 4 sand, 8 ocean, 16 splat, 32 blur, 64 composite, 128 overlays, 256 the rainbows */
  skip = 0;
  /** drawn first in the overlay stage, blending on (the rainbows: render/rainbow.ts) */
  overlayPass: { draw(gl: WebGL2RenderingContext, v: View): void } | null = null;

  constructor(readonly canvas: HTMLCanvasElement, private readonly level: Level, private readonly physics: Physics,
    systems: Particles[], images: Record<string, HTMLImageElement>, fluidScale: number, public maxDpr: number) {
    const gl = canvas.getContext('webgl2', {
      antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: true,
      powerPreference: 'high-performance', preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.floatTargets = gl.getExtension('EXT_color_buffer_float') !== null;
    gl.getExtension('EXT_float_blend');
    this.fluidScale = fluidScale;
    if (!this.floatTargets) {
      this.gain = 0.12;
      this.accScale = 1 / 0.12;
    }
    this.timers = new GpuTimers(gl);

    this.mesh = new MeshProgram(gl);
    this.staticMesh = new StaticMesh(gl, level.staticMesh);
    this.frontMesh = new StaticMesh(gl, level.frontMesh);
    const dbg = new MeshBuilder();
    for (const ring of level.outlines) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        dbg.line(a[0], a[1], b[0], b[1], 0.05, [80, 255, 120, 255]);
      }
    }
    // gravity "up" arrows around every planet (and along the tomato's stalk), sampled from the field
    const field = physics.field;
    const arrow = (x: number, y: number) => {
      field.at[0] = x;
      field.at[1] = y;
      field.sample();
      const g = Math.hypot(field.gx, field.gy);
      if (g < 0.3) return;
      const ux = -field.gx / g, uy = -field.gy / g, L = 0.7;
      const col: [number, number, number, number] = [255, Math.round(255 - Math.min(1, g / 12) * 160), 60, 255];
      dbg.line(x, y, x + ux * L, y + uy * L, 0.06, col);
      dbg.triangle([x + ux * (L + 0.18), y + uy * (L + 0.18)], [x + ux * L - uy * 0.12, y + uy * L + ux * 0.12],
        [x + ux * L + uy * 0.12, y + uy * L - ux * 0.12], col);
    };
    for (const p of Object.values(level.planets)) {
      for (let k = 0; k < 72; k++) {
        const t = (k / 72) * Math.PI * 2;
        for (const dh of [1.2, 3.5, 6.5]) {
          const r = p.surface(t) + dh;
          arrow(p.cx + Math.cos(t) * r, p.cy + Math.sin(t) * r);
        }
      }
    }
    for (const m of level.launchMarkers) {
      for (let dx = -3; dx <= 3; dx += 1) for (let dy = -3; dy <= 3; dy += 1) arrow(m[0] + dx, m[1] + dy);
    }
    this.debugMesh = new StaticMesh(gl, dbg);
    this.bodies = new BodyBatch(gl, physics.bodies.filter((b) => b.mesh).map((b) => ({ index: b.index, mesh: b.mesh! })));
    this.sprites = new SpriteBatch(gl, 4096);

    const prog = (vs: string, fs: string, name: string) => {
      const p = compile(gl, vs, fs, name);
      return { p, u: uniforms(gl, p) };
    };
    this.bg = prog(FULLSCREEN_VS, BACKGROUND_FS, 'background');
    this.splat = prog(PARTICLE_VS, SPLAT_FS, 'splat');
    this.sand = prog(PARTICLE_VS, SAND_FS, 'sand');
    this.blur = prog(FULLSCREEN_VS, BLUR_FS, 'blur');
    this.composite = prog(FULLSCREEN_VS, COMPOSITE_FS, 'composite');
    const oc = prog(OCEAN_VS, OCEAN_FS, 'ocean');
    this.emptyVao = gl.createVertexArray()!;

    // analytic ocean: a ring strip in polar coordinates (theta from -pi to pi, radius)
    const ring: number[] = [];
    const N = 512;
    let oceanCount = 0;
    const oceanVao = gl.createVertexArray()!;
    if (level.oceans.length > 0) {
      const o = level.oceans[0];
      for (let i = 0; i <= N; i++) {
        const t = -Math.PI + (i / N) * Math.PI * 2;
        ring.push(t, o.core, t, o.radius + 0.9);
      }
      oceanCount = (N + 1) * 2;
      gl.bindVertexArray(oceanVao);
      const buf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(ring), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
    }
    this.ocean = { ...oc, vao: oceanVao, count: oceanCount };

    // particle instance buffers, one set per system, sized for its maximum count
    for (const p of systems) {
      const max = p.maxCount;
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      const mk = (bytes: number) => {
        const b = gl.createBuffer()!;
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW);
        return b;
      };
      const pos = mk(max * 8), col = mk(max * 4), vel = mk(max * 8), wgt = mk(max * 4);
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(0, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, col);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.vertexAttribDivisor(1, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, vel);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(2, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, wgt);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(3, 1);
      gl.bindVertexArray(null);
      this.gpu.push({ p, vao, buffers: [pos, col, vel, wgt] });
    }

    for (const [name, img] of Object.entries(images)) this.textures[name] = imageTexture(gl, img);
    // shared tileable noise texture on unit 7 (cheaper than procedural fbm per pixel)
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, noiseTexture(gl));
    gl.activeTexture(gl.TEXTURE0);
    for (const p of [this.bg, this.sand, this.composite, oc, { p: this.mesh.program, u: this.mesh.u }]) {
      if (p.u['u_noise']) {
        gl.useProgram(p.p);
        gl.uniform1i(p.u['u_noise'], 7);
      }
    }
    this.atlas = new Atlas();
    this.atlasTexture = imageTexture(gl, this.atlas.canvas);
    this.drawBuffersOne.push(gl.COLOR_ATTACHMENT0, gl.NONE);
    this.drawBuffersTwo.push(gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1);
    this.resize();
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr, this.dprLimit);
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (w === this.width && h === this.height && dpr === this.dpr && this.scene) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = w;
    this.canvas.height = h;
    const gl = this.gl;
    deleteTarget(gl, this.scene);
    deleteTarget(gl, this.water);
    deleteTarget(gl, this.waterBlur);
    deleteTarget(gl, this.jelly);
    const rgba8 = { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    const acc = this.floatTargets ? { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT } : rgba8;
    this.scene = target(gl, w, h, [rgba8]);
    const fw = Math.max(1, Math.round(w * this.fluidScale)), fh = Math.max(1, Math.round(h * this.fluidScale));
    this.water = target(gl, fw, fh, [acc, acc]);
    this.waterBlur = target(gl, fw, fh, [acc]);
    this.jelly = target(gl, fw, fh, [acc]);
  }

  /** world -> clip transform for a camera */
  setView(v: View): void {
    const aspect = this.width / this.height;
    this.halfH = v.height / 2;
    this.halfW = this.halfH * aspect;
    this.pxPerMetre = this.height / v.height;
    const sx = 1 / this.halfW, sy = 1 / this.halfH;
    const c = Math.cos(v.angle), s = Math.sin(v.angle);
    // clip = S * R(-angle) * (p - cam)
    const m = this.view;
    m[0] = sx * c;
    m[1] = -sy * s;
    m[2] = 0;
    m[3] = sx * s;
    m[4] = sy * c;
    m[5] = 0;
    m[6] = -(m[0] * v.x + m[3] * v.y);
    m[7] = -(m[1] * v.x + m[4] * v.y);
    m[8] = 1;
  }

  /** CSS pixel -> world, into out[0..1] */
  screenToWorld(v: View, px: number, py: number, out: Float64Array): void {
    const nx = (px * this.dpr) / this.width * 2 - 1, ny = 1 - (py * this.dpr) / this.height * 2;
    const lx = nx * this.halfW, ly = ny * this.halfH;
    const c = Math.cos(v.angle), s = Math.sin(v.angle);
    out[0] = v.x + c * lx - s * ly;
    out[1] = v.y + s * lx + c * ly;
  }

  /**
   * straight from wasm memory: the WebGL2 bufferSubData(srcData, srcOffset, length) form over the heap
   * views, for every running system (paused ones are far outside the view and not drawn)
   */
  uploadParticles(): void {
    const gl = this.gl;
    const mem = this.physics.mem;
    for (let i = 0; i < this.gpu.length; i++) {
      const g = this.gpu[i], p = g.p;
      const n = p.count;
      if (n === 0 || p.paused) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, g.buffers[0]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, mem.f32, p.positions, 2 * n);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.buffers[1]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, mem.u8, p.colors, 4 * n);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.buffers[2]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, mem.f32, p.velocities, 2 * n);
      // (the weights only exist once the system has been stepped)
      if (p.weights === 0) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, g.buffers[3]);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, mem.f32, p.weights, n);
    }
  }

  /** instanced quads for every running system; quad half size = particle radius * sizeScale */
  private drawParticles(prog: { p: WebGLProgram; u: Uniforms }, matMin: number, matMax: number, sizeScale: number, streak = 0): void {
    const gl = this.gl;
    gl.useProgram(prog.p);
    this.f1[0] = streak;
    gl.uniform1fv(prog.u['u_streak'], this.f1);
    gl.uniformMatrix3fv(prog.u['u_view'], false, this.view);
    this.f2[0] = matMin;
    this.f2[1] = matMax;
    gl.uniform2fv(prog.u['u_mat'], this.f2);
    if (prog.u['u_gain']) {
      this.f1[0] = this.gain;
      gl.uniform1fv(prog.u['u_gain'], this.f1);
    }
    if (prog.u['u_time']) {
      this.f1[0] = this.timeRef[0];
      gl.uniform1fv(prog.u['u_time'], this.f1);
    }
    for (let i = 0; i < this.gpu.length; i++) {
      const g = this.gpu[i], p = g.p;
      if (p.count === 0 || p.paused) continue;
      this.f1[0] = p.radius * sizeScale;
      gl.uniform1fv(prog.u['u_size'], this.f1);
      gl.bindVertexArray(g.vao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, p.count);
    }
  }

  private bindTex(unit: number, tex: WebGLTexture, loc: WebGLUniformLocation | null): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(loc, unit);
  }

  private readonly drawBuffersOne: number[] = [];
  private readonly drawBuffersTwo: number[] = [];

  /** draw everything; `drawWorldSprites` and `drawOverlays` add the dynamic sprites */
  render(v: View, drawWorldSprites: (b: SpriteBatch) => void, drawOverlays: (b: SpriteBatch) => void,
    ripples: Float32Array): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    this.resize();
    this.setView(v);
    const scene = this.scene!, water = this.water!, blurT = this.waterBlur!, jelly = this.jelly!;
    const t = v.time;
    this.timeRef[0] = t;
    const timers = this.timers;
    timers.frameStart();

    // ------------------------------------------------------------------ 1. scene
    timers.begin('scene');
    gl.bindFramebuffer(gl.FRAMEBUFFER, scene.fbo);
    gl.viewport(0, 0, scene.width, scene.height);
    gl.disable(gl.BLEND);
    gl.useProgram(this.bg.p);
    this.f2[0] = v.x;
    this.f2[1] = v.y;
    gl.uniform2fv(this.bg.u['u_cam'], this.f2);
    this.f1[0] = v.angle;
    gl.uniform1fv(this.bg.u['u_angle'], this.f1);
    this.f2[0] = this.halfW;
    this.f2[1] = this.halfH;
    gl.uniform2fv(this.bg.u['u_half'], this.f2);
    this.f1[0] = t;
    gl.uniform1fv(this.bg.u['u_time'], this.f1);
    this.f1[0] = this.pxPerMetre;
    gl.uniform1fv(this.bg.u['u_pxPerMetre'], this.f1);
    if (this.skyMeteors) gl.uniform4fv(this.bg.u['u_meteors'], this.skyMeteors);
    gl.bindVertexArray(this.emptyVao);
    if (!(this.skip & 1)) gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const sb = this.sprites;
    sb.begin(this.view, this.timeRef);
    // atmospheres
    sb.setTexture(this.atlasTexture);
    const atmospheres = this.level.atmospheres;
    for (let i = 0; i < atmospheres.length; i++) {
      const a = atmospheres[i];
      const R = a.radius + a.reach;
      const seasonal = a.season !== undefined;
      // a seasonal half: the alpha byte carries the angle it is brightest towards
      const alpha = seasonal ? Math.round(((((a.season! % TAU) + TAU) % TAU) / TAU) * 255) : a.swirl ? 250 : 255;
      const q = sb.args(seasonal ? SpriteMode.Seasonal : SpriteMode.Atmosphere, a.color[0], a.color[1], a.color[2], alpha);
      q[11] = a.radius / R;
      q[0] = a.cx;
      q[1] = a.cy;
      q[2] = q[3] = R;
      q[4] = 0;
      sb.centred();
    }
    // planet images
    const images = this.level.images;
    for (let i = 0; i < images.length; i++) {
      const im = images[i];
      sb.setTexture(this.textures[im.image]);
      const s = im.scale;
      const q = sb.args(SpriteMode.Texture, 255, 255, 255, 255);
      const c = Math.cos(im.angle), sn = Math.sin(im.angle);
      const lx = -im.px * s, ly = -(im.height - im.py) * s;
      q[0] = im.cx + c * lx - sn * ly;
      q[1] = im.cy + sn * lx + c * ly;
      q[2] = c * im.width * s;
      q[3] = sn * im.width * s;
      q[4] = -sn * im.height * s;
      q[5] = c * im.height * s;
      sb.quad();
    }
    sb.flush();

    gl.useProgram(this.mesh.program);
    gl.uniformMatrix3fv(this.mesh.u['u_view'], false, this.view);
    this.f1[0] = t;
    gl.uniform1fv(this.mesh.u['u_time'], this.f1);
    this.staticMesh.draw(gl);
    this.bodies.draw(gl, this.physics.xf);

    // sand grains, crisp
    if (!(this.skip & 4)) {
      this.drawParticles(this.sand, 210, 230, 1.35);
      // falling rain as crisp streaks (single drops are too thin for the fluid surface)
      this.drawParticles(this.sand, 254, 254, 1.1, 1);
    }

    sb.begin(this.view, this.timeRef);
    sb.setTexture(this.atlasTexture);
    drawWorldSprites(sb);
    sb.flush();
    // falling snowflakes and snowballs: soft puffs (the materials showcase's frost peak; settled snow is
    // opaque matter in the fluid pass, over her boots, so she sinks into it)
    if (!(this.skip & 4)) this.drawParticles(this.sand, 232, 235, 1.9);

    gl.useProgram(this.mesh.program);
    this.frontMesh.draw(gl);

    // analytic ocean
    if (this.ocean.count > 0 && !(this.skip & 8)) {
      const o = this.level.oceans[0];
      gl.useProgram(this.ocean.p);
      const u = this.ocean.u;
      gl.uniformMatrix3fv(u['u_view'], false, this.view);
      this.f2[0] = o.cx;
      this.f2[1] = o.cy;
      gl.uniform2fv(u['u_center'], this.f2);
      this.f1[0] = t;
      gl.uniform1fv(u['u_time'], this.f1);
      this.f1[0] = o.radius;
      gl.uniform1fv(u['u_radius'], this.f1);
      this.f1[0] = o.core;
      gl.uniform1fv(u['u_core'], this.f1);
      this.f2[0] = o.beachFrom;
      this.f2[1] = o.beachTo;
      gl.uniform2fv(u['u_beach'], this.f2);
      gl.uniform4fv(u['u_ripples'], ripples);
      this.f1[0] = this.pxPerMetre;
      gl.uniform1fv(u['u_pxPerMetre'], this.f1);
      gl.bindVertexArray(this.ocean.vao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, this.ocean.count);
    }
    if (this.showDebug) {
      gl.useProgram(this.mesh.program);
      this.debugMesh.draw(gl);
    }
    timers.end();

    // ------------------------------------------------------------------ 2-3. fluid accumulation
    timers.begin('splat');
    gl.bindFramebuffer(gl.FRAMEBUFFER, water.fbo);
    gl.viewport(0, 0, water.width, water.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.blendFunc(gl.ONE, gl.ONE);
    if (!(this.skip & 16)) {
      // water, paint, honey, rain and lava (lava is flagged into the foam target's green channel)
      this.drawParticles(this.splat, 236, 255, 2.7);
      gl.bindFramebuffer(gl.FRAMEBUFFER, jelly.fbo);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.drawParticles(this.splat, 200, 207, 2.5);
      // the materials showcase's mercury 208 and rubber 209: bigger splats, smoother surfaces
      this.drawParticles(this.splat, 208, 209, 3.3);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, jelly.fbo);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    timers.end();

    // ------------------------------------------------------------------ 4. blur
    timers.begin('blur');
    gl.disable(gl.BLEND);
    gl.useProgram(this.blur.p);
    gl.uniform1i(this.blur.u['u_tex'], 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindVertexArray(this.emptyVao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurT.fbo);
    gl.bindTexture(gl.TEXTURE_2D, water.tex[0]);
    this.f2[0] = 1 / water.width;
    this.f2[1] = 0;
    gl.uniform2fv(this.blur.u['u_step'], this.f2);
    if (!(this.skip & 32)) gl.drawArrays(gl.TRIANGLES, 0, 3);
    // second pass back into the water target's first attachment only
    gl.bindFramebuffer(gl.FRAMEBUFFER, water.fbo);
    gl.drawBuffers(this.drawBuffersOne);
    gl.bindTexture(gl.TEXTURE_2D, blurT.tex[0]);
    this.f2[0] = 0;
    this.f2[1] = 1 / water.height;
    gl.uniform2fv(this.blur.u['u_step'], this.f2);
    if (!(this.skip & 32)) gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.drawBuffers(this.drawBuffersTwo);
    timers.end();

    // ------------------------------------------------------------------ 5. composite
    timers.begin('composite');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    const cu = this.composite.u;
    gl.useProgram(this.composite.p);
    this.bindTex(0, scene.tex[0], cu['u_scene']);
    this.bindTex(1, water.tex[0], cu['u_water']);
    this.bindTex(2, water.tex[1], cu['u_foam']);
    this.bindTex(3, jelly.tex[0], cu['u_jelly']);
    this.f2[0] = 1.5 / water.width;
    this.f2[1] = 1.5 / water.height;
    gl.uniform2fv(cu['u_texel'], this.f2);
    // the sun is fixed in the world: rotate its direction into screen space
    const sunX = 0.55, sunY = 0.83;
    const c = Math.cos(v.angle), s = Math.sin(v.angle);
    this.f2[0] = c * sunX + s * sunY;
    this.f2[1] = -s * sunX + c * sunY;
    gl.uniform2fv(cu['u_sun'], this.f2);
    this.f1[0] = t;
    gl.uniform1fv(cu['u_time'], this.f1);
    this.f2[0] = v.x;
    this.f2[1] = v.y;
    gl.uniform2fv(cu['u_cam'], this.f2);
    this.f1[0] = v.angle;
    gl.uniform1fv(cu['u_angle'], this.f1);
    this.f2[0] = this.halfW;
    this.f2[1] = this.halfH;
    gl.uniform2fv(cu['u_half'], this.f2);
    this.f1[0] = 1.0;
    gl.uniform1fv(cu['u_thresh'], this.f1);
    this.f1[0] = this.accScale;
    gl.uniform1fv(cu['u_scale'], this.f1);
    this.f1[0] = 0.012;
    gl.uniform1fv(cu['u_refract'], this.f1);
    gl.uniform3fv(cu['u_lab'], this.labRegion);
    gl.uniform3fv(cu['u_atelier'], this.atelierRegion);
    gl.uniform3fv(cu['u_peak'], this.peakRegion);
    this.gate?.begin();
    if (!(this.skip & 64)) gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (this.extraComposites > 0) {
      // the same composite again, blended 50/50 with itself: the picture does not change, but every
      // pixel is shaded again (an opaque overdraw would be culled by a tile-based GPU's hidden surface
      // removal and cost nothing)
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, 0.5);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
      for (let k = 0; k < this.extraComposites; k++) gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND);
    }
    gl.activeTexture(gl.TEXTURE0);
    timers.end();

    // ------------------------------------------------------------------ 6. overlays
    timers.begin('overlay');
    gl.enable(gl.BLEND);
    // an extra additive pass over the composite (the rainbows, render/rainbow.ts)
    if (this.overlayPass && !(this.skip & 256)) this.overlayPass.draw(gl, v);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    sb.begin(this.view, this.timeRef);
    sb.setTexture(this.atlasTexture);
    if (!(this.skip & 128)) drawOverlays(sb);
    sb.flush();
    timers.end();
    this.gate?.end();
    timers.frameEnd();
  }
}

/** 256x256 tileable noise: r value noise (64 cells), g fractal sum (64..256 cells + 16), b white */
function noiseTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const N = 256;
  const hash = (x: number, y: number, seed: number) => {
    let h = Math.imul(x * 374761393 + y * 668265263 + seed * 2246822519, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const value = (x: number, y: number, cells: number, seed: number) => {
    const fx = (x / N) * cells, fy = (y / N) * cells;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    const tx = fx - ix, ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const h = (a: number, b: number) => hash(((a % cells) + cells) % cells, ((b % cells) + cells) % cells, seed);
    const a = h(ix, iy), b = h(ix + 1, iy), c = h(ix, iy + 1), d = h(ix + 1, iy + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const o = (y * N + x) * 4;
      const r = value(x, y, 64, 1);
      const g = 0.45 * value(x, y, 16, 2) + 0.3 * value(x, y, 64, 3) + 0.17 * value(x, y, 128, 4) + 0.08 * value(x, y, 256, 5);
      data[o] = Math.round(r * 255);
      data[o + 1] = Math.round(g * 255);
      data[o + 2] = Math.round(hash(x, y, 9) * 255);
      data[o + 3] = 255;
    }
  }
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, N, N, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  return t;
}
