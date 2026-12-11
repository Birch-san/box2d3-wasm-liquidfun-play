// Rainbows: a physically motivated bow drawn as a soft additive band over the composite.
//
// The view is a camera looking straight at the world plane from a distance D (the view's half height
// over tan(27.5 degrees): a 55 degree field of view). The sun is fixed in the world (the same in-plane
// direction as the water's glint, (0.55, 0.83)) and stands behind the viewer, 32 degrees off the view
// axis. For each pixel the angle between its view ray and the antisolar direction (straight away from
// the sun) decides the colour, as sunlight leaves raindrops:
// - the primary bow: violet at 40.6 degrees to red at 42.4 (red outside), brightest at its outer edge;
// - the secondary bow: red at 50.4 to violet at 53.6 (reversed colours), about 40% as bright;
// - inside the primary the sky is a little brighter (light scattered at smaller angles), and between
//   the bows it is not (Alexander's dark band).
// Because the bow is a cone of directions around the antisolar point, it is "at infinity": it moves
// with the viewer, not with the rain. It only shows where there are drops in the air: up to 6 spray
// volumes (soft annuli: rain round the seasons planet, the waterfall's mist, the tunnel planet's spray,
// a splash) set by the game each frame, each with an intensity that follows its rain or spray density,
// and each optionally in the shadow of a planet on the side away from the sun (no sunlight, no bow).
// Allocation free: the volumes are a Float32Array the game writes into; uniforms use the ...fv forms.
import { compile, uniforms, type Uniforms } from './gl';
import type { Renderer, View } from './renderer';

const VS = `#version 300 es
precision highp float;
out vec2 v_ndc;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  v_ndc = p;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
in vec2 v_ndc;
out vec4 o;
uniform vec2 u_cam;
uniform float u_angle;
uniform vec2 u_half;
uniform float u_dist;
uniform vec3 u_sun;      // unit, towards the sun (z: towards the viewer)
uniform vec4 u_vol[6];   // x, y, outer radius, intensity
uniform vec4 u_vol2[6];  // inner radius, shadowing planet radius (0: none), planet x, y
uniform int u_count;

// a smooth spectrum, violet (0) to red (1)
vec3 spectrum(float x) {
  float r = smoothstep(0.42, 0.72, x) + 0.35 * (1.0 - smoothstep(0.0, 0.16, x));
  float g = smoothstep(0.18, 0.45, x) * (1.0 - smoothstep(0.62, 0.86, x));
  float b = 1.0 - smoothstep(0.3, 0.55, x);
  return vec3(r, g, b);
}

void main() {
  float c = cos(u_angle), s = sin(u_angle);
  vec2 local = v_ndc * u_half;
  vec2 rel = vec2(c * local.x - s * local.y, s * local.x + c * local.y);
  vec2 p = u_cam + rel;
  // drops here?
  float drops = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= u_count) break;
    vec4 v = u_vol[i], v2 = u_vol2[i];
    float d = length(p - v.xy);
    float m = (1.0 - smoothstep(v.z * 0.55, v.z, d)) * smoothstep(v2.x - 0.4, v2.x + 0.8, d);
    if (v2.y > 0.0) {
      // in the planet's shadow (sunlight along u_sun.xy blocked by the disc): no bow there
      vec2 sd = normalize(u_sun.xy);
      vec2 q = v2.zw - p;
      float t = dot(q, sd);
      float off = length(q - sd * t);
      float shadow = t > 0.0 ? 1.0 - smoothstep(v2.y - 0.6, v2.y + 0.6, off) : 0.0;
      m *= 1.0 - shadow;
    }
    drops += m * v.w;
  }
  if (drops < 0.002) discard;
  // the view ray through this pixel and its angle from the antisolar direction
  vec3 ray = normalize(vec3(rel, -u_dist));
  float cosA = dot(ray, -u_sun);
  float a = degrees(acos(clamp(cosA, -1.0, 1.0)));
  vec3 col = vec3(0.0);
  // primary: violet 40.6, red 42.4; the caustic is sharp outside, soft inside
  float t1 = (a - 40.6) / 1.8;
  float band1 = smoothstep(-0.35, 0.15, t1) * (1.0 - smoothstep(0.85, 1.12, t1));
  col += spectrum(clamp(t1, 0.0, 1.0)) * band1;
  // brighter sky inside the primary
  col += vec3(0.16) * (1.0 - smoothstep(30.0, 40.6, a)) * smoothstep(8.0, 30.0, a);
  // secondary: red 50.4, violet 53.6 (reversed), dimmer and broader
  float t2 = (a - 50.4) / 3.2;
  float band2 = smoothstep(-0.12, 0.1, t2) * (1.0 - smoothstep(0.7, 1.25, t2));
  col += spectrum(1.0 - clamp(t2, 0.0, 1.0)) * band2 * 0.4;
  float k = min(drops, 1.0) * 0.3;
  o = vec4(col * k, 0.0);
}`;

