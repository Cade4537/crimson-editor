// Media analysis: reading file info, making thumbnails, filmstrips and audio peaks,
// and finding quiet sections for dead space removal. Results are cached on disk.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ffmpeg, ffprobe } = require('./ffmpeg');

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tif', '.tiff']);
const PEAKS_PER_SECOND = 100;
const FILMSTRIP_HEIGHT = 90;
const FILMSTRIP_MAX_FRAMES = 150;

function parseRate(r) {
  if (!r || r === '0/0') return 0;
  const [a, b] = r.split('/').map(Number);
  return b ? a / b : a;
}

async function probe(file) {
  const { stdout } = await ffprobe(['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]).promise;
  const info = JSON.parse(stdout.toString());
  const streams = info.streams || [];
  const v = streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const a = streams.find((s) => s.codec_type === 'audio');
  const ext = path.extname(file).toLowerCase();
  const formatName = (info.format && info.format.format_name) || '';
  const isImage = !!v && (IMAGE_EXT.has(ext) || /image2|_pipe$/.test(formatName)) && !(ext === '.gif' && Number(v.nb_frames) > 1);
  const duration = Number((info.format && info.format.duration) || (v && v.duration) || (a && a.duration) || 0);
  if (!v && !a) throw new Error('No video or audio found in this file');
  let width = v ? Number(v.width) : 0;
  let height = v ? Number(v.height) : 0;
  // Phone footage is often stored sideways with a rotation flag.
  const rot = v && ((v.tags && Number(v.tags.rotate)) || (v.side_data_list || []).reduce((r, s) => (s.rotation != null ? Number(s.rotation) : r), 0));
  if (rot && Math.abs(rot) % 180 === 90) [width, height] = [height, width];
  return {
    path: file,
    name: path.basename(file),
    kind: isImage ? 'image' : v ? 'video' : 'audio',
    duration: isImage ? 0 : duration,
    width,
    height,
    fps: v ? parseRate(v.avg_frame_rate) || parseRate(v.r_frame_rate) || 30 : 0,
    hasVideo: !!v,
    hasAudio: !!a && !isImage,
  };
}

function cacheKey(file) {
  const st = fs.statSync(file);
  return crypto.createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 20);
}

async function makeThumb(info, dir) {
  const out = path.join(dir, 'thumb.jpg');
  if (fs.existsSync(out)) return out;
  const at = info.kind === 'video' ? Math.min(1, info.duration / 3) : 0;
  const args = info.kind === 'video' ? ['-ss', String(at)] : [];
  await ffmpeg(['-y', ...args, '-i', info.path, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '4', out]).promise;
  return out;
}

async function makeFilmstrip(info, dir) {
  const meta = path.join(dir, 'filmstrip.json');
  if (fs.existsSync(meta)) return JSON.parse(fs.readFileSync(meta, 'utf8'));
  const sprite = path.join(dir, 'filmstrip.jpg');
  const aspect = info.width && info.height ? info.width / info.height : 16 / 9;
  const frameHeight = FILMSTRIP_HEIGHT;
  const frameWidth = Math.max(2, Math.round((frameHeight * aspect) / 2) * 2);
  const interval = Math.max(info.duration / FILMSTRIP_MAX_FRAMES, 0.5);
  const count = Math.max(1, Math.min(FILMSTRIP_MAX_FRAMES, Math.ceil(info.duration / interval)));
  // Only decode keyframes: much faster on long recordings and plenty for a filmstrip.
  const skip = info.duration > 60 ? ['-skip_frame', 'nokey'] : [];
  await ffmpeg([
    '-y', ...skip, '-i', info.path, '-an',
    '-vf', `fps=1/${interval.toFixed(4)},scale=${frameWidth}:${frameHeight},tile=${count}x1:padding=0`,
    '-frames:v', '1', '-q:v', '5', sprite,
  ]).promise;
  const result = { sprite, count, interval, frameWidth, frameHeight };
  fs.writeFileSync(meta, JSON.stringify(result));
  return result;
}

async function makePeaks(info, dir) {
  const out = path.join(dir, 'peaks.json');
  if (fs.existsSync(out)) return out;
  const rate = 8000;
  const per = rate / PEAKS_PER_SECOND;
  const peaks = [];
  let carry = Buffer.alloc(0);
  let max = 0;
  let n = 0;
  const onStdout = (chunk) => {
    const buf = carry.length ? Buffer.concat([carry, chunk]) : chunk;
    const usable = buf.length - (buf.length % 2);
    for (let i = 0; i < usable; i += 2) {
      const v = Math.abs(buf.readInt16LE(i));
      if (v > max) max = v;
      if (++n === per) {
        peaks.push(max);
        max = 0;
        n = 0;
      }
    }
    carry = buf.subarray(usable);
  };
  await ffmpeg(['-i', info.path, '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'], { onStdout }).promise;
  if (n) peaks.push(max);
  // Store as 0..255 with a square root curve so quiet sounds are still visible.
  const bytes = Buffer.from(peaks.map((p) => Math.round(Math.sqrt(p / 32768) * 255)));
  fs.writeFileSync(out, JSON.stringify({ rate: PEAKS_PER_SECOND, data: bytes.toString('base64') }));
  return out;
}

/**
 * Builds everything the editor needs to show a file. onUpdate gets partial results as each
 * piece finishes so the UI fills in progressively.
 */
async function analyze(info, cacheRoot, onUpdate) {
  const dir = path.join(cacheRoot, cacheKey(info.path));
  fs.mkdirSync(dir, { recursive: true });
  const tasks = [];
  if (info.hasVideo) {
    tasks.push(makeThumb(info, dir).then((thumb) => onUpdate({ thumb })).catch((e) => onUpdate({ error: `thumbnail: ${e.message}` })));
    if (info.kind === 'video') {
      tasks.push(makeFilmstrip(info, dir).then((filmstrip) => onUpdate({ filmstrip })).catch((e) => onUpdate({ error: `filmstrip: ${e.message}` })));
    }
  }
  if (info.hasAudio) {
    tasks.push(makePeaks(info, dir).then((peaks) => onUpdate({ peaks })).catch((e) => onUpdate({ error: `waveform: ${e.message}` })));
  }
  await Promise.all(tasks);
  return dir;
}

/** Videos that get a fast seeking proxy copy for the preview. */
function wantsProxy(info) {
  return info.kind === 'video' && (info.duration > 120 || info.height > 1080 || info.fps > 60);
}

const proxyJobs = new Map();

/**
 * Make a small preview copy of a long or heavy video: 540p, a keyframe every half second and
 * no B-frames, so jumping anywhere in a multi hour recording only decodes a handful of frames.
 * Exports always use the original file. Tries the NVIDIA encoder first, then the CPU.
 */
function makeProxy(info, cacheRoot, onProgress) {
  const dir = path.join(cacheRoot, cacheKey(info.path));
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, 'proxy.mp4');
  if (fs.existsSync(out)) return Promise.resolve(out);
  if (proxyJobs.has(info.path)) return proxyJobs.get(info.path);
  const tmp = path.join(dir, 'proxy.tmp.mp4');
  const fps = Math.min(60, Math.round(info.fps) || 30);
  const gop = String(Math.max(1, Math.round(fps / 2)));
  const scale = `scale=-2:${Math.min(540, info.height || 540)}:flags=fast_bilinear,fps=${fps}`;
  const encoders = [
    ['-c:v', 'h264_nvenc', '-preset', 'p1', '-rc', 'constqp', '-qp', '28', '-g', gop, '-bf', '0'],
    ['-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'fastdecode', '-crf', '28', '-g', gop, '-keyint_min', gop, '-bf', '0'],
  ];
  const onStderr = (text) => {
    const m = text.match(/out_time_us=(\d+)/g);
    if (m && info.duration) onProgress(Math.min(0.99, Number(m[m.length - 1].split('=')[1]) / 1e6 / info.duration));
  };
  const job = (async () => {
    let lastErr;
    for (const enc of encoders) {
      try {
        await ffmpeg([
          '-y', '-progress', 'pipe:2', '-stats_period', '1', '-i', info.path,
          '-map', '0:v:0', '-map', '0:a:0?', '-vf', scale, ...enc, '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', tmp,
        ], { onStderr }).promise;
        fs.renameSync(tmp, out);
        onProgress(1);
        return out;
      } catch (e) {
        lastErr = e;
      }
    }
    fs.rmSync(tmp, { force: true });
    throw lastErr;
  })().finally(() => proxyJobs.delete(info.path));
  proxyJobs.set(info.path, job);
  return job;
}

/** Quiet sections inside [start, start + duration] of a file, as [from, to] source times. */
async function detectSilence({ path: file, start = 0, duration, noiseDb = -35, minSilence = 0.5 }) {
  const args = ['-ss', String(start)];
  if (duration) args.push('-t', String(duration));
  args.push('-i', file, '-vn', '-af', `silencedetect=noise=${noiseDb}dB:d=${minSilence}`, '-f', 'null', '-');
  const { stderr } = await ffmpeg(args).promise;
  const ranges = [];
  let open = null;
  for (const line of stderr.split('\n')) {
    let m = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (m) open = Math.max(0, Number(m[1]));
    m = line.match(/silence_end:\s*([\d.]+)/);
    if (m && open != null) {
      ranges.push([start + open, start + Number(m[1])]);
      open = null;
    }
  }
  if (open != null) ranges.push([start + open, start + (duration || open)]);
  return ranges;
}

module.exports = { probe, analyze, detectSilence, cacheKey, makeProxy, wantsProxy, PEAKS_PER_SECOND };
