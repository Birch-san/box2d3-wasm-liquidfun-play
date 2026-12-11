// GLSL ES 3.0 sources.

const HEADER = `#version 300 es
precision highp float;
precision highp int;
`;

const NOISE = `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
uniform sampler2D u_noise; // 256x256 tileable value noise (r, g: two octaves pre-summed, b: fine)
float tnoise(vec2 p) { return texture(u_noise, p * (1.0 / 64.0)).r; }
float fbm(vec2 p) { return texture(u_noise, p * (1.0 / 64.0)).g; }
`;

// ---------------------------------------------------------------------------- fullscreen
export const FULLSCREEN_VS = HEADER + `
out vec2 v_uv;
out vec2 v_ndc;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  v_ndc = p;
  v_uv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

// stars + nebula, parallax in world space so they respect camera rotation
export const BACKGROUND_FS = HEADER + NOISE + `
in vec2 v_ndc;
out vec4 o;
uniform vec2 u_cam;
uniform float u_angle;
uniform vec2 u_half;   // half extent of the view in metres
uniform float u_time;
uniform float u_pxPerMetre;
uniform vec4 u_meteors[4]; // falling meteors: world x, y, vx, vy (zero: none)

vec3 stars(vec2 p, float cell, float pxPerUnit, float seed) {
  vec2 q = p / cell;
  vec2 id = floor(q);
  vec2 f = fract(q);
  vec3 c = vec3(0.0);
  float h = hash12(id + seed);
  if (h > 0.62) {
    vec2 pos = hash22(id + seed * 3.1) * 0.6 + 0.2;
    float d = length((f - pos) * cell) * pxPerUnit; // distance in pixels
    float size = mix(0.5, 1.6, pow(hash12(id + 7.7), 4.0));
    float tw = 0.75 + 0.25 * sin(u_time * (1.0 + 3.0 * h) + h * 40.0);
    float b = smoothstep(size + 0.8, size * 0.3, d) * tw;
    // a soft halo, kept inside the cell (it would be clipped at the cell border otherwise)
    float halo = min(size * 4.0, 0.18 * cell * pxPerUnit);
    b += smoothstep(halo, 0.0, d) * 0.06 * tw;
    vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.85, 0.7), hash12(id + 2.3));
    c = tint * b;
  }
  return c;
}

