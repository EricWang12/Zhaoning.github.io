// The room and both 360° views share one scene.png and the tracked grippers in motion.json.
// Each row packs 1024 splats at four RGBA pixels each. An optional fingers.mp4 adds a camera comparison.
"use strict";
{
const $ = id => document.getElementById(id), HANDS = ["left", "right"];
const run = new URLSearchParams(location.search).get("r");
const FOLDER = (/^[0-9]{4}-[0-9]{2}-[0-9]{2}(-[0-9]+)?$/.test(run) ? run : "2026-12-26-1") + "/";
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ── poses: 12 numbers, the rows of [R|t]; view axes are x right, y down, z into the picture
const mul = (a, b) => { const o = new Float64Array(12); for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o[4 * r + c] = a[4 * r] * b[c] + a[4 * r + 1] * b[4 + c] + a[4 * r + 2] * b[8 + c] + (c === 3 ? a[4 * r + 3] : 0); return o; };
const inv = a => { const o = new Float64Array(12); for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) o[4 * r + c] = a[4 * c + r]; o[4 * r + 3] = -(a[r] * a[3] + a[4 + r] * a[7] + a[8 + r] * a[11]); } return o; };
const at = (a, p) => [0, 4, 8].map(r => a[r] * p[0] + a[r + 1] * p[1] + a[r + 2] * p[2] + a[r + 3]);
const gl16 = a => new Float32Array([a[0], a[4], a[8], 0, a[1], a[5], a[9], 0, a[2], a[6], a[10], 0, a[3], a[7], a[11], 1]);
const fromQuat = (q, p) => { const [x, y, z, w] = q; return Float64Array.of(1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), p[0], 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), p[1], 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), p[2]); };
const toQuat = m => { const t = m[0] + m[5] + m[10]; let q; if (t > 0) { const s = 2 * Math.sqrt(1 + t); q = [(m[9] - m[6]) / s, (m[2] - m[8]) / s, (m[4] - m[1]) / s, s / 4]; } else { const i = m[0] > m[5] ? (m[0] > m[10] ? 0 : 2) : m[5] > m[10] ? 1 : 2, j = (i + 1) % 3, k = (i + 2) % 3, e = (r, c) => m[4 * r + c], s = 2 * Math.sqrt(1 + e(i, i) - e(j, j) - e(k, k)); q = []; q[i] = s / 4; q[j] = (e(j, i) + e(i, j)) / s; q[k] = (e(k, i) + e(i, k)) / s; q[3] = (e(k, j) - e(j, k)) / s; } return q; };
const blendQuat = (a, b, t) => { const s = a.reduce((v, x, i) => v + x * b[i], 0) < 0 ? -1 : 1, q = a.map((x, i) => mix(x, s * b[i], t)), n = Math.hypot(...q); return q.map(x => x / n); };
const blend = (a, b, t) => fromQuat(blendQuat(toQuat(a), toQuat(b), t), [3, 7, 11].map(i => mix(a[i], b[i], t)));
const unit = v => { const n = Math.hypot(...v); return v.map(x => x / n); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const lookAt = (eye, to) => { const z = unit(to.map((x, i) => x - eye[i])), x = unit(cross(z, [0, 0, 1])), y = cross(z, x); return Float64Array.of(x[0], y[0], z[0], eye[0], x[1], y[1], z[1], eye[1], x[2], y[2], z[2], eye[2]); };

// ── drawing
const canvas = $("gl"), gl = canvas.getContext("webgl2", {antialias: false, stencil: true, alpha: false, powerPreference: "high-performance"});
function unavailable(message) {
  $("say").textContent = message;
  window.frameElement?.dispatchEvent(new Event("replayerror"));
}
if (!gl) unavailable("3D playback requires WebGL 2.");
else {
const PROJECT = `uniform vec2 u_f; const float near = 0.03, far = 30.0;
vec4 project(vec3 p) { return vec4(p.x * u_f.x, -p.y * u_f.y, (p.z * (far + near) - 2.0 * far * near) / (far - near), p.z); }`;

// Each splat is one texel of four whole numbers: 3x16 position, 3x8 log size, 3x8 turn, 3x8 colour, 6 opacity, 2 largest
const SPLAT_V = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D;
uniform usampler2D u_data; uniform mat4 u_view[3]; uniform uvec2 u_ends; uniform vec3 u_low, u_span; uniform vec2 u_logs, u_size; uniform vec4 u_grow; uniform float u_near;
${PROJECT}
in uint a_index; out vec4 v_color; out vec2 v_at;
void main() {
  uvec4 d = texelFetch(u_data, ivec2(a_index & 1023u, a_index >> 10), 0);
  vec3 p = u_low + u_span * vec3(d.x & 65535u, d.x >> 16, d.y & 65535u) / 65535.0;
  vec3 s = exp(u_logs.x + u_logs.y * vec3((d.y >> 16) & 255u, d.y >> 24, d.z & 255u) / 255.0);
  vec3 e = (vec3((d.z >> 8) & 255u, (d.z >> 16) & 255u, d.z >> 24) / 127.5 - 1.0) * 0.70710678;
  float l = sqrt(max(0.0, 1.0 - dot(e, e))); uint k = d.w >> 30;
  vec4 q = k == 0u ? vec4(l, e) : k == 1u ? vec4(e.x, l, e.yz) : k == 2u ? vec4(e.xy, l, e.z) : vec4(e, l);  // w x y z
  v_color = vec4(d.w & 255u, (d.w >> 8) & 255u, (d.w >> 16) & 255u, (d.w >> 24) & 63u) / vec4(255.0, 255.0, 255.0, 63.0);
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  float wave = u_grow.w - (a_index < u_ends.y ? 0.4 : distance(p, u_grow.xyz));   // the room grows outward from the desk
  if (wave < 0.0) return;
  float young = 1.0 - smoothstep(0.0, 0.7, wave);
  s *= mix(1.0, 0.12, young); v_color.rgb += 0.35 * young * (1.0 - young) * 4.0;
  mat4 V = u_view[a_index < u_ends.x ? 1 : a_index < u_ends.y ? 2 : 0];
  vec3 c = (V * vec4(p, 1.0)).xyz;
  if (c.z < u_near) return;
  mat3 R = mat3(1.0 - 2.0 * (q.z * q.z + q.w * q.w), 2.0 * (q.y * q.z + q.x * q.w), 2.0 * (q.y * q.w - q.x * q.z),
                2.0 * (q.y * q.z - q.x * q.w), 1.0 - 2.0 * (q.y * q.y + q.w * q.w), 2.0 * (q.z * q.w + q.x * q.y),
                2.0 * (q.y * q.w + q.x * q.z), 2.0 * (q.z * q.w - q.x * q.y), 1.0 - 2.0 * (q.y * q.y + q.z * q.z));
  mat3 A = mat3(V) * R * mat3(s.x, 0, 0, 0, s.y, 0, 0, 0, s.z);
  vec2 f = u_f * u_size * 0.5; vec3 rz = vec3(A[0].z, A[1].z, A[2].z);
  vec3 gx = f.x / c.z * (vec3(A[0].x, A[1].x, A[2].x) - c.x / c.z * rz), gy = f.y / c.z * (vec3(A[0].y, A[1].y, A[2].y) - c.y / c.z * rz);
  float a = dot(gx, gx) + 0.15, b = dot(gx, gy), g = dot(gy, gy) + 0.15, m = 0.5 * (a + g), r = length(vec2(0.5 * (a - g), b));
  vec2 dir = abs(b) < 1e-5 ? (a >= g ? vec2(1, 0) : vec2(0, 1)) : normalize(vec2(b, m + r - a));
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 2.0;
  vec2 px = corner.x * min(sqrt(2.0 * (m + r)), 900.0) * dir + corner.y * min(sqrt(2.0 * max(m - r, 0.05)), 900.0) * vec2(dir.y, -dir.x);
  vec4 h = project(c); h.xyz /= h.w;
  if (any(greaterThan(abs(h.xy), vec2(1.6)))) return;
  gl_Position = vec4(h.xy + vec2(px.x, -px.y) * 2.0 / u_size, h.z, 1.0); v_at = corner;
}`;
const SPLAT_F = `#version 300 es
precision highp float; in vec4 v_color; in vec2 v_at; out vec4 color;
void main() { float d = dot(v_at, v_at); if (d > 4.0) discard; float a = exp(-d) * v_color.a; color = vec4(v_color.rgb * a, a); }`;
const PART_V = `#version 300 es
in vec3 a_at; uniform mat4 u_view; ${PROJECT} out vec3 v_at;
void main() { v_at = (u_view * vec4(a_at, 1.0)).xyz; gl_Position = project(v_at); }`;
const PART_F = `#version 300 es
precision highp float; in vec3 v_at; uniform vec3 u_color, u_up; out vec4 color;
void main() {
  vec3 n = normalize(cross(dFdx(v_at), dFdy(v_at))), eye = normalize(-v_at); if (dot(n, eye) < 0.0) n = -n;
  vec3 lamp = normalize(u_up + 0.35 * eye); float edge = pow(1.0 - max(dot(n, eye), 0.0), 3.0);
  color = vec4(u_color * (0.42 + 0.30 * (0.5 + 0.5 * dot(n, u_up)) + 0.38 * max(dot(n, lamp), 0.0)) + 0.18 * pow(max(dot(n, normalize(lamp + eye)), 0.0), 24.0) + 0.10 * edge, 1.0);
}`;
const MARK_V = `#version 300 es
in vec3 a_at; uniform mat4 u_view; ${PROJECT} out vec3 v_at;
void main() { v_at = (u_view * vec4(a_at, 1.0)).xyz; gl_Position = vec4(v_at.x * u_f.x, -v_at.y * u_f.y, v_at.z * 1.0008 - 0.008, v_at.z); }`;   // parts as near as 4 mm
const MARK_F = `#version 300 es
precision highp float; in vec3 v_at; uniform vec4 u_color; out vec4 color;
void main() { vec3 n = normalize(cross(dFdx(v_at), dFdy(v_at))); color = vec4(u_color.rgb * (0.45 + 0.6 * abs(dot(n, vec3(-0.3, -0.62, -0.72)))), u_color.a); }`;
const SHOW_F = `#version 300 es
precision highp float; uniform sampler2D u_parts; uniform vec3 u_line[16]; uniform float u_wide, u_mix; out vec4 color;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy), last = textureSize(u_parts, 0) - 1; vec4 here = texelFetch(u_parts, at, 0); float part = here.a, edge = 0.0;
  for (int i = 0; i < 12; i++) { float w = float(i) * 0.5236, other = texelFetch(u_parts, clamp(at + ivec2(round(u_wide * vec2(cos(w), sin(w)))), ivec2(0), last), 0).a; if (abs(other - here.a) > 0.002) { edge += 1.0; part = max(part, other); } }
  float a = here.a > 0.0 ? u_mix : 0.0, l = smoothstep(0.5, 4.5, edge) * min(1.0, u_mix * 3.0); vec3 rgb = mix(here.rgb, u_line[int(part * 255.0 + 0.5)], l); a = max(a, l); color = vec4(rgb * a, a);
}`;
const LINE_V = `#version 300 es
in vec3 a_from, a_to; uniform mat4 u_view; uniform vec2 u_size; uniform float u_wide, u_count; ${PROJECT} out float v_age; out float v_run;
void main() {
  vec3 p = (u_view * vec4(a_from, 1.0)).xyz, q = (u_view * vec4(a_to, 1.0)).xyz; bool end = (gl_VertexID & 1) == 1;
  if (p.z < 0.05 || q.z < 0.05) { gl_Position = vec4(0, 0, 2, 1); return; }
  vec4 a = project(p), b = project(q), h = end ? b : a; vec2 d = (b.xy / b.w - a.xy / a.w) * u_size; d = length(d) < 1e-3 ? vec2(1, 0) : normalize(d);
  v_age = (float(gl_InstanceID) + float(end)) / u_count; v_run = end ? length(a_to - a_from) : 0.0;
  h.xy += vec2(-d.y, d.x) * (float(gl_VertexID >> 1) * 2.0 - 1.0) * u_wide * mix(0.35, 1.0, v_age) / u_size * h.w; gl_Position = h;
}`;
const LINE_F = `#version 300 es
precision highp float; in float v_age, v_run; uniform vec4 u_color; uniform float u_dash; out vec4 color;
void main() { if (u_dash > 0.0 && fract(v_run / u_dash) > 0.55) discard; float a = u_color.a * (u_dash > 0.0 ? 1.0 : v_age * v_age); color = vec4(u_color.rgb * a, a); }`;
const FILM_V = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0), 0.0, 1.0); }`;
const CIRCLE_F = `#version 300 es
precision highp float;
uniform vec3 u_disk;
out vec4 color;
void main() {
  if (distance(gl_FragCoord.xy, u_disk.xy) > u_disk.z) discard;
  color = vec4(.055, .04, .03, 1.0);
}`;
const FILM_F = `#version 300 es
precision highp float; uniform sampler2D u_film; uniform mat3 u_look; uniform vec2 u_size, u_f, u_tang; uniform vec4 u_lens, u_bend; uniform float u_half; out vec4 color;
void main() {                                                      // the same lens formula the solver uses (MEI)
  vec2 n = gl_FragCoord.xy / u_size * 2.0 - 1.0; vec3 s = normalize(u_look * vec3(n.x / u_f.x, -n.y / u_f.y, 1.0));
  vec2 m = s.xy / (s.z + u_bend.w); float r = dot(m, m);
  vec2 d = m * (1.0 + r * (u_bend.x + r * (u_bend.y + r * u_bend.z))) + vec2(2.0 * u_tang.x * m.x * m.y + u_tang.y * (r + 2.0 * m.x * m.x), u_tang.x * (r + 2.0 * m.y * m.y) + 2.0 * u_tang.y * m.x * m.y);
  vec2 at = u_lens.xy * d + u_lens.zw; float in_ = step(-0.12, s.z) * step(length(at - 0.5), 0.497);
  color = vec4(texture(u_film, vec2((at.x + u_half) * 0.5, at.y)).rgb * in_, 1.0);
}`;
function program(vertex, fragment) {
  const p = gl.createProgram(), u = {};
  for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) { const s = gl.createShader(type); gl.shaderSource(s, text); gl.compileShader(s); gl.attachShader(p, s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); }
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const n = gl.getActiveUniform(p, i).name; u[n.replace("[0]", "")] = gl.getUniformLocation(p, n); }
  return {p, u, a: n => gl.getAttribLocation(p, n)};
}
const circleP = program(FILM_V, CIRCLE_F);
const splatP = program(SPLAT_V, SPLAT_F), partP = program(PART_V, PART_F), lineP = program(LINE_V, LINE_F), filmP = program(FILM_V, FILM_F), markP = program(MARK_V, MARK_F), showP = program(FILM_V, SHOW_F);
const buffer = (data, use = gl.STATIC_DRAW, kind = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(kind, b); gl.bufferData(kind, data, use); return b; };

