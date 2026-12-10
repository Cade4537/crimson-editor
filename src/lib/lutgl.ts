// LUTs in the preview: a small WebGL2 pass that runs a clip's picture through a 3D table on the
// graphics card. The table already has the intensity mixed in (same as the export).
import type { CubeLut } from './bridge';
import { bridge } from './bridge';

export interface BakedLut { size: number; min: number[]; max: number[]; data: Float32Array; key: string }

const loaded = new Map<string, CubeLut | Error>();
const loading = new Set<string>();
const baked = new Map<string, BakedLut>();
let notify = () => {};
/** The preview asks to be told when a LUT finishes loading, so it can redraw. */
export function setLutNotify(fn: () => void) {
  notify = fn;
}

export async function loadLut(path: string): Promise<CubeLut> {
  const have = loaded.get(path);
  if (have instanceof Error) throw have;
  if (have) return have;
  try {
    const l = await bridge().loadLut(path);
    loaded.set(path, l);
    return l;
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    loaded.set(path, err);
    throw err;
  }
}

/** The table with the intensity mixed in, or null while it is still loading (or failed). */
export function lutFor(spec: { path: string; intensity: number }): BakedLut | null {
  const key = `${spec.path}|${spec.intensity.toFixed(3)}`;
  const hit = baked.get(key);
  if (hit) return hit;
  const l = loaded.get(spec.path);
  if (!l) {
    if (!loading.has(spec.path)) {
      loading.add(spec.path);
      loadLut(spec.path).catch(() => {}).finally(() => {
        loading.delete(spec.path);
        notify();
      });
    }
    return null;
  }
  if (l instanceof Error) return null;
  const k = Math.max(0, Math.min(1, spec.intensity));
  const n = l.size;
  const data = new Float32Array(l.data.length);
  let i = 0;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const id = [r, g, b];
    for (let c = 0; c < 3; c++, i++) {
      const ident = l.min[c] + (id[c] / (n - 1)) * (l.max[c] - l.min[c]);
      data[i] = ident + (l.data[i] - ident) * k;
    }
  }
  const out = { size: n, min: l.min, max: l.max, data, key };
  if (baked.size > 24) baked.clear();
  baked.set(key, out);
  return out;
}

let gl: WebGL2RenderingContext | null = null;
let canvas: HTMLCanvasElement | null = null;
let prog: WebGLProgram | null = null;
let srcTex: WebGLTexture | null = null;
const lutTex = new Map<string, WebGLTexture>();
let uDomMin: WebGLUniformLocation | null = null;
let uDomMax: WebGLUniformLocation | null = null;
let broken = false;

function setup() {
  if (gl || broken) return gl;
  canvas = document.createElement('canvas');
  const g = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
  if (!g) {
    broken = true;
    return null;
  }
  const sh = (type: number, src: string) => {
    const s = g.createShader(type)!;
    g.shaderSource(s, src);
    g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) || 'shader');
    return s;
  };
  const p = g.createProgram()!;
  g.attachShader(p, sh(g.VERTEX_SHADER, `#version 300 es
in vec2 pos; out vec2 uv;
void main() { uv = pos * 0.5 + 0.5; gl_Position = vec4(pos, 0.0, 1.0); }`));
  g.attachShader(p, sh(g.FRAGMENT_SHADER, `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 uv; out vec4 color;
uniform sampler2D img; uniform sampler3D lut; uniform float n; uniform vec3 dmin; uniform vec3 dmax;
void main() {
  vec4 c = texture(img, vec2(uv.x, 1.0 - uv.y));
  vec3 rgb = c.a > 0.0 ? c.rgb / c.a : c.rgb;
  vec3 x = clamp((rgb - dmin) / (dmax - dmin), 0.0, 1.0);
  vec3 o = clamp(texture(lut, x * ((n - 1.0) / n) + 0.5 / n).rgb, 0.0, 1.0);
  color = vec4(o * c.a, c.a);
}`));
  g.linkProgram(p);
  if (!g.getProgramParameter(p, g.LINK_STATUS)) {
    broken = true;
    return null;
  }
  g.useProgram(p);
  const buf = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, buf);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), g.STATIC_DRAW);
  const loc = g.getAttribLocation(p, 'pos');
  g.enableVertexAttribArray(loc);
  g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
  g.uniform1i(g.getUniformLocation(p, 'img'), 0);
  g.uniform1i(g.getUniformLocation(p, 'lut'), 1);
  uDomMin = g.getUniformLocation(p, 'dmin');
  uDomMax = g.getUniformLocation(p, 'dmax');
  srcTex = g.createTexture();
  g.activeTexture(g.TEXTURE0);
  g.bindTexture(g.TEXTURE_2D, srcTex);
  for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
  prog = p;
  gl = g;
  return g;
}

let cpuCanvas: HTMLCanvasElement | null = null;