export const MAX_RAINBOW_VOLUMES = 6;

export class RainbowPass {
  /** per volume: x, y, outer radius, intensity (written by the game each frame) */
  readonly vol = new Float32Array(MAX_RAINBOW_VOLUMES * 4);
  /** per volume: inner radius, shadowing planet radius (0: none), planet x, y */
  readonly vol2 = new Float32Array(MAX_RAINBOW_VOLUMES * 4);
  count = 0;
  /** how strongly anything showed last frame (for the checks; a fraction from the start, see Well) */
  shown = 0.5;
  private readonly p: WebGLProgram;
  private readonly u: Uniforms;
  private readonly vao: WebGLVertexArrayObject;
  private readonly f1 = new Float32Array(1);
  private readonly f2 = new Float32Array(2);
  private readonly f3 = new Float32Array(3);
  private readonly i1 = new Int32Array(1);

  constructor(private readonly renderer: Renderer) {
    const gl = renderer.gl;
    this.p = compile(gl, VS, FS, 'rainbow');
    this.u = uniforms(gl, this.p);
    this.vao = gl.createVertexArray()!;
    // the sun: the glint's in-plane direction, 32 degrees off the view axis, behind the viewer
    const off = (32 * Math.PI) / 180;
    const sx = 0.55, sy = 0.83, l = Math.hypot(sx, sy);
    this.f3[0] = (sx / l) * Math.sin(off);
    this.f3[1] = (sy / l) * Math.sin(off);
    this.f3[2] = Math.cos(off);
    this.shown = 0;
  }

  /** (in the renderer's overlay stage, blending enabled) */
  draw(gl: WebGL2RenderingContext, v: View): void {
    let any = 0;
    for (let i = 0; i < this.count; i++) any += this.vol[4 * i + 3];
    this.shown = any;
    if (this.count === 0 || any < 0.002) return;
    const r = this.renderer, u = this.u;
    gl.useProgram(this.p);
    gl.blendFunc(gl.ONE, gl.ONE);
    this.f2[0] = v.x;
    this.f2[1] = v.y;
    gl.uniform2fv(u['u_cam'], this.f2);
    this.f1[0] = v.angle;
    gl.uniform1fv(u['u_angle'], this.f1);
    this.f2[0] = r.halfW;
    this.f2[1] = r.halfH;
    gl.uniform2fv(u['u_half'], this.f2);
    this.f1[0] = r.halfH / Math.tan((27.5 * Math.PI) / 180);
    gl.uniform1fv(u['u_dist'], this.f1);
    gl.uniform3fv(u['u_sun'], this.f3);
    gl.uniform4fv(u['u_vol'], this.vol);
    gl.uniform4fv(u['u_vol2'], this.vol2);
    this.i1[0] = this.count;
    gl.uniform1iv(u['u_count'], this.i1);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