// ── a helper thread puts the splats in order, far to near
const sorter = new Worker(URL.createObjectURL(new Blob([`
let P, n = 0, low, span, ends, D, I;
onmessage = ({data: m}) => {
  if (m.start) { ({low, span, ends} = m); P = new Float32Array(3 * m.count); D = new Float32Array(m.count); I = new Uint32Array(m.count); return; }
  if (m.rows) { const w = new Uint32Array(m.rows); for (let i = 0; i < w.length; i += 4, n++) { P[3 * n] = low[0] + span[0] * (w[i] & 65535) / 65535; P[3 * n + 1] = low[1] + span[1] * (w[i] >>> 16) / 65535; P[3 * n + 2] = low[2] + span[2] * (w[i + 1] & 65535) / 65535; } return; }
  const result = m.map(sort);
  postMessage(result, result.map(a => a.buffer));
};
function sort(m) {
  let k = 0, near = 1e9, far = 0, from = 0;
  for (const [v, to] of [[m.views[1], ends[0]], [m.views[2], ends[1]], [m.views[0], n]]) {
    for (let i = from; i < Math.min(to, n); i++) {
      const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2], d = v[8] * x + v[9] * y + v[10] * z + v[11];
      if (d < .06 || Math.abs(v[0] * x + v[1] * y + v[2] * z + v[3]) > d * m.tx + .25 || Math.abs(v[4] * x + v[5] * y + v[6] * z + v[7]) > d * m.ty + .25) continue;
      D[k] = d; I[k++] = i; if (d < near) near = d; if (d > far) far = d;
    }
    from = to;
  }
  const bins = new Uint32Array(65537), key = new Uint16Array(k), s = 65535 / Math.max(1e-6, far - near), out = new Uint32Array(k);
  for (let i = 0; i < k; i++) bins[(key[i] = (far - D[i]) * s | 0) + 1]++;
  for (let i = 1; i < 65537; i++) bins[i] += bins[i - 1];
  for (let i = 0; i < k; i++) out[bins[key[i]]++] = I[i];
  return out;
}`], {type: "text/javascript"})));