/**
 * Without WebGL (remote desktop, blocked drivers): the same table lookup on the processor, at a
 * smaller size so playback keeps up. Trilinear, like the graphics card and the export.
 */
function applyLutCpu(src: CanvasImageSource, sw: number, sh: number, lut: BakedLut): HTMLCanvasElement | null {
  const k = Math.min(1, 960 / Math.max(sw, sh));
  const w = Math.max(2, Math.round(sw * k));
  const h = Math.max(2, Math.round(sh * k));
  cpuCanvas = cpuCanvas ?? document.createElement('canvas');
  if (cpuCanvas.width !== w || cpuCanvas.height !== h) {
    cpuCanvas.width = w;
    cpuCanvas.height = h;
  }
  const g = cpuCanvas.getContext('2d', { willReadFrequently: true })!;
  g.clearRect(0, 0, w, h);
  g.drawImage(src, 0, 0, sw, sh, 0, 0, w, h);
  let img: ImageData;
  try {
    img = g.getImageData(0, 0, w, h);
  } catch {
    return null;
  }
  const d = img.data;
  const n = lut.size;
  const t = lut.data;
  const n1 = n - 1;
  const scale = [0, 1, 2].map((c) => n1 / (255 * (lut.max[c] - lut.min[c])));
  const off = [0, 1, 2].map((c) => (-lut.min[c] * n1) / (lut.max[c] - lut.min[c]));
  const idx = (r: number, gg: number, b: number) => ((b * n + gg) * n + r) * 3;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3];
    if (!a) continue;
    const fr = Math.min(n1, Math.max(0, d[i] * scale[0] + off[0]));
    const fg = Math.min(n1, Math.max(0, d[i + 1] * scale[1] + off[1]));
    const fb = Math.min(n1, Math.max(0, d[i + 2] * scale[2] + off[2]));
    const r0 = Math.min(n1 - 1, fr | 0), g0 = Math.min(n1 - 1, fg | 0), b0 = Math.min(n1 - 1, fb | 0);
    const dr = fr - r0, dg = fg - g0, db = fb - b0;
    for (let c = 0; c < 3; c++) {
      const c00 = t[idx(r0, g0, b0) + c] * (1 - dr) + t[idx(r0 + 1, g0, b0) + c] * dr;
      const c10 = t[idx(r0, g0 + 1, b0) + c] * (1 - dr) + t[idx(r0 + 1, g0 + 1, b0) + c] * dr;
      const c01 = t[idx(r0, g0, b0 + 1) + c] * (1 - dr) + t[idx(r0 + 1, g0, b0 + 1) + c] * dr;
      const c11 = t[idx(r0, g0 + 1, b0 + 1) + c] * (1 - dr) + t[idx(r0 + 1, g0 + 1, b0 + 1) + c] * dr;
      const v = (c00 * (1 - dg) + c10 * dg) * (1 - db) + (c01 * (1 - dg) + c11 * dg) * db;
      d[i + c] = Math.max(0, Math.min(255, Math.round(v * 255)));
    }
  }
  g.putImageData(img, 0, 0);
  return cpuCanvas;
}

/** The picture run through the LUT, as a canvas (at most 1920 px on its long side), or null. */
export function applyLut(src: CanvasImageSource, sw: number, sh: number, lut: BakedLut): HTMLCanvasElement | null {
  const g = setup();
  if (!g || !canvas || !prog) return applyLutCpu(src, sw, sh, lut);
  const k = Math.min(1, 1920 / Math.max(sw, sh));
  const w = Math.max(2, Math.round(sw * k));
  const h = Math.max(2, Math.round(sh * k));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  g.viewport(0, 0, w, h);
  let t = lutTex.get(lut.key);
  if (!t) {
    if (lutTex.size > 8) {
      for (const old of lutTex.values()) g.deleteTexture(old);
      lutTex.clear();
    }
    t = g.createTexture()!;
    g.activeTexture(g.TEXTURE1);
    g.bindTexture(g.TEXTURE_3D, t);
    for (const [p, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_R, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_3D, p, v);
    g.texImage3D(g.TEXTURE_3D, 0, g.RGB16F, lut.size, lut.size, lut.size, 0, g.RGB, g.FLOAT, lut.data);
    lutTex.set(lut.key, t);
  }
  g.activeTexture(g.TEXTURE1);
  g.bindTexture(g.TEXTURE_3D, t);
  g.uniform1f(g.getUniformLocation(prog, 'n'), lut.size);
  g.uniform3fv(uDomMin, lut.min);
  g.uniform3fv(uDomMax, lut.max);
  g.activeTexture(g.TEXTURE0);
  g.bindTexture(g.TEXTURE_2D, srcTex);
  try {
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, src as TexImageSource);
  } catch {
    return null;
  }
  g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
  return canvas;
}
