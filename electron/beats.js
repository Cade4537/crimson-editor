// Beat detection for music: an onset strength curve from the audio's energy, a tempo from
// its autocorrelation, then beats picked by dynamic programming (after Ellis, 2007).
// Runs locally with no AI; a 4 minute song takes about a second.
const { ffmpeg } = require('./ffmpeg');

const RATE = 11025;
const HOP = 256; // ~23 ms
const FPS = RATE / HOP;

async function decode(file, start, duration) {
  const chunks = [];
  const args = ['-ss', String(start || 0)];
  if (duration) args.push('-t', String(duration));
  args.push('-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1');
  await ffmpeg(args, { onStdout: (d) => chunks.push(d) }).promise;
  const buf = Buffer.concat(chunks);
  return new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4));
}

/** Onset strength per hop: rise in log energy, with extra weight on the low (kick) band. */
function onsetEnvelope(x) {
  const n = Math.floor(x.length / HOP);
  const env = new Float32Array(n);
  let low = 0;
  let prevAll = 0;
  let prevLow = 0;
  const a = Math.exp((-2 * Math.PI * 150) / RATE); // one pole lowpass at 150 Hz
  for (let i = 0; i < n; i++) {
    let eAll = 0;
    let eLow = 0;
    for (let j = i * HOP; j < (i + 1) * HOP; j++) {
      const v = x[j];
      low = a * low + (1 - a) * v;
      eAll += v * v;
      eLow += low * low;
    }
    const la = Math.log(1e-6 + eAll);
    const ll = Math.log(1e-6 + eLow);
    env[i] = Math.max(0, la - prevAll) + 1.5 * Math.max(0, ll - prevLow);
    prevAll = la;
    prevLow = ll;
  }
  // how hard the hits are, before normalizing (a steady tone has almost none)
  const sorted = Float32Array.from(env).sort();
  onsetEnvelope.strength = sorted[Math.floor(sorted.length * 0.98)] || 0;
  // remove the slow trend and normalize
  const out = new Float32Array(n);
  const W = Math.round(FPS * 0.5);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += env[i];
    if (i >= W) sum -= env[i - W];
    out[i] = Math.max(0, env[i] - sum / Math.min(i + 1, W));
  }
  let sd = 0;
  for (const v of out) sd += v * v;
  sd = Math.sqrt(sd / Math.max(1, n)) || 1;
  for (let i = 0; i < n; i++) out[i] /= sd;
  return out;
}

/** How strongly the onsets repeat at the period (0 = no beat, 1 = perfectly regular). */
function periodicity(env, lag) {
  let ac0 = 0;
  let ac = 0;
  let mean = 0;
  for (const v of env) mean += v;
  mean /= env.length || 1;
  for (let i = 0; i < env.length; i++) ac0 += (env[i] - mean) * (env[i] - mean);
  for (let i = lag; i < env.length; i++) ac += (env[i] - mean) * (env[i - lag] - mean);
  return ac0 > 0 ? ac / ac0 : 0;
}

/** Beat period in hops, from the autocorrelation weighted toward ~120 BPM. */
function estimatePeriod(env) {
  const minLag = Math.round((FPS * 60) / 200);
  const maxLag = Math.round((FPS * 60) / 60);
  let best = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let ac = 0;
    for (let i = lag; i < env.length; i++) ac += env[i] * env[i - lag];
    const bpm = (60 * FPS) / lag;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    const score = (ac / (env.length - lag)) * prior;
    if (score > bestScore) {
      bestScore = score;
      best = lag;
    }
  }
  return best;
}

/** Best beat sequence: high onsets, spaced close to the period. */
function trackBeats(env, period) {
  const n = env.length;
  const score = new Float32Array(n);
  const back = new Int32Array(n).fill(-1);
  const tight = 100;
  for (let t = 0; t < n; t++) {
    let best = 0;
    let arg = -1;
    for (let prev = t - Math.round(period * 2); prev <= t - Math.max(1, Math.round(period / 2)); prev++) {
      if (prev < 0) continue;
      const v = score[prev] - tight * Math.pow(Math.log((t - prev) / period), 2);
      if (v > best || arg < 0) {
        best = v;
        arg = prev;
      }
    }
    score[t] = env[t] + (arg >= 0 ? best : 0);
    back[t] = arg;
  }
  // start from the best score in the last period
  let t = n - 1;
  let top = -Infinity;
  for (let i = Math.max(0, n - period); i < n; i++) {
    if (score[i] > top) {
      top = score[i];
      t = i;
    }
  }
  const beats = [];
  while (t >= 0) {
    beats.push(t);
    t = back[t];
  }
  return beats.reverse();
}

/** Beat times in seconds of the source file, plus the tempo. */
async function detectBeats({ path, start = 0, duration }) {
  const x = await decode(path, start, duration);
  if (x.length < RATE * 2) return { bpm: 0, beats: [] };
  const env = onsetEnvelope(x);
  if (onsetEnvelope.strength < 0.5) return { bpm: 0, beats: [], confidence: 0 };
  let period = estimatePeriod(env);
  // slow results are often the half tempo: take the faster one when it is nearly as regular
  const confidence = Math.max(periodicity(env, period), periodicity(env, period * 2));
  if (confidence < 0.12) return { bpm: 0, beats: [], confidence };
  let hops = trackBeats(env, period);
  if ((60 * FPS) / period < 95 && hops.length > 3) {
    // slow results are often half the real tempo: check for hits halfway between the beats
    const near = (i) => Math.max(env[i - 1] || 0, env[i] || 0, env[i + 1] || 0);
    let onBeat = 0;
    let between = 0;
    for (let k = 0; k < hops.length - 1; k++) {
      onBeat += near(hops[k]);
      between += near(Math.round((hops[k] + hops[k + 1]) / 2));
    }
    if (between > 0.5 * onBeat) hops = trackBeats(env, period / 2);
  }
  const beats = hops.map((i) => Math.round((start + (i * HOP) / RATE) * 1000) / 1000);
  const gaps = beats.slice(1).map((b, i) => b - beats[i]);
  const mean = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
  return { bpm: mean ? Math.round(60 / mean) : 0, beats, confidence };
}

module.exports = { detectBeats, periodicity, onsetEnvelope, estimatePeriod, trackBeats, RATE, HOP };