// ── files
async function read(url, size, each, eachLater) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + " " + r.status);
  const parts = [], body = r.body.getReader(); let got = 0;
  for (;;) { const {done, value} = await body.read(); if (done) break; got += value.length; if (eachLater) await eachLater(value); else if (each) each(value, got); else parts.push(value); $("bar").style.width = Math.min(100, 100 * got / size) + "%"; }
  return parts;
}
// A PNG's exact bytes, row by row as they arrive: a canvas could round colours, so unpack it here (rows are unfiltered).
async function readPng(url, size, width, each) {
  const inflate = new DecompressionStream("deflate"), put = inflate.writable.getWriter(); let skip = 8, need = 0, head = [];
  const feeding = read(url, size, null, async value => {
    for (let i = 0, n; i < value.length;) {
      if (skip) { n = Math.min(skip, value.length - i); skip -= n; i += n; }
      else if (need) { n = Math.min(need, value.length - i); await put.write(value.subarray(i, i + n)); need -= n; i += n; if (!need) skip = 4; }
      else if (head.push(value[i++]) === 8) { n = (head[0] << 24 | head[1] << 16 | head[2] << 8 | head[3]) >>> 0; if (String.fromCharCode(...head.slice(4)) === "IDAT") need = n; else skip = n + 4; head = []; }
    }
  }).then(() => put.close());
  let at = 0, got = 0; const out = inflate.readable.getReader();
  for (;;) {
    const {done, value} = await out.read(); if (done) break;
    for (let i = 0; i < value.length;) { const c = at % (width + 1), n = c ? Math.min(width + 1 - c, value.length - i) : 1; if (c) { got += n; each(value.subarray(i, i + n), got); } at += n; i += n; }
  }
  await feeding;
}
const film = document.createElement("video"); film.muted = film.playsInline = film.loop = true; film.preload = "auto";

