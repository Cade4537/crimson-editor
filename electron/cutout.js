// Background removal (local AI, U^2-Net models from rembg) and green/blue screen keying.
// Both make a new transparent video (VP9 with alpha in WebM) that the preview plays and the
// exporter reads, so what you see is what you export. The original file is never changed.
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');
const { spawn } = require('child_process');
const { ffmpeg, ffmpegPath } = require('./ffmpeg');

const MODELS = {
  fast: { file: 'u2netp.onnx', label: 'Fast (anything)', sizeMB: 4.6, url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx' },
  people: { file: 'u2net_human_seg.onnx', label: 'People', sizeMB: 168, url: 'https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net_human_seg.onnx' },
};
const SIDE = 320; // model input size
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

const modelPath = (userData, id) => path.join(userData, 'models', MODELS[id].file);
const modelReady = (userData, id) => {
  try {
    return fs.statSync(modelPath(userData, id)).size > MODELS[id].sizeMB * 0.9 * 1024 * 1024;
  } catch {
    return false;
  }
};

async function ensureModel(userData, id, onProgress) {
  const file = modelPath(userData, id);
  if (modelReady(userData, id)) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const res = await fetch(MODELS[id].url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Model download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get('content-length')) || MODELS[id].sizeMB * 1024 * 1024;
  let got = 0;
  const body = Readable.fromWeb(res.body);
  body.on('data', (c) => {
    got += c.length;
    onProgress(Math.min(0.99, got / total));
  });
  await pipeline(body, fs.createWriteStream(`${file}.part`));
  fs.renameSync(`${file}.part`, file);
  if (!modelReady(userData, id)) throw new Error('The downloaded model is incomplete. Try again.');
  return file;
}

let ortSessions = new Map();
async function session(file) {
  if (ortSessions.has(file)) return ortSessions.get(file);
  // models inside the app archive can't be opened by path, so they are read into memory
  const source = file.includes('.asar') ? new Uint8Array(fs.readFileSync(file)) : file;
  const ort = require('onnxruntime-node');
  const threads = Math.max(1, Math.min(8, require('os').cpus().length - 1));
  let s;
  // the graphics card through DirectML on Windows when it works, otherwise the processor
  for (const providers of process.platform === 'win32' ? [['dml'], ['cpu']] : [['cpu']]) {
    try {
      s = await ort.InferenceSession.create(source, { executionProviders: providers, intraOpNumThreads: threads, graphOptimizationLevel: 'all' });
      s.crimsonProvider = providers[0];
      break;
    } catch (e) {
      if (providers[0] === 'cpu') throw e;
    }
  }
  ortSessions.set(file, s);
  return s;
}

/** VP9 with alpha: the WebM format Chromium plays with transparency. */
const ALPHA_ENC = ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-crf', '28', '-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1'];

const running = new Map();

/**
 * Remove the background from part of a video with an AI model. Returns the new file's path.
 * job: { path, start, duration, width, height, fps, model, out, userData }
 */
async function removeBackground(job, onProgress) {
  const file = await ensureModel(job.userData, job.model, (f) => onProgress({ stage: 'download', fraction: f }));
  const s = await session(file);
  const fps = Math.min(30, Math.round(job.fps) || 30);
  const frames = Math.max(1, Math.round(job.duration * fps));
  const tmp = `${job.out}.tmp.webm`;
  const state = { killed: false, procs: [] };
  running.set(job.path, state);
  // decoder: small square frames for the model
  const dec = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-ss', String(job.start), '-t', String(job.duration), '-i', job.path, '-an',
    '-vf', `fps=${fps},scale=${SIDE}:${SIDE}:flags=bilinear,format=rgb24`, '-f', 'rawvideo', 'pipe:1'], { windowsHide: true });
  // encoder: original frames plus the masks (from stdin) -> transparent video
  const enc = spawn(ffmpegPath(), ['-hide_banner', '-y', '-ss', String(job.start), '-t', String(job.duration), '-i', job.path,
    '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${SIDE}x${SIDE}`, '-r', String(fps), '-i', 'pipe:0',
    '-filter_complex', `[1:v]scale=${job.width}:${job.height}:flags=bicubic,format=gray[m];[0:v]fps=${fps},scale=${job.width}:${job.height},format=yuva420p[v];[v][m]alphamerge[o]`,
    '-map', '[o]', '-map', '0:a?', ...ALPHA_ENC, '-c:a', 'libopus', '-b:a', '160k', '-shortest', tmp], { windowsHide: true });
  state.procs.push(dec, enc);
  let encErr = '';
  enc.stderr.on('data', (d) => (encErr = (encErr + d).slice(-4000)));
  dec.stderr.on('data', () => {});
  const encDone = new Promise((res, rej) => enc.on('close', (c) => (c === 0 ? res() : rej(new Error(state.killed ? 'Cancelled' : `Encoding failed: ${encErr.split('\n').filter(Boolean).slice(-2).join(' | ')}`)))));
  const frameBytes = SIDE * SIDE * 3;
  const input = new Float32Array(3 * SIDE * SIDE);
  let carry = Buffer.alloc(0);
  let prev = null;
  let done = 0;
  try {
    for await (const chunk of dec.stdout) {
      carry = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      while (carry.length >= frameBytes) {
        const rgb = carry.subarray(0, frameBytes);
        carry = carry.subarray(frameBytes);
        for (let i = 0; i < SIDE * SIDE; i++) {
          for (let c = 0; c < 3; c++) input[c * SIDE * SIDE + i] = (rgb[i * 3 + c] / 255 - MEAN[c]) / STD[c];
        }
        const ort = require('onnxruntime-node');
        const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIDE, SIDE]) });
        const pred = out[s.outputNames[0]].data;
        let lo = Infinity;
        let hi = -Infinity;
        for (const v of pred) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        const mask = Buffer.alloc(SIDE * SIDE);
        for (let i = 0; i < mask.length; i++) {
          let v = (pred[i] - lo) / Math.max(1e-6, hi - lo);
          if (prev) v = 0.6 * v + 0.4 * prev[i]; // steadier edges from frame to frame
          mask[i] = Math.round(Math.min(1, Math.max(0, v)) * 255);
        }
        prev = Float32Array.from(mask, (m) => m / 255);
        if (!enc.stdin.write(mask)) await new Promise((r) => enc.stdin.once('drain', r));
        done++;
        if (done % 3 === 0) onProgress({ stage: 'cutout', fraction: Math.min(0.99, done / frames), provider: s.crimsonProvider });
        if (state.killed) throw new Error('Cancelled');
      }
    }
    enc.stdin.end();
    await encDone;
    fs.renameSync(tmp, job.out);
    onProgress({ stage: 'cutout', fraction: 1, provider: s.crimsonProvider });
    return job.out;
  } catch (e) {
    for (const p of state.procs) p.kill('SIGKILL');
    fs.rmSync(tmp, { force: true });
    throw e;
  } finally {
    running.delete(job.path);
  }
}

