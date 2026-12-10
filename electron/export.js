// Runs an export: renders the timeline chunk by chunk, then joins the chunks into the final file.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ffmpeg } = require('./ffmpeg');
const { planChunks, videoChunkArgs, audioChunkArgs } = require('./exportGraph');
const lut = require('./lut');
const { buildAss } = require('./ass');
const { calibrateFonts } = require('./fontcal');

const FONTS_DIR = path.join(__dirname, '..', 'assets', 'fonts');

let current = null;

function parseProgress(text) {
  const m = text.match(/out_time_us=(\d+)/g);
  if (!m) return null;
  return Number(m[m.length - 1].split('=')[1]) / 1e6;
}

/**
 * job: { project, outFile, range: [start, end], audioOnly, opts: { codec, encoder, quality, bitrate } }
 * onProgress({ fraction, stage, message })
 */
async function runExport(job, onProgress) {
  if (current) throw new Error('An export is already running');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crimson-export-'));
  const state = { cancelled: false, kill: null };
  current = state;
  const exec = async (args, base = 0, share = 0, len = 0) => {
    if (state.cancelled) throw new Error('Export cancelled');
    const proc = ffmpeg(['-progress', 'pipe:2', '-stats_period', '0.5', ...args], {
      cwd: tmp,
      onStderr: (s) => {
        const t = parseProgress(s);
        if (t != null && share > 0 && len > 0) onProgress({ fraction: Math.min(1, base + share * Math.min(1, t / len)), stage: 'render' });
      },
    });
    state.kill = proc.kill;
    try {
      return await proc.promise;
    } finally {
      state.kill = null;
    }
  };
  try {
    const { project, outFile } = job;
    const [start, end] = job.range;
    const chunks = planChunks(project, start, end);
    if (!chunks.length) throw new Error('Nothing to export in that range');
    const total = end - start;
    const opts = { ...job.opts };
    // shape masks arrive as PNG images drawn by the editor
    if (job.masks) {
      for (const [clipId, dataUrl] of Object.entries(job.masks)) {
        const file = `mask_${clipId.replace(/[^\w-]/g, '')}.png`;
        fs.writeFileSync(path.join(tmp, file), Buffer.from(String(dataUrl).split(',')[1] || '', 'base64'));
        const c = project.clips.find((x) => x.id === clipId);
        if (c) c._maskFile = file;
      }
    }
    // LUTs: read each .cube once, mix in the intensity, write it next to the other temp files
    const lutFiles = new Map();
    for (const c of project.clips) {
      if (!c._lut) continue;
      const key = `${c._lut.path}|${c._lut.intensity}`;
      if (!lutFiles.has(key)) {
        const table = lut.parseCube(fs.readFileSync(c._lut.path, 'utf8'));
        const name = `lut${lutFiles.size}.cube`;
        fs.writeFileSync(path.join(tmp, name), lut.toCube(table, lut.bake(table, c._lut.intensity)));
        lutFiles.set(key, name);
      }
      c._lutFile = lutFiles.get(key);
    }
    const captions = job.captions && job.captions.pages && job.captions.pages.length ? job.captions : null;
    const hasText = project.clips.some((c) => c.text);
    if ((captions || hasText) && !job.audioOnly) {
      const cal = await calibrateFonts();
      opts.fontFactors = cal.factors;
      if (cal.missing.length) onProgress({ fraction: 0, stage: 'render', message: `Font not found by FFmpeg: ${cal.missing.join(', ')} (using a fallback)` });
      // libass reads the caption font from this folder (copied out of the app package).
      fs.mkdirSync(path.join(tmp, 'fonts'));
      for (const f of fs.readdirSync(FONTS_DIR)) if (f.endsWith('.ttf')) fs.copyFileSync(path.join(FONTS_DIR, f), path.join(tmp, 'fonts', f));
    }
    const videoFiles = [];
    const audioFiles = [];
    let done = 0;
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      const len = ch.end - ch.start;
      const share = len / total;
      const base = done / total;
      onProgress({ fraction: base, stage: 'render', message: `Rendering part ${i + 1} of ${chunks.length}` });
      const af = path.join(tmp, `a${i}.wav`);
      await exec(audioChunkArgs(project, ch, af), base, share * (job.audioOnly ? 1 : 0.2), len);
      audioFiles.push(af);
      if (!job.audioOnly) {
        const vf = path.join(tmp, `v${i}.mp4`);
        delete opts.subtitles;
        opts.extraFiles = [];
        if (captions && captions.pages.some((p) => p.end > ch.start && p.start < ch.end)) {
          const name = `subs${i}.ass`;
          fs.writeFileSync(path.join(tmp, name), buildAss(captions.pages, captions.style, project.width - (project.width % 2), project.height - (project.height % 2), [ch.start, ch.end], opts.fontFactors));
          opts.subtitles = name;
        }
        const vargs = videoChunkArgs(project, ch, vf, opts);
        for (const f of opts.extraFiles) fs.writeFileSync(path.join(tmp, f.name), f.content);
        try {
          await exec(vargs, base + share * 0.2, share * 0.8, len);
        } catch (e) {
          if (opts.encoder === 'gpu' && !state.cancelled && i === 0) {
            // GPU encoder missing or busy: switch to the CPU encoder for the whole export.
            opts.encoder = 'cpu';
            onProgress({ fraction: base, stage: 'render', message: 'GPU encoder unavailable, using CPU instead' });
            await exec(videoChunkArgs(project, ch, vf, opts), base + share * 0.2, share * 0.8, len);
          } else throw e;
        }
        videoFiles.push(vf);
      }
      done += len;
    }
    onProgress({ fraction: 0.99, stage: 'finish', message: 'Finishing file' });
    const list = (files, name) => {
      const f = path.join(tmp, name);
      fs.writeFileSync(f, files.map((x) => `file '${x.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
      return f;
    };
    const alist = list(audioFiles, 'audio.txt');
    const ext = path.extname(outFile).toLowerCase();
    if (job.audioOnly) {
      const codec = ext === '.wav' ? ['-c:a', 'pcm_s16le'] : ext === '.mp3' ? ['-c:a', 'libmp3lame', '-b:a', '320k'] : ['-c:a', 'aac', '-b:a', '320k'];
      await exec(['-y', '-f', 'concat', '-safe', '0', '-i', alist, ...codec, outFile]);
    } else {
      const vlist = list(videoFiles, 'video.txt');
      await exec([
        '-y', '-f', 'concat', '-safe', '0', '-i', vlist, '-f', 'concat', '-safe', '0', '-i', alist,
        '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k', '-ar', '48000',
        ...(ext === '.mp4' || ext === '.mov' ? ['-movflags', '+faststart'] : []), '-shortest', outFile,
      ]);
    }
    onProgress({ fraction: 1, stage: 'done', message: 'Export finished' });
    return { outFile, usedEncoder: opts.encoder };
  } finally {
    current = null;
    fs.rm(tmp, { recursive: true, force: true }, () => {});
  }
}

function cancelExport() {
  if (!current) return false;
  current.cancelled = true;
  if (current.kill) current.kill();
  return true;
}

module.exports = { runExport, cancelExport };
