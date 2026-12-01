// Free, local subtitles with whisper.cpp. Speech models are downloaded once on first use and
// everything runs on this PC: no account, no upload, no usage limits.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const { spawn } = require('child_process');
const { ffmpeg } = require('./ffmpeg');

const MODEL_BASE_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main';

/** Models offered in the app. Sizes are approximate and only used for display. */
const MODELS = {
  'base.en': { label: 'Fast (English)', file: 'ggml-base.en.bin', sizeMB: 142, english: true },
  'small.en': { label: 'Accurate (English)', file: 'ggml-small.en.bin', sizeMB: 466, english: true },
  base: { label: 'Fast (any language)', file: 'ggml-base.bin', sizeMB: 142, english: false },
  small: { label: 'Accurate (any language)', file: 'ggml-small.bin', sizeMB: 466, english: false },
};

function binaryPath() {
  if (process.env.CRIMSON_WHISPER) return process.env.CRIMSON_WHISPER;
  const exe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  // Packaged app: resources/whisper. Development: vendor/whisper (see scripts/get-whisper.*).
  const candidates = [
    process.resourcesPath && path.join(process.resourcesPath, 'whisper', exe),
    path.join(__dirname, '..', 'vendor', 'whisper', exe),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function modelDir(userData) {
  return path.join(userData, 'models');
}

function modelPath(userData, id) {
  const m = MODELS[id];
  if (!m) throw new Error(`Unknown speech model ${id}`);
  return path.join(modelDir(userData), m.file);
}

/** A whisper.cpp model file starts with the bytes "lmgg" (the ggml magic number). */
function looksLikeModel(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    return buf.toString('latin1') === 'lmgg' && fs.statSync(file).size > 30 * 1024 * 1024;
  } catch {
    return false;
  }
}

function modelStatus(userData) {
  return Object.entries(MODELS).map(([id, m]) => ({ id, label: m.label, sizeMB: m.sizeMB, english: m.english, downloaded: looksLikeModel(modelPath(userData, id)) }));
}

const downloads = new Map();

/** Download a model once (to the app's data folder), reporting progress 0..1. */
function ensureModel(userData, id, onProgress) {
  const file = modelPath(userData, id);
  if (looksLikeModel(file)) return Promise.resolve(file);
  if (downloads.has(id)) return downloads.get(id);
  const job = (async () => {
    fs.mkdirSync(modelDir(userData), { recursive: true });
    const part = `${file}.part`;
    const res = await fetch(`${MODEL_BASE_URL}/${MODELS[id].file}`, { redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`Model download failed (HTTP ${res.status})`);
    const total = Number(res.headers.get('content-length')) || MODELS[id].sizeMB * 1024 * 1024;
    let got = 0;
    let last = 0;
    const body = Readable.fromWeb(res.body);
    body.on('data', (chunk) => {
      got += chunk.length;
      const f = got / total;
      if (f - last >= 0.01) {
        last = f;
        onProgress(Math.min(0.99, f));
      }
    });
    await pipeline(body, fs.createWriteStream(part));
    if (!looksLikeModel(part)) {
      fs.rmSync(part, { force: true });
      throw new Error('The downloaded speech model is not valid. Try again.');
    }
    fs.renameSync(part, file);
    onProgress(1);
    return file;
  })().finally(() => downloads.delete(id));
  downloads.set(id, job);
  return job;
}

const NOISE = /^\s*[\[(].*[\])]\s*$|^\s*[♪♫]+\s*$/;

/** Turn whisper's one-word-per-segment JSON into a clean list of timed words. */
function parseWords(json) {
  const words = [];
  for (const seg of json.transcription || []) {
    const text = (seg.text || '').trim();
    if (!text || NOISE.test(text)) continue;
    const s = seg.offsets.from / 1000;
    const e = seg.offsets.to / 1000;
    // Punctuation sometimes comes as its own piece: attach it to the word before.
    if (/^[.,!?;:%)\]'"…]+$/.test(text) && words.length) {
      words[words.length - 1].w += text;
      words[words.length - 1].e = Math.max(words[words.length - 1].e, e);
      continue;
    }
    words.push({ s, e: Math.max(e, s + 0.05), w: text });
  }
  return words;
}

const running = new Map();

/**
 * Transcribe the speech in a media file. Returns { model, language, words: [{s, e, w}] } with
 * times in seconds of the source file. onProgress gets 0..1.
 */
async function transcribe({ mediaPath, model, language, userData, onProgress }) {
  const bin = binaryPath();
  if (!bin) throw new Error('Subtitle engine is missing from this install');
  const modelFile = modelPath(userData, model);
  if (!looksLikeModel(modelFile)) throw new Error('Speech model is not downloaded yet');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crimson-subs-'));
  const wav = path.join(tmp, 'audio.wav');
  const outBase = path.join(tmp, 'out');
  const state = { killed: false, child: null };
  running.set(mediaPath, state);
  try {
    onProgress(0.01);
    await ffmpeg(['-y', '-i', mediaPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]).promise;
    if (state.killed) throw new Error('Subtitles cancelled');
    const threads = String(Math.max(1, Math.min(8, os.cpus().length - 1)));
    const lang = MODELS[model].english ? 'en' : language || 'auto';
    const args = ['-m', modelFile, '-f', wav, '-l', lang, '-t', threads, '-ml', '1', '-sow', '-sns', '-oj', '-of', outBase, '-pp', '-np'];
    await new Promise((resolve, reject) => {
      const child = spawn(bin, args, { windowsHide: true, cwd: path.dirname(bin) });
      state.child = child;
      let err = '';
      child.stderr.on('data', (d) => {
        const s = d.toString();
        err = (err + s).slice(-20000);
        const m = s.match(/progress =\s*(\d+)%/g);
        if (m) onProgress(0.05 + 0.94 * (Number(m[m.length - 1].match(/(\d+)%/)[1]) / 100));
      });
      child.stdout.on('data', () => {});
      child.on('error', reject);
      child.on('close', (code) => {
        if (state.killed) reject(new Error('Subtitles cancelled'));
        else if (code === 0) resolve();
        else reject(new Error(`Subtitle engine stopped (code ${code}): ${err.split('\n').filter(Boolean).slice(-3).join(' | ')}`));
      });
    });
    const json = JSON.parse(fs.readFileSync(`${outBase}.json`, 'utf8'));
    onProgress(1);
    return { model, language: (json.result && json.result.language) || lang, words: parseWords(json) };
  } finally {
    running.delete(mediaPath);
    fs.rm(tmp, { recursive: true, force: true }, () => {});
  }
}

function cancelTranscribe(mediaPath) {
  const s = running.get(mediaPath);
  if (!s) return false;
  s.killed = true;
  if (s.child) s.child.kill();
  return true;
}

module.exports = { MODELS, binaryPath, modelStatus, ensureModel, transcribe, cancelTranscribe, parseWords };
