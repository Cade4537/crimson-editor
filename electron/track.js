// Motion tracking: follows the picture inside a box from frame to frame, so a blur box, text
// or sticker can be pinned to something moving. Template matching with normalized
// cross-correlation, searched coarse to fine around the last position; the template slowly
// adapts so gradual changes in look don't lose the target.
const { ffmpeg } = require('./ffmpeg');

const WORK_W = 480; // frames are tracked at this width

async function decodeGray(file, start, duration, fps, onFrame) {
  // frame size: ask ffprobe-free by letting ffmpeg scale to a known width and reading the height later
  let w = WORK_W;
  let h = 0;
  let buf = Buffer.alloc(0);
  let frameBytes = 0;
  const probe = await ffmpeg(['-ss', String(start), '-i', file, '-frames:v', '1', '-vf', `scale=${WORK_W}:-2`, '-f', 'null', '-']).promise.catch((e) => e);
  const m = String(probe.stderr || '').match(/Video: [^\n]*?, (\d+)x(\d+)/g);
  if (m) {
    const last = m[m.length - 1].match(/(\d+)x(\d+)/);
    w = Number(last[1]);
    h = Number(last[2]);
  }
  if (!h) throw new Error('Could not read the video for tracking');
  frameBytes = w * h;
  let index = 0;
  await ffmpeg(['-ss', String(start), '-t', String(duration), '-i', file, '-an', '-vf', `fps=${fps},scale=${w}:${h},format=gray`, '-f', 'rawvideo', 'pipe:1'], {
    onStdout: (d) => {
      buf = buf.length ? Buffer.concat([buf, d]) : d;
      while (buf.length >= frameBytes) {
        onFrame(new Uint8Array(buf.subarray(0, frameBytes)), index++);
        buf = buf.subarray(frameBytes);
      }
    },
  }).promise;
  return { w, h, frames: index };
}

/** Normalized cross-correlation of template T (tw x th) against frame F at (x, y), sampling every `step` pixels. */
function ncc(F, fw, T, tw, th, tMean, tNorm, x, y, step) {
  let sF = 0;
  let sFF = 0;
  let sFT = 0;
  let n = 0;
  for (let j = 0; j < th; j += step) {
    const fo = (y + j) * fw + x;
    const to = j * tw;
    for (let i = 0; i < tw; i += step) {
      const f = F[fo + i];
      const t = T[to + i] - tMean;
      sF += f;
      sFF += f * f;
      sFT += f * t;
      n++;
    }
  }
  const varF = sFF - (sF * sF) / n;
  if (varF <= 1e-6 || tNorm <= 1e-6) return -1;
  return sFT / Math.sqrt(varF * tNorm);
}

function stats(T, tw, th, step) {
  let s = 0;
  let n = 0;
  for (let j = 0; j < th; j += step) for (let i = 0; i < tw; i += step) {
    s += T[j * tw + i];
    n++;
  }
  const mean = s / n;
  let v = 0;
  for (let j = 0; j < th; j += step) for (let i = 0; i < tw; i += step) v += (T[j * tw + i] - mean) ** 2;
  return { mean, norm: v };
}

/**
 * Track a box through a stretch of video.
 * box: { x, y, w, h } as fractions of the source frame (x, y = top left).
 * Returns points [{ t (source seconds), x, y (box center as fractions), score }].
 */
async function trackBox({ path, start, duration, box, fps = 30 }, onProgress = () => {}) {
  const points = [];
  let T = null;
  let tw = 0;
  let th = 0;
  let px = 0;
  let py = 0;
  let vx = 0; // motion per frame, for guessing where the target goes next
  let vy = 0;
  let W = 0;
  let H = 0;
  const total = Math.max(1, Math.round(duration * fps));
  const meta = await decodeGray(path, start, duration, fps, (F, i) => {
    if (!W) {
      // decodeGray knows the size; frames are w*h, recover w from WORK_W
      W = WORK_W;
      H = F.length / W;
    }
    if (!T) {
      tw = Math.max(8, Math.min(W - 2, Math.round(box.w * W)));
      th = Math.max(8, Math.min(H - 2, Math.round(box.h * H)));
      px = Math.min(W - tw, Math.max(0, Math.round(box.x * W)));
      py = Math.min(H - th, Math.max(0, Math.round(box.y * H)));
      T = new Float32Array(tw * th);
      for (let j = 0; j < th; j++) for (let k = 0; k < tw; k++) T[j * tw + k] = F[(py + j) * W + px + k];
      points.push({ t: start, x: (px + tw / 2) / W, y: (py + th / 2) / H, score: 1 });
      return;
    }
    const step = Math.max(1, Math.round(Math.min(tw, th) / 24)); // sample ~24x24 points per test
    const st = stats(T, tw, th, step);
    const R = Math.max(12, Math.round(Math.max(tw, th) * 0.6));
    // search around where the target should be if it keeps moving the same way
    const gx = Math.round(px + vx);
    const gy = Math.round(py + vy);
    const prior = (x, y) => 0.25 * (((x - gx) ** 2 + (y - gy) ** 2) / (R * R));
    let best = -2;
    let bestRaw = -2;
    let bx = px;
    let by = py;
    const test = (x, y) => {
      const raw = ncc(F, W, T, tw, th, st.mean, st.norm, x, y, step);
      const v = raw - prior(x, y);
      if (v > best) {
        best = v;
        bestRaw = raw;
        bx = x;
        by = y;
      }
    };
    // coarse: every 3 px over the search window
    for (let y = Math.max(0, gy - R); y <= Math.min(H - th, gy + R); y += 3) {
      for (let x = Math.max(0, gx - R); x <= Math.min(W - tw, gx + R); x += 3) test(x, y);
    }
    // fine: every pixel around the coarse best
    const cx = bx;
    const cy = by;
    for (let y = Math.max(0, cy - 3); y <= Math.min(H - th, cy + 3); y++) {
      for (let x = Math.max(0, cx - 3); x <= Math.min(W - tw, cx + 3); x++) test(x, y);
    }
    best = bestRaw;
    if (best > 0.35) {
      vx = 0.6 * vx + 0.4 * (bx - px);
      vy = 0.6 * vy + 0.4 * (by - py);
      px = bx;
      py = by;
      // adapt the template a little to the new look
      for (let j = 0; j < th; j++) for (let k = 0; k < tw; k++) T[j * tw + k] = 0.97 * T[j * tw + k] + 0.03 * F[(py + j) * W + px + k];
    }
    points.push({ t: start + i / fps, x: (px + tw / 2) / W, y: (py + th / 2) / H, score: Math.round(best * 1000) / 1000 });
    if (i % 5 === 0) onProgress(Math.min(0.99, i / total));
  });
  void meta;
  onProgress(1);
  return points;
}

module.exports = { trackBox, ncc };