async function start() {
  const [M, CAD] = await Promise.all([FOLDER + "motion.json", "gripper.json"].map(async f => (await fetch(f)).json()));
  const meta = M.scene || {count: 0, low: [0, 0, 0], span: [0, 0, 0], ends: [0, 0]}, {movers = [], events = [], held = []} = M, count = meta.count, FPS = M.fps, FRAMES = M.hands.left.p.length / 3, END = (FRAMES - 1) / FPS;

  // splats: rows go to the graphics card as they arrive
  const table = gl.createTexture(), height = Math.ceil(count / 1024), bytes = new Uint8Array(height * 16384); let rows = 0, loaded = 0;
  gl.bindTexture(gl.TEXTURE_2D, table); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32UI, 1024, height || 1);
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
  sorter.postMessage({start: 1, count, low: meta.low, span: meta.span, ends: meta.ends});
  const take = (value, got) => {
    bytes.set(value, got - value.length); const full = Math.floor(got / 16384); if (full === rows || (full < height && full < rows + 16)) return;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, table); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, rows, 1024, full - rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, new Uint32Array(bytes.buffer, rows * 16384, (full - rows) * 4096));
    const end = Math.min(full * 16384, count * 16), part = bytes.slice(rows * 16384, end); sorter.postMessage({rows: part.buffer}, [part.buffer]); rows = full; loaded = end / 16; stale = true;
    dirty = true; // Show new rows even when playback starts paused.
  };
  // The room and both gripper viewpoints share the same splats. Each has its own depth order.
  const scans = [null, ...HANDS].map(() => {
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    const order = buffer(0, gl.DYNAMIC_DRAW), a = splatP.a("a_index");
    gl.enableVertexAttribArray(a);
    gl.vertexAttribIPointer(a, 1, gl.UNSIGNED_INT, 0, 0);
    gl.vertexAttribDivisor(a, 1);
    return {array, order, count: 0};
  });
  let sorting = false, stale = true;
  sorter.onmessage = ({data}) => {
    data.forEach((indices, i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, scans[i].order);
      gl.bufferData(gl.ARRAY_BUFFER, indices, gl.DYNAMIC_DRAW);
      scans[i].count = indices.length;
    });
    sorting = false;
    dirty = true;
  };

  // grippers
  const white = [.93, .90, .84], tint = {left: [.22, .74, .97], right: [.96, .45, .71]};
  const parts = CAD.parts.map(part => {
    const array = gl.createVertexArray(); gl.bindVertexArray(array); buffer(Float32Array.from(part.vertices, v => v * CAD.unit)); const a = partP.a("a_at"); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 3, gl.FLOAT, false, 0, 0);
    buffer(Uint16Array.from(part.faces), gl.STATIC_DRAW, gl.ELEMENT_ARRAY_BUFFER); return {link: part.link, name: part.part, array, n: part.faces.length};
  });

  // the overlay's own target, as large as the canvas, so both share pixels
  let markT = null;
  const target = (W, H) => {
    if (markT && markT.W === W && markT.H === H) return markT; if (markT) { gl.deleteTexture(markT.t); gl.deleteRenderbuffer(markT.d); gl.deleteFramebuffer(markT.f); }
    const t = gl.createTexture(), d = gl.createRenderbuffer(), f = gl.createFramebuffer(); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, W, H); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    gl.bindRenderbuffer(gl.RENDERBUFFER, d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, W, H); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
    return markT = {t, d, f, W, H};
  };
  const amber = [.98, .75, .14];
  // own: whose lens it is; view: world to that lens; cut: draw left of this
  function urdf(own, view, f, fr, W, H, cut, opacity) {
    const {t, f: frame} = target(W, H), lines = new Float32Array(48);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.viewport(0, 0, W, H); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, cut, H); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(markP.p); gl.uniform2fv(markP.u.u_f, f);
    for (const h of HANDS) each(h, view, fr, (p, m, n) => {
      if (p.link === "camera" && h === own) return; const id = p.link === "base" ? 1 : p.link === "camera" ? 2 : h === "left" ? (p.link === "left_finger" ? 3 : 4) : p.link === "left_finger" ? 5 : 6, rgb = id === 1 ? amber : id === 2 ? [.55, .5, .46] : tint[h];
      lines.set(rgb, 3 * id); gl.uniformMatrix4fv(markP.u.u_view, false, gl16(m)); gl.uniform4f(markP.u.u_color, ...rgb, id / 255); gl.bindVertexArray(p.array); gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_SHORT, 0);
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(showP.p); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(showP.u.u_parts, 2); gl.uniform3fv(showP.u.u_line, lines); gl.uniform1f(showP.u.u_wide, 1.7 * dpr); gl.uniform1f(showP.u.u_mix, opacity); gl.bindVertexArray(lines_); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.SCISSOR_TEST);
  }
  const lines_ = gl.createVertexArray();

  // where everything is at a time
  const hands = {};
  for (const h of HANDS) { const d = M.hands[h], jaw = new Float32Array(3 * FRAMES); hands[h] = {...d, jaw, lens_T: Float64Array.from(d.base_T_lens)}; }
  const pick = (d, f) => { const i = clamp(Math.floor(f), 0, FRAMES - 2), t = clamp(f - i, 0, 1), q = k => [0, 1, 2, 3].map(j => d.q[4 * k + j] / 30000), p = [0, 1, 2].map(j => mix(d.p[3 * i + j], d.p[3 * i + 3 + j], t) / 20000); return fromQuat(blendQuat(q(i), q(i + 1), t), p); };
  const open = (h, f) => { const o = hands[h].o, i = clamp(Math.floor(f), 0, FRAMES - 2); return mix(o[i], o[i + 1], clamp(f - i, 0, 1)) / 1000; };
  for (const h of HANDS) {                                          // the jaws' path, smoothed a little for the trail
    const raw = Array.from({length: FRAMES}, (_, i) => at(pick(hands[h], i - hands[h].phase), M.jaw)), w = [.06, .12, .2, .24, .2, .12, .06];
    for (let i = 0; i < FRAMES; i++) hands[h].jaw.set([0, 1, 2].map(a => w.reduce((v, k, j) => v + k * raw[clamp(i + j - 3, 0, FRAMES - 1)][a], 0)), 3 * i);
  }
  const between = f => {                                            // the point between the hands, averaged over 1.5 s
    const o = [0, 0, 0], first = Math.max(0, Math.floor(f) - 22), last = Math.min(FRAMES - 1, Math.floor(f) + 22);
    const n = (last - first + 1) * 2;
    for (let i = first; i <= last; i++) {
      const next = Math.min(i + 1, FRAMES - 1);
      for (const h of HANDS) {
        const jaw = hands[h].jaw;
        for (let a = 0; a < 3; a++) o[a] += mix(jaw[3 * i + a], jaw[3 * next + a], f % 1);
      }
    }
    return o.map(x => x / n);
  };
  const each = (h, view, fr, draw) => {
    // Both hands must be sampled at the viewing lens's exposure.
    const sample = fr - hands[h].phase;
    const base = mul(view, pick(hands[h], sample)), o = open(h, sample);
    for (const p of parts) { let m = base; const j = CAD.joints[p.link]; if (j) { const a = p.link === "left_finger" ? o : -o, c = Math.cos(a), s = Math.sin(a); m = mul(base, [c, -s, 0, j[0], s, c, 0, j[1], 0, 0, 1, j[2]]); } draw(p, m, j); }
  };
  const line = (data, stride = 12) => { const b = buffer(data); return from => { for (const [n, o] of [["a_from", 0], ["a_to", 12]]) { const a = lineP.a(n); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 3, gl.FLOAT, false, stride, stride * from + o); gl.vertexAttribDivisor(a, 1); } }; };
  const lines = gl.createVertexArray(), still = Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0);
  for (const h of HANDS) hands[h].path = line(hands[h].jaw);
  const span = M.stands && line(Float32Array.from(M.stands.flat())), tiles = [];
  let showRoom = Boolean(M.scene), ghost = false;
  $("ghost").hidden = Boolean(M.filmBytes);
  $("ghost").onclick = () => {
    ghost = !ghost;
    $("ghost").setAttribute("aria-pressed", ghost);
    dirty = true;
  };
  $("room").hidden = !showRoom || Boolean(M.filmBytes);
  $("room").onclick = () => {
    showRoom = !showRoom;
    $("room").textContent = showRoom ? "Hide room" : "Show room";
    dirty = true;
  };
  const [x, y] = M.camera.to, z = M.floor;
  for (let i = -10; i <= 10; i++) { const k = i / 10; tiles.push(x + k, y - 1, z, x + k, y + 1, z, x - 1, y + k, z, x + 1, y + k, z); }
  const floor = line(new Float32Array(tiles), 24);

  // film
  const picture = gl.createTexture(); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, picture);
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([14, 10, 8]));
  let filmReady = false, filmAt = 0;                                // filmAt: the time of the picture now on screen
  const shown = t => {
    filmAt = t; dirty = true; gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, picture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, film);
  };
  if (film.requestVideoFrameCallback) { const next = (_, f) => { shown(f.mediaTime); film.requestVideoFrameCallback(next); }; film.requestVideoFrameCallback(next); }
  else setInterval(() => { if (filmReady && Math.abs(film.currentTime - filmAt) > .01) shown(film.currentTime); }, 33);

  // ── the clock: the film leads, the rest follows
  let time = 0, playing = false, speed = 1;
  const go = t => { time = clamp(t, 0, END); if (filmReady) film.currentTime = time; dirty = true; };
  const play = on => {
    playing = on; dirty = true;
    $("icon").setAttribute("d", on ? "M4 2h5v18H4zM13 2h5v18h-5z" : "M5 2l15 9-15 9z");
    $("play").setAttribute("aria-label", on ? "Pause" : "Play");
    if (!filmReady) return;
    film.playbackRate = speed;
    if (on) film.play().catch(e => { if (e.name === "NotAllowedError") play(false); });
    else film.pause();
  };
  $("play").onclick = () => play(!playing);
  $("speed").onclick = () => { speed = {1: .25, .25: .5, .5: 2, 2: 1}[speed]; $("speed").textContent = speed + "×"; film.playbackRate = speed; };

  // ── the camera: around the desk, or inside a gripper's lens
  const home = M.camera, orbit = {to: [...home.to], yaw: home.yaw, pitch: home.pitch, far: home.far}; let inside = null, look = {yaw: 0, pitch: .3}, zoom = 1, idle = !calm, wipe = .5, sweep = 1, over = .45;                // over: how solid the URDF is on the camera pictures
  // The desk can sit below the scan's estimated camera bounds. Allow a pan from home.
  home.low = home.low.map((v, i) => Math.min(v, home.to[i] - .2));
  home.high = home.high.map((v, i) => Math.max(v, home.to[i] + .2));
  const tip = text => { const el = $("tip"); clearTimeout(tip.off); el.textContent = text; el.style.opacity = 1; tip.off = setTimeout(() => el.style.opacity = 0, 7000); };
  let focus = home.to, stands = false;
  const roomPose = () => {
    const {yaw, pitch, far} = orbit;
    // Follow a reach across the desk while keeping the view steady for small movements.
    const mid = between(time * FPS);
    const delta = [mid[0] - home.to[0], mid[1] - home.to[1], 0];
    const reach = Math.hypot(...delta);
    const shift = !stands && reach > .15 ? 1 - .15 / reach : 0;
    const to = M.scene ? orbit.to.map((x, i) => x + shift * delta[i]) : mid;
    const w = idle ? .22 * Math.sin(performance.now() / 5200) : 0;
    const d = [Math.cos(yaw + w) * Math.cos(pitch), Math.sin(yaw + w) * Math.cos(pitch), Math.sin(pitch)];
    let f = far;
    for (let i = 0; !stands && i < 3; i++) {
      const lim = d[i] > 0 ? home.high[i] : home.low[i], r = (lim - to[i]) / d[i];
      if (d[i] && r < f) f = Math.max(.15, r);
    }
    focus = to;
    return lookAt(to.map((x, i) => x + d[i] * f), to);
  };
  const turn = ({yaw, pitch}) => {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    return Float64Array.of(cy, sy * sp, sy * cp, 0, 0, cp, -sp, 0, -sy, cy * sp, cy * cp, 0);
  };
  const eyes = HANDS.map(h => ({h, el: $("sphere-" + h), yaw: 0, pitch: .22}));
  const lensPose = (h, angle, frame) => mul(mul(pick(hands[h], frame - hands[h].phase), hands[h].lens_T), turn(angle));
  let pose = roomPose(), from = null, moved = 1, fov = home.fov, fromFov = fov;
  const midpoint = M.stands?.[0].map((x, i) => (x + M.stands[1][i]) / 2);
  $("v-stands").hidden = !midpoint;
  function enter(h, angle) {
    from = pose; fromFov = fov; moved = calm ? 1 : 0; zoom = 1;
    idle = false;
    stands = h === "stands";
    inside = HANDS.includes(h) ? h : null;
    if (stands) {
      const [a,b] = M.stands;
      orbit.to = [midpoint[0], midpoint[1], midpoint[2] - .12];
      orbit.yaw = Math.atan2(a[0] - b[0], b[1] - a[1]);
      orbit.pitch = .08;
      orbit.far = 1.05;
    } else if (!inside) {
      Object.assign(orbit, {to: [...home.to], yaw: home.yaw, pitch: home.pitch, far: home.far});
    }
    look.yaw = angle?.yaw ?? 0;
    look.pitch = angle?.pitch ?? .3;
    const compare = inside && M.filmBytes;
    $("stage").classList.toggle("inside", !!inside);
    $("room").hidden = $("ghost").hidden = !!(inside || stands || M.filmBytes);
    for (const id of ["room","stands",...HANDS]) $("v-" + id).setAttribute("aria-pressed", id === (h || "room"));
    tip(compare && !angle ? "Drag the divider to compare." : "Drag to look around.");
    if (compare && !calm) { setWipe(.97); sweep = 0; }
    dirty = true;
  }
  $("v-room").onclick = () => enter(null);
  $("v-stands").onclick = () => enter("stands");
  for (const {h} of eyes) $("v-" + h).onclick = () => enter(h);

  // The corner views stay attached to the correct lens as the grippers move.
  function rotate(angle, dx, dy) {
    angle.yaw = (angle.yaw - dx) % (2 * Math.PI);
    angle.pitch = clamp(angle.pitch + dy, -Math.PI / 2, Math.PI / 2);
    dirty = true;
  }
  for (const eye of eyes) {
    const el = eye.el;
    let start = null, dragged = false;
    el.onpointerdown = e => {
      el.setPointerCapture(e.pointerId);
      start = {x: e.clientX, y: e.clientY, yaw: eye.yaw, pitch: eye.pitch};
      dragged = false;
    };
    el.onpointermove = e => {
      if (!start) return;
      const x = e.clientX - start.x, y = e.clientY - start.y;
      if (!dragged && Math.hypot(x, y) < 4) return;
      dragged = true;
      const scale = 2.3 / el.offsetWidth;
      eye.yaw = start.yaw; eye.pitch = start.pitch;
      rotate(eye, x * scale, y * scale);
    };
    el.onpointerup = el.onpointercancel = () => { start = null; };
    el.onclick = e => { if (!dragged || !e.detail) enter(eye.h, eye); };
    el.onkeydown = e => {
      const arrow = {ArrowLeft:[.2,0],ArrowRight:[-.2,0],ArrowUp:[0,.2],ArrowDown:[0,-.2]}[e.key];
      if (!arrow) return;
      e.preventDefault(); e.stopPropagation();
      rotate(eye, ...arrow);
    };
  }
  const fingers = new Map(); let pinch = 0;
  canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); idle = false; pinch = 0; };
  canvas.onpointerup = canvas.onpointercancel = e => { fingers.delete(e.pointerId); pinch = 0; };
  canvas.onpointermove = e => {
    const was = fingers.get(e.pointerId); if (!was) return; const dx = e.clientX - was[0], dy = e.clientY - was[1]; fingers.set(e.pointerId, [e.clientX, e.clientY]); dirty = true;
    if (fingers.size === 2) { const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) scale(pinch / d); pinch = d; return; }
    if (inside) rotate(look, dx * .003, dy * .003);
    else if (e.shiftKey || e.buttons === 2) { const k = orbit.far / canvas.clientHeight; for (let i = 0; i < 3; i++) orbit.to[i] = clamp(orbit.to[i] - (pose[4 * i] * dx + pose[4 * i + 1] * dy) * k, home.low[i] + .1, home.high[i] - .1); }
    else { orbit.yaw -= dx * .005; orbit.pitch = clamp(orbit.pitch + dy * .005, -.35, 1.45); }
  };
  canvas.oncontextmenu = e => e.preventDefault();
  const scale = k => { if (inside) zoom = clamp(zoom * k, .35, 1.25); else orbit.far = clamp(orbit.far * k, .15, 3); idle = false; dirty = true; };
  canvas.addEventListener("wheel", e => { e.preventDefault(); scale(Math.exp(clamp(e.deltaY, -80, 80) * .0022)); }, {passive: false});
  const slide = (el, f) => { el.onpointerdown = e => { el.setPointerCapture(e.pointerId); f(e); el.onpointermove = f; }; el.onpointerup = el.onpointercancel = () => { el.onpointermove = null; }; };
  const setWipe = x => { wipe = clamp(x, 0, 1); $("wipe").style.left = 100 * wipe + "%"; $("wipe").setAttribute("aria-valuenow", Math.round(100 * wipe)); dirty = true; };
  slide($("wipe"), e => { sweep = 1; const r = $("stage").getBoundingClientRect(); setWipe((e.clientX - r.left) / r.width); });
  $("wipe").onkeydown = e => { const d = {ArrowLeft: -.03, ArrowRight: .03}[e.key]; if (d) { setWipe(wipe + d); e.stopPropagation(); } };

  $("over").oninput = e => { over = e.target.value / 100; dirty = true; };

  // ── timeline: each lane is as wide as that gripper is open
  const track = $("track"), svg = track.querySelector("svg"), action = $("action");
  const clock = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  track.setAttribute("aria-valuemax", END);
  for (const e of events) action.add(new Option(`${clock(e.t)} · ${e.name}`, e.t));
  action.onchange = () => go(Number(action.value));
  $("marks").innerHTML = events.map((e, i) => {
    const duration = (events[i + 1]?.t ?? END) - e.t;
    return `<button data-i="${i}" style="left:${100 * e.t / END}%;width:${100 * duration / END}%" title="${e.name}" aria-label="${e.name}"><span>${e.name}</span></button>`;
  }).join("");
  const tags = [...$("marks").children];
  let current = -1;
  function updateTime(t) {
    const label = clock(t);
    $("head").style.left = 100 * t / END + "%";
    if (track.ariaValueText !== label) {
      track.ariaValueText = label;
      track.setAttribute("aria-valuenow", Math.floor(t));
      $("time").textContent = label + " / " + clock(Math.round(END));
    }
    const next = events.findLastIndex(e => e.t <= t);
    if (current === next) return;
    tags[current]?.removeAttribute("aria-current");
    tags[next]?.setAttribute("aria-current", "step");
    action.selectedIndex = current = next;
  }
  $("marks").onpointerdown = e => { const b = e.target.closest("button"); if (b) { e.stopPropagation(); go(events[b.dataset.i].t); } };
  $("marks").onclick = e => { const b = e.target.closest("button"); if (b && e.detail === 0) go(events[b.dataset.i].t); };
  function lanes() {
    const w = track.clientWidth, top = 24, lane = 32, n = Math.min(FRAMES, 2 * w), x = t => t / END * w; let out = "";
    HANDS.forEach((h, j) => {
      const y = top + lane * (j + .5), half = i => 1 + (lane / 2 - 3) * clamp((hands[h].o[i] / 1000 + .30) / 1.12, 0, 1); let up = "", down = "";
      for (let k = 0; k < n; k++) { const i = Math.round(k / (n - 1) * (FRAMES - 1)), X = (k / (n - 1) * w).toFixed(1); up += `${k ? "L" : "M"}${X} ${(y - half(i)).toFixed(1)}`; down = `L${X} ${(y + half(i)).toFixed(1)}` + down; }
      out += `<path d="${up}${down}Z" fill="var(--${h})" opacity="${held.length ? .34 : .8}"/>`;
      held.filter(s => s.hand === h).forEach((s, k) => { out += `<clipPath id="c-${h}-${k}"><rect x="${x(s.from)}" y="${top}" width="${x(s.to - s.from)}" height="${2 * lane}"/></clipPath><path d="${up}${down}Z" fill="var(--${h})" clip-path="url(#c-${h}-${k})"/>`; });
    });
    const step = w < 520 ? 30 : 10; for (let s = 0; s <= END; s += step) out += `<text x="${x(s)}" y="102" text-anchor="${s ? "middle" : "start"}">${clock(s)}</text>`;
    // Keep every segment clickable, even when the labels would overlap.
    tags.forEach(b => b.firstChild.hidden = false);
    const widths = tags.map(b => b.firstChild.offsetWidth);
    let end = 0;
    tags.forEach((b, i) => {
      const start = x(events[i].t);
      b.firstChild.hidden = start < end || start + widths[i] > w;
      if (!b.firstChild.hidden) end = start + widths[i] + 12;
    });
    svg.innerHTML = out; svg.setAttribute("viewBox", `0 0 ${w} 104`);
  }
  const ro = new ResizeObserver(() => { lanes(); dirty = true; }); ro.observe(track);
  slide(track, e => { const r = track.getBoundingClientRect(); go((e.clientX - r.left) / r.width * END); });
  addEventListener("keydown", e => {
    if (e.target === action) return;
    if (e.target.closest("button") && (e.key === " " || e.key === "Enter")) return;
    const k = {" ": () => play(!playing), ArrowLeft: () => go(time - 1), ArrowRight: () => go(time + 1), 1: () => enter(null), 2: () => inside !== "left" && enter("left"), 3: () => inside !== "right" && enter("right")}[e.key];
    if (k) { e.preventDefault(); k(); }
  });

  // ── a frame
  let dirty = true, grow = calm ? 99 : 0, last = performance.now(), best = clamp(devicePixelRatio, 1.25, 1.75), dpr = best, slow = 0, quick = 0, sortedFor = null;
  const names = M.stands ? [["t-1", M.stands[0]], ["t-0", M.stands[1]], ["t-d", midpoint]] : []; $("t-d").textContent = M.apart || "";
  function frame(now) {
    requestAnimationFrame(frame); const dt = Math.min(.1, (now - last) / 1000); last = now;
    if (playing) { if (filmReady && !film.paused) { const t = film.currentTime; time += dt * speed; time = Math.abs(t - time) > .2 ? t : time + (t - time) * .08; } else { time += dt * speed; if (time > END) go(0); } time = clamp(time, 0, END); }
    if (loaded && grow < 12) grow += dt * mix(.55, 2.2, clamp(grow / 2, 0, 1));
    if (moved < 1) moved = Math.min(1, moved + dt / 1.1);
    if (inside && M.filmBytes && moved === 1 && sweep < 1) { sweep = Math.min(1, sweep + dt / 1.4); const u = sweep * sweep * (3 - 2 * sweep); setWipe(mix(.97, .5, u)); }
    if (!(playing || dirty || idle || moved < 1 || grow < 12)) return; dirty = false;
    if (!playing) { dpr = best; slow = quick = 0; }
    else if (rows === height) {
      const ms = dt * 1000;
      slow = ms > 30 ? slow + 1 : Math.max(0, slow - .5);
      quick = ms < 20 ? quick + 1 : Math.max(0, quick - 3);
      if (slow > 25 && dpr > .7) { dpr = Math.max(.7, dpr * .85); slow = quick = 0; }
      else if (quick > 300 && dpr < best) { dpr = Math.min(best, dpr * 1.1); quick = 0; }
    }
    const W = Math.max(1, Math.round(canvas.clientWidth * dpr)), H = Math.max(1, Math.round(canvas.clientHeight * dpr)); if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }

    const fr = inside && filmReady ? filmAt * FPS + hands[inside].phase : time * FPS;
    const e = moved * moved * (3 - 2 * moved), to = inside ? lensPose(inside, look, fr) : roomPose();
    const tall = H > W ? Math.min(1.5, Math.sqrt(H / W)) : 1;
    const want = inside ? M.lensFov * zoom * Math.min(1.2, tall) : stands ? Math.max(.84, 2 * Math.atan(.81 * H / W)) : home.fov * tall;
    pose = moved < 1 ? blend(from, to, e) : to; fov = mix(fromFov, want, moved < 1 ? e : 1);
    const view = inv(pose), fy = 1 / Math.tan(fov / 2), f = [fy * H / W, fy];
    function projection(view, f) {
      return {views: [view, ...movers.map(m => mul(view, pick(m, fr)))], f, tx: 1.12 / f[0], ty: 1.12 / f[1]};
    }
    const cameras = [projection(view, f)];
    if (!inside) for (const eye of eyes) {
      const lens = lensPose(eye.h, eye, fr);
      cameras.push(projection(inv(lens), [.84, .84]));
    }
    const key = cameras.flatMap(c => c.views.flatMap(v => [...v]).concat(c.f));
    if (!sorting && rows && (stale || key.length !== sortedFor?.length || key.some((x, i) => Math.abs(x - sortedFor[i]) > .002))) {
      sorting = true; stale = false; sortedFor = key;
      sorter.postMessage(cameras);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.disable(gl.SCISSOR_TEST); gl.clearColor(.055, .04, .03, 1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    // The December 15 comparison only has front-lens footage. Beyond it show the scan.
    const compare = inside && M.filmBytes && Math.cos(look.yaw) * Math.cos(look.pitch) > .36;
    $("stage").classList.toggle("compare", !!compare);
    const full = compare && moved === 1 && filmReady, cut = Math.round(W * wipe);
    if (full) { gl.enable(gl.SCISSOR_TEST); gl.scissor(cut, 0, W - cut, H); }
    function drawScan(index = 0, width = W, height = H) {
      const {views, f} = cameras[index], {count, array} = scans[index];
      if (!count || (!index && !showRoom && !inside && !stands)) return;
      gl.useProgram(splatP.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, table); gl.uniform1i(splatP.u.u_data, 0);
      const all = new Float32Array(48); views.forEach((v, i) => all.set(gl16(v), 16 * i)); gl.uniformMatrix4fv(splatP.u.u_view, false, all);
      gl.uniform2ui(splatP.u.u_ends, ...meta.ends); gl.uniform3fv(splatP.u.u_low, meta.low); gl.uniform3fv(splatP.u.u_span, meta.span); gl.uniform2fv(splatP.u.u_logs, meta.logs); gl.uniform2f(splatP.u.u_size, width, height);
      gl.uniform2fv(splatP.u.u_f, f);
      gl.uniform4f(splatP.u.u_grow, ...focus, index ? 99 : grow);
      // Only the dedicated stand view cuts away the foreground in front of both markers.
      let near = .06;
      if (stands && !index) near = Math.max(near, Math.min(...M.stands.map(p => at(view, p)[2])) - .14);
      gl.uniform1f(splatP.u.u_near, near);
      gl.bindVertexArray(array); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    }
    // In the side-by-side replays the static scan is a backdrop for the tracked grippers.
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (!M.filmBytes) {
      gl.disable(gl.DEPTH_TEST);
      drawScan();
      if (ghost && !inside && !stands && fr >= FPS) {
        urdf(null, view, f, fr - FPS, W, H, W, .25);
        gl.depthMask(true);
      }
    }
    function drawHands(index, own) {
      const {views: [view], f} = cameras[index];
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
      gl.useProgram(partP.p); gl.uniform2fv(partP.u.u_f, f); gl.uniform3f(partP.u.u_up, view[2], view[6], view[10]);
      for (const h of HANDS) each(h, view, fr, (p, m, j) => {
        if (p.link === "camera" && own === h) return;
        gl.uniformMatrix4fv(partP.u.u_view, false, gl16(m)); gl.uniform3fv(partP.u.u_color, p.link === "camera" ? (p.name === "x3_lens" ? [.05, .05, .06] : [.16, .15, .15]) : j ? white.map((x, i) => mix(x, tint[h][i], .78)) : white);
        gl.bindVertexArray(p.array); gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_SHORT, 0);
      });
      gl.depthMask(false); gl.enable(gl.BLEND);
    }
    drawHands(0, moved > .5 ? inside : null);
    const trails = strength => {
      gl.useProgram(lineP.p); gl.bindVertexArray(lines); gl.uniformMatrix4fv(lineP.u.u_view, false, gl16(view)); gl.uniform2fv(lineP.u.u_f, f); gl.uniform2f(lineP.u.u_size, W, H); gl.uniform1f(lineP.u.u_dash, 0);
      if (!inside) for (const h of HANDS) { const b = clamp(Math.floor(fr), 1, FRAMES - 1), a = Math.max(0, b - Math.round(3.5 * FPS)); hands[h].path(a); gl.uniform1f(lineP.u.u_wide, 7 * dpr); gl.uniform1f(lineP.u.u_count, b - a); gl.uniform4f(lineP.u.u_color, ...tint[h], strength); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b - a); }
      if (!showRoom && !inside && !stands) { floor(0); gl.uniform1f(lineP.u.u_wide, 4 * dpr); gl.uniform1f(lineP.u.u_count, 1e9); gl.uniform1f(lineP.u.u_dash, 1e6); gl.uniform4f(lineP.u.u_color, .73, .66, .58, .4 * strength); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, tiles.length / 6); }
      if (!inside && (showRoom || stands) && grow > 3 && span) { span(0); gl.uniform1f(lineP.u.u_wide, 3 * dpr); gl.uniform1f(lineP.u.u_count, 1); gl.uniform1f(lineP.u.u_dash, .04); gl.uniform4f(lineP.u.u_color, .97, .93, .88, strength); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1); }
    };
    trails(.95);
    if (M.filmBytes) drawScan();
    gl.disable(gl.DEPTH_TEST); trails(.28);
    if (full) {
      gl.disable(gl.BLEND); gl.scissor(0, 0, cut, H); gl.useProgram(filmP.p); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, picture); gl.uniform1i(filmP.u.u_film, 1);
      const t = turn(look), k = hands[inside].lens; gl.uniformMatrix3fv(filmP.u.u_look, false, [t[0], t[4], t[8], t[1], t[5], t[9], t[2], t[6], t[10]]); gl.uniform2f(filmP.u.u_size, W, H); gl.uniform2fv(filmP.u.u_f, f);
      gl.uniform4f(filmP.u.u_lens, k[0], k[1], k[2], k[3]); gl.uniform4f(filmP.u.u_bend, k[4], k[5], k[6], k[9]); gl.uniform2f(filmP.u.u_tang, k[7], k[8]); gl.uniform1f(filmP.u.u_half, inside === "left" ? 0 : 1); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.disable(gl.SCISSOR_TEST);
      if (over > 0 && cut > 0) urdf(inside, view, f, fr, W, H, cut, over);
    }
    for (const [id, p] of names) {
      const c = at(view,p), el = $(id);
      const x = (c[0] / c[2] * f[0] + 1) * canvas.clientWidth / 2;
      const scale = f[1] * canvas.clientHeight / (2 * c[2]);
      const y = canvas.clientHeight / 2 + (c[1] + (id === "t-d" ? 0 : .17)) * scale;
      const on = !inside && (showRoom || stands) && grow > 3 && c[2] > .25 && x > 0 && y > 0 && x < canvas.clientWidth && y < canvas.clientHeight;
      el.style.visibility = on ? "visible" : "hidden";
      if (on) el.style.transform = `translate(${x}px,${y}px) translate(-50%,${id === "t-d" ? "-50%" : "0%"})`;
    }
    if (!inside) {
      // Draw the lens views directly into two circular regions of this canvas.
      gl.enable(gl.STENCIL_TEST);
      for (const [i, {h, el}] of eyes.entries()) {
        const size = Math.round(el.offsetWidth * dpr), x = Math.round(el.offsetLeft * dpr), y = H - Math.round(el.offsetTop * dpr) - size;
        gl.viewport(x, y, size, size);
        gl.depthMask(true); gl.clear(gl.STENCIL_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.stencilFunc(gl.ALWAYS, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
        gl.useProgram(circleP.p); gl.uniform3f(circleP.u.u_disk, x + size/2, y + size/2, size/2);
        gl.bindVertexArray(lines_); gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.stencilFunc(gl.EQUAL, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
        gl.enable(gl.BLEND);
        drawScan(i+1, size, size);
        drawHands(i+1, h);
      }
      gl.disable(gl.STENCIL_TEST);
    }
    updateTime(time);
  }
  requestAnimationFrame(frame);
  window.replay = {go, over: v => { over = v; $("over").value = 100 * v; dirty = true; }, play, enter, setWipe, orbit, look, state: () => ({time, speed, filmAt, filmReady, rows, height, drawn: scans[0].count, dpr, grow, playing, inside}), still: () => { idle = false; grow = 99; moved = sweep = 1; dirty = true; }};

  if (M.scene) await readPng(FOLDER + "scene.png", M.sceneBytes, 16384, take); $("load").classList.add("gone"); tip($("tip").textContent); if (!calm) play(true);
  if (!M.filmBytes) return;
  const clip = await read(FOLDER + "fingers.mp4", M.filmBytes); film.src = URL.createObjectURL(new Blob(clip, {type: "video/mp4"}));
  film.onloadeddata = () => { if (filmReady) return; filmReady = true; film.currentTime = time; if (playing) play(true); };
  film.onseeked = () => { if (!film.requestVideoFrameCallback) shown(film.currentTime); };
}
start().catch(e => unavailable("Could not load the replay: " + e.message));
}
}