/** Green or blue screen: key out a color. job: { path, start, duration, fps, color, similarity, blend, out } */
async function keyColor(job, onProgress) {
  const hex = job.color.replace('#', '0x');
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(job.color.slice(i, i + 2), 16));
  // take the leftover green or blue glow off edges and hair
  const despill = g >= r && g >= b ? 'despill=type=green,' : b >= r && b >= g ? 'despill=type=blue,' : '';
  const tmp = `${job.out}.tmp.webm`;
  const state = { killed: false, procs: [] };
  running.set(job.path, state);
  const proc = ffmpeg(['-y', '-progress', 'pipe:2', '-ss', String(job.start), '-t', String(job.duration), '-i', job.path,
    '-vf', `fps=${Math.min(60, Math.round(job.fps) || 30)},format=yuva420p,chromakey=${hex}:${job.similarity}:${job.blend},${despill}format=yuva420p`,
    ...ALPHA_ENC, '-c:a', 'libopus', '-b:a', '160k', tmp], {
    onStderr: (t) => {
      const m = t.match(/out_time_us=(\d+)/g);
      if (m) onProgress({ stage: 'key', fraction: Math.min(0.99, Number(m[m.length - 1].split('=')[1]) / 1e6 / job.duration) });
    },
  });
  state.procs.push(proc.child);
  try {
    await proc.promise;
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw state.killed ? new Error('Cancelled') : e;
  } finally {
    running.delete(job.path);
  }
  fs.renameSync(tmp, job.out);
  return job.out;
}

function cancel(file) {
  const s = running.get(file);
  if (!s) return false;
  s.killed = true;
  for (const p of s.procs) p.kill('SIGKILL');
  return true;
}

module.exports = { MODELS, modelReady, removeBackground, keyColor, cancel, session, running };
