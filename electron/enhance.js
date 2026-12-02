// AI upscaling (Real-ESRGAN general x4v3, bundled) for soft, fuzzy or low resolution clips.
// Makes a sharper, larger copy of the clip's footage; the original file is never changed.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { ffmpegPath } = require('./ffmpeg');
const { session, running } = require('./cutout');

const MODEL = path.join(__dirname, '..', 'assets', 'models', 'enhance-x4.onnx');
const TILE = 192; // pieces of the frame run through the model one at a time
const PAD = 10; // overlap around each piece so the seams don't show

/** Output size: at least the target height, even numbers, keeping the shape of the picture. */
function outputSize(width, height, targetHeight) {
  const h = Math.max(height, targetHeight);
  const w = Math.round((width * h) / height);
  return { width: w + (w % 2), height: h + (h % 2) };
}

/**
 * Upscale one frame (rgb24 buffer W x H) with the model in tiles. scale 2 averages the model's
 * 4x result down to 2x right away, which keeps memory reasonable for HD sources.
 */
async function upscaleFrame(s, ort, rgb, W, H, scale) {
  const out = Buffer.alloc(W * scale * H * scale * 3);
  const f = 4 / scale;
  for (let y0 = 0; y0 < H; y0 += TILE) {
    for (let x0 = 0; x0 < W; x0 += TILE) {
      const tw = Math.min(TILE, W - x0);
      const th = Math.min(TILE, H - y0);
      const px0 = Math.max(0, x0 - PAD);
      const py0 = Math.max(0, y0 - PAD);
      const pw = Math.min(W, x0 + tw + PAD) - px0;
      const ph = Math.min(H, y0 + th + PAD) - py0;
      const input = new Float32Array(3 * pw * ph);
      for (let y = 0; y < ph; y++) {
        for (let x = 0; x < pw; x++) {
          const i = ((py0 + y) * W + px0 + x) * 3;
          const o = y * pw + x;
          input[o] = rgb[i] / 255;
          input[pw * ph + o] = rgb[i + 1] / 255;
          input[2 * pw * ph + o] = rgb[i + 2] / 255;
        }
      }
      const res = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, ph, pw]) });
      const pred = res[s.outputNames[0]].data;
      const OW = pw * 4;
      const plane = OW * ph * 4;
      // copy the middle of the piece (without its overlap) into the frame
      const cx = (x0 - px0) * 4;
      const cy = (y0 - py0) * 4;
      for (let y = 0; y < th * scale; y++) {
        for (let x = 0; x < tw * scale; x++) {
          const o = ((y0 * scale + y) * W * scale + x0 * scale + x) * 3;
          for (let c = 0; c < 3; c++) {
            let sum = 0;
            for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) sum += pred[c * plane + (cy + y * f + dy) * OW + cx + x * f + dx];
            out[o + c] = Math.max(0, Math.min(255, Math.round((sum / (f * f)) * 255)));
          }
        }
      }
    }
  }
  return out;
}

/** job: { path, start, duration, width, height, fps, targetHeight, strength (0..1, 1 = all AI), out } */
async function enhance(job, onProgress) {
  const ort = require('onnxruntime-node');
  const s = await session(MODEL);
  const fps = Math.min(60, job.fps || 30);
  const frames = Math.max(1, Math.round(job.duration * fps));
  const W = job.width - (job.width % 2);
  const H = job.height - (job.height % 2);
  const size = outputSize(W, H, job.targetHeight);
  const scale = size.height > H * 2 ? 4 : 2;
  const strength = Math.max(0, Math.min(1, job.strength ?? 1));
  const tmp = `${job.out}.tmp.mp4`;
  const state = { killed: false, procs: [] };
  running.set(job.path, state);
  const dec = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', '-ss', String(job.start), '-t', String(job.duration), '-i', job.path, '-an',
    '-vf', `fps=${fps},scale=${W}:${H},format=rgb24`, '-f', 'rawvideo', 'pipe:1'], { windowsHide: true });
  const g = String(Math.max(1, Math.round(fps / 2)));
  const enc = spawn(ffmpegPath(), ['-hide_banner', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W * scale}x${H * scale}`, '-r', String(fps), '-i', 'pipe:0',
    '-ss', String(job.start), '-t', String(job.duration), '-i', job.path,
    // Natural blends some of the original texture back in, since the model smooths very fine detail
    '-filter_complex', `[0:v]scale=${size.width}:${size.height}:flags=lanczos,format=yuv444p[e];[1:v]fps=${fps},scale=${size.width}:${size.height}:flags=lanczos,format=yuv444p[o];[e][o]blend=all_mode=normal:all_opacity=${strength},format=yuv420p[v]`,
    '-map', '[v]', '-map', '1:a?',
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '15', '-g', g, '-c:a', 'aac', '-b:a', '256k', '-shortest', tmp], { windowsHide: true });
  state.procs.push(dec, enc);
  let encErr = '';
  enc.stderr.on('data', (d) => (encErr = (encErr + d).slice(-4000)));
  dec.stderr.on('data', () => {});
  const encDone = new Promise((res, rej) => enc.on('close', (c) => (c === 0 ? res() : rej(new Error(state.killed ? 'Cancelled' : `Encoding failed: ${encErr.split('\n').filter(Boolean).slice(-2).join(' | ')}`)))));
  const frameBytes = W * H * 3;
  let carry = Buffer.alloc(0);
  let done = 0;
  const t0 = Date.now();
  try {
    for await (const chunk of dec.stdout) {
      carry = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      while (carry.length >= frameBytes) {
        const rgb = carry.subarray(0, frameBytes);
        carry = carry.subarray(frameBytes);
        const up = await upscaleFrame(s, ort, rgb, W, H, scale);
        if (state.killed) throw new Error('Cancelled');
        if (!enc.stdin.write(up)) await new Promise((r) => enc.stdin.once('drain', r));
        done++;
        const perFrame = (Date.now() - t0) / done;
        onProgress({ stage: 'enhance', fraction: Math.min(0.99, done / frames), provider: s.crimsonProvider, secondsLeft: Math.round(((frames - done) * perFrame) / 1000) });
      }
    }
    enc.stdin.end();
    await encDone;
    fs.renameSync(tmp, job.out);
    onProgress({ stage: 'enhance', fraction: 1, provider: s.crimsonProvider });
    return { out: job.out, ...size };
  } catch (e) {
    for (const p of state.procs) p.kill('SIGKILL');
    fs.rmSync(tmp, { force: true });
    throw e;
  } finally {
    running.delete(job.path);
  }
}

module.exports = { enhance, outputSize, upscaleFrame, MODEL };