void main() {
  float c = cos(u_angle), s = sin(u_angle);
  vec2 local = v_ndc * u_half;
  vec2 w = vec2(c * local.x - s * local.y, s * local.x + c * local.y);
  vec3 col = mix(vec3(0.015, 0.02, 0.06), vec3(0.03, 0.025, 0.08), v_ndc.y * 0.5 + 0.5);
  // nebula, far away
  vec2 np = (u_cam * 0.04 + w * 0.06) * 0.25;
  float n = fbm(np * 12.0 + vec2(3.0, 1.0));
  float n2 = fbm(np * 20.0 - vec2(5.0, 2.0));
  col += vec3(0.20, 0.07, 0.30) * smoothstep(0.45, 0.9, n) * 0.55;
  col += vec3(0.04, 0.16, 0.24) * smoothstep(0.5, 0.95, n2) * 0.5;
  // three star layers with increasing parallax
  float layer[3] = float[3](0.05, 0.12, 0.25);
  float cell[3] = float[3](0.9, 1.6, 2.8);
  for (int i = 0; i < 3; i++) {
    float f = layer[i];
    vec2 p = u_cam * f + w * (0.35 + f);
    col += stars(p, cell[i], u_pxPerMetre * (0.35 + f), float(i) * 13.0) * (0.55 + 0.25 * float(i));
  }
  // meteors falling on the ember planet, seen from far away: streaks across the starfield in their
  // direction (fading out when the real one is near the view)
  for (int i = 0; i < 4; i++) {
    vec4 m = u_meteors[i];
    float sp = length(m.zw);
    if (sp < 0.5) continue;
    vec2 d = m.xy - u_cam;
    float far = smoothstep(16.0, 30.0, length(d));
    if (far <= 0.0) continue;
    vec2 P = d * 0.2;
    vec2 dir = m.zw / sp;
    vec2 rel = w - P;
    float t = dot(rel, -dir);
    float perp = abs(dot(rel, vec2(-dir.y, dir.x))) * u_pxPerMetre;
    float L = 2.2;
    if (t > -0.05 && t < L) {
      float b = (1.0 - t / L) * smoothstep(1.6, 0.2, perp) * far;
      col += vec3(1.0, 0.8, 0.55) * b * 0.9;
    }
  }
  o = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------------------- triangle meshes
export const MESH_VS = HEADER + `
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec4 a_col;
layout(location = 2) in float a_kind;
uniform mat3 u_view;
out vec4 v_col;
out vec2 v_world;
flat out int v_kind;
void main() {
  v_col = a_col;
  v_world = a_pos;
  v_kind = int(a_kind + 0.5);
  gl_Position = vec4((u_view * vec3(a_pos, 1.0)).xy, 0.0, 1.0);
}`;

export const MESH_FS = HEADER + NOISE + `
in vec4 v_col;
in vec2 v_world;
flat in int v_kind;
uniform float u_time;
out vec4 o;
void main() {
  vec3 c = v_col.rgb;
  if (v_kind == 1) {
    float n = fbm(v_world * 1.3);
    float speck = step(0.93, texture(u_noise, v_world * (9.0 / 256.0)).b);
    c *= 0.82 + 0.3 * n;
    c += speck * 0.04;
  } else if (v_kind == 2) {
    c *= 1.1 + 0.15 * sin(u_time * 7.0 + v_world.x * 3.0);
  }
  o = vec4(c * v_col.a, v_col.a);
}`;

// ---------------------------------------------------------------------------- sprites / glows
export const SPRITE_VS = HEADER + `
layout(location = 0) in vec2 a_pos;
layout(location = 1) in vec2 a_uv;
layout(location = 2) in vec4 a_col;
layout(location = 3) in vec2 a_mode;
uniform mat3 u_view;
out vec2 v_uv;
out vec4 v_col;
flat out vec2 v_mode;
void main() {
  v_uv = a_uv;
  v_col = a_col;
  v_mode = a_mode;
  gl_Position = vec4((u_view * vec3(a_pos, 1.0)).xy, 0.0, 1.0);
}`;

// output is premultiplied; glow modes write alpha 0, which makes them additive under
// blendFunc(ONE, ONE_MINUS_SRC_ALPHA)
export const SPRITE_FS = HEADER + `
in vec2 v_uv;
in vec4 v_col;
flat in vec2 v_mode;
uniform sampler2D u_tex;
uniform float u_time;
out vec4 o;
void main() {
  int mode = int(v_mode.x + 0.5);
  vec2 q = v_uv * 2.0 - 1.0;
  float r = length(q);
  if (mode == 0) {
    o = texture(u_tex, v_uv) * v_col;
  } else if (mode == 1) {
    float a = max(0.0, 1.0 - r);
    a = a * a * (0.6 + 0.4 * a);
    o = vec4(v_col.rgb * a * v_col.a, 0.0);
  } else if (mode == 2) {
    // atmosphere: brightest at the surface (r = inner), fading outwards; rim light inside
    float inner = v_mode.y;
    float t = (r - inner) / (1.0 - inner);
    float a = r < inner ? smoothstep(inner * 0.86, inner, r) * 0.55 : exp(-t * 3.2) * (1.0 - t);
    a = max(a, 0.0);
    float swirl = 0.0;
    if (v_col.a < 0.99) {
      // Escher planet: slowly rotating spiral streaks show the swirl field
      float ang = atan(q.y, q.x);
      swirl = 0.5 + 0.5 * sin(ang * 6.0 + r * 18.0 + u_time * 1.6);
      swirl *= smoothstep(1.0, inner, r) * step(inner, r) * 0.6;
    }
    o = vec4(v_col.rgb * (a * 0.55 + swirl * 0.18), 0.0);
  } else if (mode == 3) {
    // four point sparkle
    float a = max(0.0, 1.0 - abs(q.x * q.y) * 18.0 - r * 0.8) + max(0.0, 1.0 - r * 2.2) * 0.8;
    o = vec4(v_col.rgb * a * v_col.a, 0.0);
  } else if (mode == 5) {
    float inner = v_mode.y;
    float t = (r - inner) / (1.0 - inner);
    float a = r < inner ? smoothstep(inner * 0.86, inner, r) * 0.55 : exp(-t * 3.2) * (1.0 - t);
    float side = 0.5 + 0.5 * cos(atan(-q.y, q.x) - v_col.a * 6.2831853);
    a = max(a, 0.0) * side * side;
    o = vec4(v_col.rgb * a * 0.6, 0.0);
  } else if (mode == 7) {
    // cloud puff: soft edged, lit from its top (v runs downwards)
    float a = smoothstep(1.0, 0.5, r);
    vec3 c = v_col.rgb * (0.78 + 0.3 * (-q.y * 0.5 + 0.5));
    o = vec4(c * a, a) * v_col.a;
  } else if (mode == 8) {
    // soap bubble: a thin-film rim (hue from the film thickness, swirling), a clear middle, a highlight
    float a = smoothstep(1.0, 0.9, r) * (0.12 + 0.88 * smoothstep(0.45, 0.97, r));
    float film = r * 1.7 + v_mode.y + u_time * 0.12 + atan(q.y, q.x) * 0.16 + 0.15 * sin(u_time * 1.3 + q.x * 4.0);
    vec3 c = 0.55 + 0.45 * cos(6.2831853 * (film + vec3(0.0, 0.33, 0.67)));
    c = mix(vec3(1.0), c, 0.7);
    float spot = smoothstep(0.24, 0.0, length(q - vec2(-0.38, 0.42)));
    float spot2 = smoothstep(0.12, 0.0, length(q - vec2(0.4, -0.35))) * 0.5;
    o = vec4(c * a * 0.8 + vec3(spot + spot2), (a * 0.5 + spot) * v_col.a);
  } else if (mode == 9) {
    // a gum strand: opaque in the middle, soft at its sides, a highlight along one edge
    float s = abs(v_uv.y * 2.0 - 1.0);
    float a = smoothstep(1.0, 0.55, s);
    vec3 c = v_col.rgb * (0.85 + 0.35 * smoothstep(0.6, 0.0, abs(v_uv.y - 0.32) * 2.0));
    o = vec4(c * a, a) * v_col.a;
  } else if (mode == 6) {
    vec4 tx = texture(u_tex, v_uv);
    o = vec4(tx.rgb * v_col.rgb, tx.a) * v_col.a;
  } else {
    // soft mist puff
    float a = smoothstep(1.0, 0.0, r);
    a *= a * 0.3;
    o = vec4(v_col.rgb * a * v_col.a, a * v_col.a * 0.5);
  }
}`;

// ---------------------------------------------------------------------------- particles
// one instance per particle; attributes come straight from Box2D's zero-copy views
const PARTICLE_VS_COMMON = HEADER + `
layout(location = 0) in vec2 a_p;
layout(location = 1) in vec4 a_c;
layout(location = 2) in vec2 a_v;
layout(location = 3) in float a_w;
uniform mat3 u_view;
uniform float u_size;
uniform vec2 u_mat;     // material range, inclusive
uniform float u_streak; // 1: only falling rain (the crisp streak pass)
out vec2 v_q;
out vec3 v_col;
out float v_foam;
out float v_weight;
flat out float v_mat;
void main() {
  float mat = floor(a_c.a * 255.0 + 0.5);
  v_mat = mat;
  if (mat < u_mat.x || mat > u_mat.y) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 q = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  v_q = q;
  v_col = a_c.rgb;
  v_weight = a_w;
  float speed = length(a_v);
  // spray: fast particles, and particles with few neighbours (low weight)
  float foam = smoothstep(4.5, 11.0, speed) + (1.0 - smoothstep(0.35, 0.95, a_w)) * 0.6;
  v_foam = mat >= 255.0 ? clamp(foam, 0.0, 1.0) : 0.0;
  vec2 p = a_p + q * u_size;
  if (u_streak > 0.5 && speed <= 2.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (mat == 254.0 && speed > 2.5) {
    // rain: a thin streak stretched along the velocity while it falls (a blob once it has pooled)
    vec2 d = a_v / speed;
    vec2 n = vec2(-d.y, d.x);
    float len = 1.0 + min(speed, 16.0) * 0.16;
    p = a_p + (d * q.y * len + n * q.x * 0.55) * u_size;
    v_foam = 0.35;
  }
  gl_Position = vec4((u_view * vec3(p, 1.0)).xy, 0.0, 1.0);
}`;
export const PARTICLE_VS = PARTICLE_VS_COMMON;

// soft blobs into the accumulation targets: (rgb * w, w) and (foam * w)
export const SPLAT_FS = HEADER + `
in vec2 v_q;
in vec3 v_col;
in float v_foam;
in float v_weight;
flat in float v_mat;
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
uniform float u_gain;
void main() {
  float r2 = dot(v_q, v_q);
  if (r2 > 1.0) discard;
  float w = 1.0 - r2;
  w = w * w * u_gain;
  o0 = vec4(v_col * w, w);
  // green: lava (composited emissive instead of as water); blue: opaque matter (bubble foam 248, mud 242)
  float lava = v_mat < 240.0 && v_mat >= 236.0 ? 1.0 : 0.0;
  // (and the materials showcase's oil 241 and thick paint 243: shaded by where they are, see COMPOSITE_FS)
  float opaque = v_mat == 248.0 || v_mat == 242.0 || v_mat == 244.0 || v_mat == 241.0 || v_mat == 243.0 || v_mat == 240.0 ? 1.0 : 0.0;
  o1 = vec4(v_foam * w, lava * w, opaque * w, w);
}`;

// crisp sand grains straight into the scene
export const SAND_FS = HEADER + NOISE + `
in vec2 v_q;
in vec3 v_col;
in float v_foam;
in float v_weight;
flat in float v_mat;
uniform float u_time;
out vec4 o;
void main() {
  float r = length(v_q);
  if (v_mat == 254.0) {
    // a falling rain drop: a thin bright streak, more opaque at its head
    float a = smoothstep(1.0, 0.3, abs(v_q.x)) * smoothstep(1.0, 0.6, abs(v_q.y)) * (0.45 + 0.35 * (v_q.y * -0.5 + 0.5));
    if (a <= 0.01) discard;
    o = vec4(vec3(0.72, 0.85, 1.0) * a, a * 0.85);
    return;
  }
  if (v_mat >= 232.0) {
    // snow (233) and snowballs (234): soft overlapping puffs, blue-white shading, ambient occlusion
    // from the weight, and glints that twinkle (keyed on the grain's colour jitter)
    float a = smoothstep(1.0, 0.3, r);
    a *= a * (3.0 - 2.0 * a);
    if (a <= 0.01) discard;
    float ao = 1.04 - 0.2 * clamp(v_weight - 0.5, 0.0, 1.5);
    float lit = 0.92 + 0.12 * dot(normalize(v_q + vec2(0.001)), vec2(-0.6, 0.8)) * (1.0 - r);
    vec3 c = v_col * ao * lit * mix(vec3(0.86, 0.91, 1.0), vec3(1.0), smoothstep(0.9, 0.2, r));
    float seed = hash12(v_col.rb * 255.0 + 7.0);
    float tw = sin(u_time * (2.0 + seed * 5.0) + seed * 40.0);
    float star = smoothstep(0.92, 1.0, tw) * step(0.55, seed) * smoothstep(0.45, 0.0, r);
    c += vec3(1.0) * star * 0.9;
    if (v_mat == 234.0) c *= 0.97 + 0.06 * smoothstep(0.8, 0.0, r);
    o = vec4(c * a, a);
    return;
  }
  if (v_mat == 224.0) {
    // gravel: an angular stone (its outline from the grain's own jitter), lit facets, a dark edge
    float seed = hash12(v_col.rg * 255.0);
    float ang = atan(v_q.y, v_q.x) + seed * 6.2831853;
    float k = 5.0 + floor(seed * 3.0);
    float facet = cos(3.14159265 / k) / cos(mod(ang, 6.2831853 / k) - 3.14159265 / k);
    float edge = 0.86 * facet;
    float a = smoothstep(edge, edge - 0.08, r);
    if (a <= 0.0) discard;
    float face = floor((ang / 6.2831853) * k);
    float shadeF = 0.8 + 0.35 * hash12(vec2(face, seed * 91.0));
    float ao = 1.06 - 0.3 * clamp(v_weight - 0.6, 0.0, 1.2);
    vec3 c = v_col * shadeF * ao * (0.88 + 0.2 * dot(normalize(v_q + vec2(0.001)), vec2(-0.6, 0.8)) * smoothstep(0.0, 0.7, r));
    c *= 1.0 - 0.45 * smoothstep(edge - 0.2, edge, r);
    c += 0.06 * (hash12(floor(v_q * 6.0) + seed * 13.0) - 0.5);
    o = vec4(c * a, a);
    return;
  }
  if (v_mat == 228.0) {
    // solid gold nuggets: lumpy, metallic (dark where the light does not reach, bright highlights), glints
    float seed = hash12(v_col.gb * 255.0);
    float lump = 0.84 + 0.08 * sin(atan(v_q.y, v_q.x) * 3.0 + seed * 20.0);
    float a = smoothstep(lump, lump - 0.1, r);
    if (a <= 0.0) discard;
    vec2 n2 = v_q / max(lump, 0.01);
    vec3 N = normalize(vec3(n2, sqrt(max(0.0, 1.0 - dot(n2, n2)))));
    float diff = max(0.0, dot(N, normalize(vec3(-0.5, 0.7, 0.6))));
    float spec = pow(max(0.0, dot(N, normalize(vec3(-0.3, 0.5, 1.0)))), 24.0);
    vec3 c = vec3(0.45, 0.28, 0.05) + vec3(0.75, 0.55, 0.16) * diff + vec3(1.0, 0.95, 0.75) * spec * 1.1;
    float g = hash12(vec2(seed * 77.0, floor(u_time * 2.5)));
    c += vec3(1.0, 0.95, 0.8) * step(0.93, g) * smoothstep(0.5, 0.0, length(v_q - vec2(-0.25, 0.3))) * 1.5;
    o = vec4(c * a, a);
    return;
  }
  if (v_mat == 226.0) {
    // spring net beads: polished copper
    float a = smoothstep(0.9, 0.75, r);
    if (a <= 0.0) discard;
    float hl = smoothstep(0.45, 0.0, length(v_q - vec2(-0.28, 0.32)));
    vec3 c = v_col * (0.7 + 0.35 * (1.0 - r)) + vec3(1.0, 0.85, 0.65) * hl * 0.8;
    o = vec4(c * a, a);
    return;
  }
  float a = smoothstep(1.0, 0.75, r);
  if (a <= 0.0) discard;
  // ambient occlusion from the particle weight (buried grains are darker) and a top-left light
  float ao = 1.08 - 0.32 * clamp(v_weight - 0.6, 0.0, 1.2);
  float lit = 0.9 + 0.18 * dot(normalize(v_q + vec2(0.001)), vec2(-0.6, 0.8)) * (1.0 - r);
  vec3 c = v_col * ao * lit;
  // rare glints, keyed on the grain's own colour jitter (stable per grain)
  float g = hash12(v_col.rg * 255.0 + floor(u_time * 3.0));
  c += vec3(1.0, 0.95, 0.8) * step(0.985, g) * smoothstep(0.6, 0.0, r) * 0.8;
  o = vec4(c * a, a);
}`;

// ---------------------------------------------------------------------------- blur (bilateral-ish)
export const BLUR_FS = HEADER + `
in vec2 v_uv;
out vec4 o;
uniform sampler2D u_tex;
uniform vec2 u_step;
void main() {
  vec4 c0 = texture(u_tex, v_uv);
  vec4 a1 = texture(u_tex, v_uv + u_step * 1.3846);
  vec4 b1 = texture(u_tex, v_uv - u_step * 1.3846);
  vec4 a2 = texture(u_tex, v_uv + u_step * 3.2308);
  vec4 b2 = texture(u_tex, v_uv - u_step * 3.2308);
  // keep edges: samples with very different thickness count less
  float w0 = 0.2270270;
  float wa1 = 0.3162162 * exp(-abs(a1.a - c0.a) * 0.9), wb1 = 0.3162162 * exp(-abs(b1.a - c0.a) * 0.9);
  float wa2 = 0.0702703 * exp(-abs(a2.a - c0.a) * 0.9), wb2 = 0.0702703 * exp(-abs(b2.a - c0.a) * 0.9);
  o = (c0 * w0 + a1 * wa1 + b1 * wb1 + a2 * wa2 + b2 * wb2) / (w0 + wa1 + wb1 + wa2 + wb2);
}`;

// ---------------------------------------------------------------------------- composite
export const COMPOSITE_FS = HEADER + NOISE + `
in vec2 v_uv;
in vec2 v_ndc;
out vec4 o;
uniform sampler2D u_scene;
uniform sampler2D u_water;
uniform sampler2D u_foam;
uniform sampler2D u_jelly;
uniform vec2 u_texel;      // water target texel
uniform vec2 u_sun;        // sun direction in screen space (rotates with the world)
uniform float u_time;
uniform vec2 u_cam;
uniform float u_angle;
uniform vec2 u_half;
uniform float u_thresh;
uniform float u_scale;     // accumulation scale (1 for float targets)
uniform float u_refract;
// the materials showcase: regions (x, y, radius) where molten matter is gold, opaque matter is oil (lab)
// or paint (atelier), and soft bodies are mercury (lab) or rubber (atelier)
uniform vec3 u_lab;
uniform vec3 u_atelier;
uniform vec3 u_peak;

float thick(vec2 uv) { return texture(u_water, uv).a * u_scale; }
float jthick(vec2 uv) { return texture(u_jelly, uv).a * u_scale; }

void main() {
  vec3 scene = texture(u_scene, v_uv).rgb;
  vec3 col = scene;
  vec2 wpos;
  {
    float c0 = cos(u_angle), s0 = sin(u_angle);
    vec2 l0 = v_ndc * u_half;
    wpos = u_cam + vec2(c0 * l0.x - s0 * l0.y, s0 * l0.x + c0 * l0.y);
  }
  float inLab = step(length(wpos - u_lab.xy), u_lab.z);
  float inAtelier = step(length(wpos - u_atelier.xy), u_atelier.z);
  float inPeak = step(length(wpos - u_peak.xy), u_peak.z);

  // ------------------------------------------------ water (and paint, honey)
  vec4 W = texture(u_water, v_uv);
  float T = W.a * u_scale;
  vec4 FW = texture(u_foam, v_uv);
  float lavaK = FW.g / max(FW.a, 1e-5);
  // heat shimmer: lava just below this pixel on screen (the camera keeps local up at the top)
  vec4 FB = texture(u_foam, v_uv - vec2(0.0, 0.035));
  // (cast gold in the lab is in the lava range but cold: its red is low, see MAT_GOLD_LUMP)
  vec4 WB = texture(u_water, v_uv - vec2(0.0, 0.035));
  float coldB = inLab * smoothstep(0.85, 0.65, WB.r / max(WB.a, 1e-5));
  float heat = FB.g * u_scale * (1.0 - step(u_thresh * 0.4, T)) * (1.0 - coldB);
  float cold = inLab * smoothstep(0.85, 0.65, W.r / max(W.a, 1e-5));
  if (heat > 0.05) {
    float c0 = cos(u_angle), s0 = sin(u_angle);
    vec2 l0 = v_ndc * u_half;
    vec2 w0 = u_cam + vec2(c0 * l0.x - s0 * l0.y, s0 * l0.x + c0 * l0.y);
    float n0 = tnoise(w0 * 3.0 + vec2(0.0, -u_time * 1.6)) - 0.5;
    vec2 wob = vec2(n0, tnoise(w0 * 2.3 - vec2(u_time, u_time * 1.3)) - 0.5) * 0.006 * min(heat, 2.0);
    col = texture(u_scene, v_uv + wob).rgb;
    // the glow of the lava on what is above it
    col += vec3(1.0, 0.35, 0.08) * min(heat, 1.5) * 0.12;
  }
  if (lavaK > 0.5 && T > u_thresh * 0.4) {
    // lava: opaque and emissive, hot core by thickness, a dark crust at the thin edges that drifts
    float c = cos(u_angle), s = sin(u_angle);
    vec2 local = v_ndc * u_half;
    vec2 world = u_cam + vec2(c * local.x - s * local.y, s * local.x + c * local.y);
    vec3 pc = W.rgb / max(W.a, 1e-5);
    float surf = smoothstep(u_thresh * 0.5, u_thresh * 1.1, T);
    float hot = smoothstep(u_thresh * 1.2, u_thresh * 5.5, T);
    float crack = tnoise(world * 1.7 + vec2(u_time * 0.05, -u_time * 0.03));
    float crack2 = tnoise(world * 4.1 - vec2(u_time * 0.08, u_time * 0.02));
    float veins = pow(1.0 - abs(crack - crack2), 6.0);
    float crust = (1.0 - hot) * smoothstep(0.35, 0.75, crack);
    vec3 core = mix(vec3(1.0, 0.42, 0.06), vec3(1.0, 0.86, 0.38), hot * (0.6 + 0.4 * sin(u_time * 2.0 + crack * 9.0)));
    core = mix(core, pc * 1.2, 0.25);
    vec3 crustC = vec3(0.16, 0.06, 0.05) + vec3(1.0, 0.3, 0.05) * veins * 0.9;
    vec3 lava = mix(core, crustC, clamp(crust * 1.3 + (1.0 - surf) * 0.5, 0.0, 0.92));
    if (inLab > 0.5) {
      // liquid gold: a bright molten sheen that flows, white-hot where thick, deep orange at the thin edge
      float flow = tnoise(world * 2.6 + vec2(u_time * 0.35, -u_time * 0.22));
      float flow2 = tnoise(world * 5.3 - vec2(u_time * 0.5, u_time * 0.1));
      vec3 gold = mix(vec3(1.0, 0.58, 0.1), vec3(1.0, 0.86, 0.36), hot * 0.7 + 0.3 * flow);
      gold += vec3(1.0, 0.97, 0.8) * pow(1.0 - abs(flow - flow2), 10.0) * 0.7;
      lava = mix(gold, vec3(0.78, 0.3, 0.04), (1.0 - surf) * 0.7);
      if (cold > 0.0) {
        // cast gold: polished cold metal, lit from the top left (the camera keeps local up at the top),
        // a soft reflection of the scene, a dark rim; the molten gold blends into it as it sets
        vec2 gg = vec2(thick(v_uv + vec2(u_texel.x, 0.0)) - thick(v_uv - vec2(u_texel.x, 0.0)),
                       thick(v_uv + vec2(0.0, u_texel.y)) - thick(v_uv - vec2(0.0, u_texel.y)));
        vec3 N = normalize(vec3(-gg * 2.0, 1.0));
        float diff = max(0.0, dot(N, normalize(vec3(-0.5, 0.7, 0.6))));
        float spec = pow(max(0.0, dot(N, normalize(vec3(-0.3, 0.5, 1.0)))), 30.0);
        vec3 metal = vec3(0.4, 0.26, 0.06) + vec3(0.7, 0.5, 0.15) * diff + vec3(1.0, 0.95, 0.75) * spec * 1.2;
        metal += texture(u_scene, v_uv + N.xy * 0.03).rgb * vec3(0.9, 0.72, 0.32) * 0.22;
        metal += vec3(0.04) * (tnoise(world * 9.0) - 0.5);
        metal = mix(metal, vec3(0.3, 0.18, 0.04), (1.0 - surf) * 0.6);
        lava = mix(lava, metal, cold);
      }
    }
    col = mix(col, lava, surf);
    // soft emissive halo past the edge (none round cast gold)
    col += vec3(1.0, 0.4 + 0.25 * inLab, 0.1) * (1.0 - surf) * 0.25 * (1.0 - cold);
  } else if (lavaK > 0.25) {
    col += vec3(1.0, 0.35, 0.08) * smoothstep(0.0, u_thresh * 0.4, T) * 0.35 * (1.0 - cold);
  } else if (T > u_thresh * 0.4) {
    vec3 pc = W.rgb / max(W.a, 1e-5);
    float surf = smoothstep(u_thresh * 0.55, u_thresh * 1.25, T);
    vec2 g = vec2(thick(v_uv + vec2(u_texel.x, 0.0)) - thick(v_uv - vec2(u_texel.x, 0.0)),
                  thick(v_uv + vec2(0.0, u_texel.y)) - thick(v_uv - vec2(0.0, u_texel.y)));
    vec3 N = normalize(vec3(-g * 1.6, 1.0));
    // refraction with a little dispersion
    vec2 off = N.xy * u_refract * surf;
    vec3 refr = vec3(texture(u_scene, v_uv + off).r, texture(u_scene, v_uv + off * 1.15).g, texture(u_scene, v_uv + off * 1.3).b);
    // Beer-Lambert: light passing through thickness T is absorbed per channel; the absorption
    // comes from the particle colour (blue water absorbs red first, honey absorbs blue)
    vec3 absorb = (1.0 - pc) * 0.9 + 0.04;
    float depth = T * 0.55;
    vec3 trans = exp(-absorb * depth);
    vec3 scatter = pc * (1.0 - exp(-depth * 0.7)) * 0.55;
    vec3 water = refr * trans + scatter;
    // caustic shimmer inside thick water (world anchored)
    float c = cos(u_angle), s = sin(u_angle);
    vec2 local = v_ndc * u_half;
    vec2 world = u_cam + vec2(c * local.x - s * local.y, s * local.x + c * local.y);
    float ca = tnoise(world * 2.2 + vec2(u_time * 0.7, -u_time * 0.5));
    float cb = tnoise(world * 3.1 - vec2(u_time * 0.4, u_time * 0.8));
    float caustic = pow(1.0 - abs(ca - cb), 8.0);
    water += mix(pc, vec3(1.0), 0.5) * caustic * 0.12 * smoothstep(2.0, 6.0, T);
    // Fresnel rim and specular glint from the sun
    vec3 V = vec3(0.0, 0.0, 1.0);
    float fres = pow(1.0 - max(N.z, 0.0), 3.0);
    vec3 L = normalize(vec3(u_sun, 0.9));
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 90.0) * 1.4 + pow(max(dot(N, H), 0.0), 12.0) * 0.12;
    water += vec3(0.85, 0.95, 1.0) * (fres * 0.55 + spec);
    // meniscus: a bright thin line where the surface is
    float edge = surf * (1.0 - smoothstep(u_thresh * 1.25, u_thresh * 2.6, T));
    water += vec3(0.7, 0.9, 1.0) * edge * 0.35;
    // foam and spray
    float F = texture(u_foam, v_uv).r / max(texture(u_foam, v_uv).a, 1e-5);
    float foam = clamp(F * 1.6, 0.0, 1.0) * smoothstep(u_thresh * 0.3, u_thresh, T);
    water = mix(water, vec3(0.92, 0.97, 1.0), foam * 0.85);
    float alpha = max(surf, foam * smoothstep(u_thresh * 0.4, u_thresh * 0.8, T) * 0.8);
    // opaque matter: bubble foam and mud (their share of the particles at this pixel); which of the two
    // comes from the brightness of the mean particle colour (white foam, brown mud)
    float opq = FW.b / max(FW.a, 1e-5);
    if (opq > 0.12) {
      float lum = dot(pc, vec3(0.3, 0.59, 0.11));
      float foamy = smoothstep(0.45, 0.75, lum);
      float lit = 0.82 + 0.3 * dot(N.xy * 2.0, u_sun) + 0.12 * N.z;
      // foam: puffy edge, soft shading, a froth of small bubbles with thin-film rims and glints
      vec2 cp = world * 6.5 + vec2(0.0, u_time * 0.04);
      vec2 gi = floor(cp), gf = fract(cp);
      vec2 bo = hash22(gi) * 0.5 + 0.25;
      float dd = length(gf - bo);
      float rad = 0.2 + 0.22 * hash12(gi + 3.1);
      float ring = smoothstep(rad + 0.03, rad - 0.02, dd) - smoothstep(rad - 0.05, rad - 0.11, dd);
      float glint = smoothstep(0.07, 0.0, length(gf - bo + vec2(rad * 0.45, -rad * 0.45))) * step(0.3, hash12(gi + 9.0));
      vec2 cp2 = world * 13.0 - vec2(u_time * 0.03, 0.0);
      vec2 g2 = floor(cp2), f2 = fract(cp2);
      float d2 = length(f2 - (hash22(g2) * 0.5 + 0.25));
      float ring2 = smoothstep(0.2, 0.16, d2) - smoothstep(0.14, 0.09, d2);
      vec3 irid = 0.6 + 0.4 * cos(6.2831853 * (dd * 2.5 + u_time * 0.08 + vec3(0.0, 0.33, 0.67)));
      vec3 foamC = vec3(0.95, 0.95, 1.0) * lit;
      foamC *= 0.9 + 0.1 * smoothstep(u_thresh, u_thresh * 4.0, T);
      foamC = mix(foamC, irid * 1.05, (ring * 0.35 + ring2 * 0.18));
      foamC += vec3(1.0) * glint * 0.7 + ring * 0.06;
      float foamA = smoothstep(u_thresh * 0.3, u_thresh * 0.85, T);
      // mud: opaque earth with grit, darker where thick, and a wet sheen
      float grit = tnoise(world * 9.0) - 0.5;
      vec3 mudC = pc * (0.78 + 0.22 * lit) * (1.0 - 0.18 * smoothstep(u_thresh * 2.0, u_thresh * 6.0, T)) + grit * 0.06;
      vec3 Lm = normalize(vec3(u_sun, 0.8));
      float sheen = pow(max(dot(N, normalize(Lm + vec3(0.0, 0.0, 1.0))), 0.0), 36.0) * 0.8 + fres * 0.18;
      mudC += vec3(0.95, 0.9, 0.8) * sheen;
      float mudA = smoothstep(u_thresh * 0.5, u_thresh * 1.0, T);
      vec3 oc = mix(mudC, foamC, foamy);
      float oa = mix(mudA, foamA, foamy);
      // gum: saturated (foam is white, mud a dull brown): glossy candy, a soft inner glow
      float sat = max(pc.r, max(pc.g, pc.b)) - min(pc.r, min(pc.g, pc.b));
      float gumK = smoothstep(0.3, 0.45, sat) * smoothstep(0.3, 0.45, lum);
      if (gumK > 0.0) {
        vec3 Lg = normalize(vec3(u_sun, 0.7));
        float specG = pow(max(dot(N, normalize(Lg + vec3(0.0, 0.0, 1.0))), 0.0), 48.0);
        vec3 gumC = pc * (0.72 + 0.3 * lit) + pc * 0.18 * smoothstep(u_thresh * 1.5, u_thresh * 5.0, T);
        gumC += vec3(1.0) * (specG * 0.9 + fres * 0.25);
        oc = mix(oc, gumC, gumK);
        oa = mix(oa, smoothstep(u_thresh * 0.45, u_thresh * 0.95, T), gumK);
      }
      if (inLab > 0.5) {
        // oil: nearly black, glossy, a thin-film rainbow sheen on its surface and slopes
        float film = T * 0.22 + dot(N.xy, vec2(1.7, 0.9)) * 1.4 + tnoise(world * 1.3 + vec2(u_time * 0.06, 0.0)) * 1.3;
        vec3 irid = 0.5 + 0.5 * cos(6.2831853 * (film + vec3(0.0, 0.33, 0.67)));
        float sheen = 0.16 + 0.5 * fres + 0.25 * (1.0 - smoothstep(u_thresh * 1.2, u_thresh * 3.0, T));
        vec3 oilC = pc * 0.55 * (0.8 + 0.3 * lit) + irid * sheen * 0.55;
        vec3 Lo = normalize(vec3(u_sun, 0.8));
        oilC += vec3(1.0) * pow(max(dot(N, normalize(Lo + vec3(0.0, 0.0, 1.0))), 0.0), 70.0) * 1.2;
        oc = oilC;
        oa = smoothstep(u_thresh * 0.45, u_thresh * 0.95, T);
      } else if (inPeak > 0.5) {
        // snow: matte white, blue in the shade (from the surface normal), brighter where it is deep, and
        // glints that twinkle (world-anchored cells)
        float litS = 0.74 + 0.36 * dot(N.xy * 2.0, u_sun) + 0.12 * N.z;
        vec3 snowC = mix(vec3(0.66, 0.75, 0.93), vec3(1.0, 1.0, 1.02), clamp(litS, 0.0, 1.0));
        snowC *= 0.9 + 0.1 * smoothstep(u_thresh, u_thresh * 5.0, T);
        snowC = mix(snowC, pc * 1.05, 0.12);
        vec2 cg = world * 13.0;
        vec2 gi = floor(cg), gf = fract(cg) - 0.5;
        float h = hash12(gi);
        float tw = 0.5 + 0.5 * sin(u_time * (2.5 + h * 6.0) + h * 40.0);
        snowC += vec3(1.0) * step(0.86, h) * smoothstep(0.14, 0.0, length(gf)) * tw * tw * 1.3;
        oc = snowC;
        oa = smoothstep(u_thresh * 0.4, u_thresh * 0.85, T);
      } else if (inAtelier > 0.5) {
        // thick paint: wet, glossy, opaque, in whatever colour the mixing made
        vec3 Lp = normalize(vec3(u_sun, 0.75));
        float specP = pow(max(dot(N, normalize(Lp + vec3(0.0, 0.0, 1.0))), 0.0), 40.0);
        oc = pc * (0.78 + 0.32 * lit) + vec3(1.0) * (specP * 0.75 + fres * 0.15);
        oa = smoothstep(u_thresh * 0.45, u_thresh * 0.95, T);
      }
      float k = smoothstep(0.12, 0.5, opq);
      water = mix(water, oc, k);
      alpha = mix(alpha, oa, k);
    }
    col = mix(col, water, alpha);
  }

  // ------------------------------------------------ jellies: translucent, glowing core, thick rim
  vec4 J = texture(u_jelly, v_uv);
  float TJ = J.a * u_scale;
  if (TJ > u_thresh * 0.4) {
    vec3 jc = J.rgb / max(J.a, 1e-5);
    float surf = smoothstep(u_thresh * 0.6, u_thresh * 1.1, TJ);
    vec2 g = vec2(jthick(v_uv + vec2(u_texel.x, 0.0)) - jthick(v_uv - vec2(u_texel.x, 0.0)),
                  jthick(v_uv + vec2(0.0, u_texel.y)) - jthick(v_uv - vec2(0.0, u_texel.y)));
    vec3 N = normalize(vec3(-g * 1.2, 1.0));
    vec2 off = N.xy * u_refract * 1.5;
    vec3 behind = texture(u_scene, v_uv + off).rgb;
    float core = smoothstep(u_thresh, u_thresh * 6.0, TJ);
    vec3 body = mix(behind * jc * 1.25, jc * (0.8 + 0.55 * core), 0.62);
    body += jc * core * 0.35; // subsurface glow
    float rim = surf * (1.0 - smoothstep(u_thresh * 1.1, u_thresh * 2.2, TJ));
    body = mix(body, jc * 0.55, rim * 0.6);
    vec3 L = normalize(vec3(u_sun, 0.8));
    float spec = pow(max(dot(N, normalize(L + vec3(0, 0, 1))), 0.0), 60.0);
    body += vec3(1.0) * spec * 1.2;
    // (a smoother normal for the opaque soft bodies: the gradient over a wider footprint)
    vec2 gw = vec2(jthick(v_uv + vec2(u_texel.x * 3.0, 0.0)) - jthick(v_uv - vec2(u_texel.x * 3.0, 0.0)),
                   jthick(v_uv + vec2(0.0, u_texel.y * 3.0)) - jthick(v_uv - vec2(0.0, u_texel.y * 3.0))) * 0.5;
    if (inLab > 0.5) {
      // mercury: a liquid mirror. The scene behind, flipped and squeezed by the surface normal, as its
      // reflection; a bright sky above and a dark floor below its horizon line; hard highlights; dark at
      // the very edge (grazing reflections of the dark ground)
      vec3 Nm = normalize(vec3(-gw * 2.2, 1.0));
      vec2 ruv = v_uv + vec2(Nm.x * 0.09, -Nm.y * 0.09 + 0.05);
      vec3 env = texture(u_scene, ruv).rgb;
      float envL = dot(env, vec3(0.3, 0.59, 0.11));
      float horizon = smoothstep(-0.35, 0.45, Nm.y + 0.15 * Nm.x);
      vec3 chrome = mix(vec3(0.16, 0.17, 0.2), vec3(0.93, 0.95, 1.0), horizon);
      chrome = mix(chrome, vec3(envL) * vec3(0.95, 0.97, 1.05) * 1.25, 0.38);
      float sp1 = pow(max(dot(Nm, normalize(L + vec3(0, 0, 1))), 0.0), 120.0);
      chrome += vec3(1.0) * sp1 * 2.0 + vec3(0.9, 0.95, 1.0) * pow(1.0 - Nm.z, 2.0) * 0.25;
      chrome *= 1.0 - 0.35 * (1.0 - smoothstep(u_thresh * 0.9, u_thresh * 2.2, TJ));
      body = chrome;
    } else if (inPeak > 0.5) {
      // a snowball: packed snow, matte white with blue shade, a few glints
      vec3 Ns = normalize(vec3(-gw * 1.3, 1.0));
      float litS = 0.76 + 0.34 * dot(Ns.xy * 2.0, u_sun) + 0.1 * Ns.z;
      body = mix(vec3(0.68, 0.76, 0.93), vec3(1.0, 1.0, 1.02), clamp(litS, 0.0, 1.0));
      vec2 cg = wpos * 15.0;
      float h = hash12(floor(cg));
      body += vec3(1.0) * step(0.88, h) * smoothstep(0.15, 0.0, length(fract(cg) - 0.5)) * (0.5 + 0.5 * sin(u_time * 5.0 + h * 30.0));
    } else if (inAtelier > 0.5) {
      // rubber: opaque, saturated, soft shading, a glossy highlight and a darker rim
      vec3 Nr = normalize(vec3(-gw * 1.4, 1.0));
      float litR = 0.72 + 0.35 * dot(Nr.xy * 2.0, u_sun) + 0.1 * Nr.z;
      float specR = pow(max(dot(Nr, normalize(L + vec3(0, 0, 1))), 0.0), 50.0);
      body = jc * litR * (0.88 + 0.18 * core) + vec3(1.0) * specR * 0.9;
      body = mix(body, jc * 0.5, rim * 0.5);
    }
    col = mix(col, body, surf);
  }

  // vignette
  float v = length(v_ndc * vec2(0.85, 1.0));
  col *= 1.0 - 0.32 * smoothstep(0.55, 1.45, v);
  o = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------------------- analytic ocean
export const OCEAN_VS = HEADER + `
layout(location = 0) in vec2 a_polar; // theta, radius
uniform mat3 u_view;
uniform vec2 u_center;
out vec2 v_polar;
out vec2 v_world;
void main() {
  vec2 p = u_center + vec2(cos(a_polar.x), sin(a_polar.x)) * a_polar.y;
  v_polar = a_polar;
  v_world = p;
  gl_Position = vec4((u_view * vec3(p, 1.0)).xy, 0.0, 1.0);
}`;

export const OCEAN_FS = HEADER + NOISE + `
in vec2 v_polar;
in vec2 v_world;
out vec4 o;
uniform float u_time;
uniform float u_radius;
uniform float u_core;
uniform vec2 u_beach;     // beach sector (angles)
uniform vec4 u_ripples[16]; // x, y, age, amplitude
uniform float u_pxPerMetre;

float waves(float s, float t) {
  // layered travelling waves along the circumference (Gerstner-like sharpened crests)
  float h = 0.0;
  h += 0.16 * (1.0 - abs(sin(0.55 * s - 1.1 * t))) - 0.08;
  h += 0.07 * sin(1.3 * s + 1.7 * t + 1.0);
  h += 0.035 * sin(2.9 * s - 2.3 * t + 2.0);
  h += 0.015 * sin(6.1 * s + 3.1 * t);
  return h;
}

void main() {
  float theta = v_polar.x;
  float r = v_polar.y;
  float s = theta * u_radius;
  float h = waves(s, u_time);
  for (int i = 0; i < 16; i++) {
    vec4 rp = u_ripples[i];
    if (rp.w <= 0.0) continue;
    float d = length(v_world - rp.xy);
    float front = rp.z * 2.2;
    float env = exp(-rp.z * 1.3) * smoothstep(front + 0.6, front - 0.4, d) * exp(-d * 0.35);
    h += rp.w * env * sin((d - front) * 5.0);
  }
  float surface = u_radius + h;
  float px = 1.0 / u_pxPerMetre;
  float inside = smoothstep(surface + px, surface - px, r);
  if (inside <= 0.0) discard;
  float depth = surface - r;
  vec3 shallow = vec3(0.10, 0.62, 0.72);
  vec3 deep = vec3(0.02, 0.10, 0.28);
  float k = 1.0 - exp(-depth * 0.75);
  vec3 c = mix(shallow, deep, k);
  // light shafts
  float shaft = tnoise(vec2(theta * 40.0 + u_time * 0.2, r * 0.3));
  c += vec3(0.05, 0.12, 0.12) * smoothstep(0.55, 1.0, shaft) * (1.0 - k);
  // reflected starfield shimmer near the surface
  float tw = hash12(floor(vec2(s * 6.0, depth * 10.0)) + floor(u_time * 4.0));
  c += vec3(0.8, 0.9, 1.0) * step(0.985, tw) * smoothstep(0.6, 0.0, depth) * 0.6;
  // foam line on the surface, stronger on the beach
  float beach = smoothstep(u_beach.x - 0.05, u_beach.x + 0.08, theta) * smoothstep(u_beach.y + 0.1, u_beach.y - 0.05, theta);
  float foamW = 0.07 + beach * 0.12 + 0.05 * tnoise(vec2(s * 2.0, u_time));
  float foam = smoothstep(foamW, 0.0, depth);
  c = mix(c, vec3(0.9, 0.97, 1.0), foam * 0.85);
  float alpha = mix(0.6, 0.9, k) * inside;
  alpha = max(alpha, foam * inside);
  o = vec4(c * alpha, alpha);
}`;
