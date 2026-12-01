// Locates the bundled FFmpeg and FFprobe and runs them.
const { spawn } = require('child_process');

function unpacked(p) {
  // Inside a packaged app the binaries live in app.asar.unpacked, not app.asar.
  return p ? p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1') : p;
}

function ffmpegPath() {
  if (process.env.CRIMSON_FFMPEG) return process.env.CRIMSON_FFMPEG;
  try {
    return unpacked(require('ffmpeg-static'));
  } catch {
    return 'ffmpeg';
  }
}

function ffprobePath() {
  if (process.env.CRIMSON_FFPROBE) return process.env.CRIMSON_FFPROBE;
  try {
    return unpacked(require('ffprobe-static').path);
  } catch {
    return 'ffprobe';
  }
}

/**
 * Run a binary and collect its output.
 * opts.onStdout / opts.onStderr get chunks as they arrive. Returns { promise, kill }.
 */
function run(bin, args, opts = {}) {
  const child = spawn(bin, args, { windowsHide: true, cwd: opts.cwd });
  const out = [];
  let err = '';
  child.stdout.on('data', (d) => {
    if (opts.onStdout) opts.onStdout(d);
    else out.push(d);
  });
  child.stderr.on('data', (d) => {
    const s = d.toString();
    if (opts.onStderr) opts.onStderr(s);
    err += s;
    if (err.length > 200000) err = err.slice(-100000);
  });
  const promise = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) resolve({ stdout: Buffer.concat(out), stderr: err });
      else {
        const e = new Error(signal ? `stopped (${signal})` : `${bin.split(/[\\/]/).pop()} exited with code ${code}: ${err.split('\n').filter(Boolean).slice(-4).join(' | ')}`);
        e.stderr = err;
        e.killed = !!signal;
        reject(e);
      }
    });
  });
  return { promise, kill: () => child.kill('SIGKILL'), child };
}

const ffmpeg = (args, opts) => run(ffmpegPath(), ['-hide_banner', '-nostdin', ...args], opts);
const ffprobe = (args, opts) => run(ffprobePath(), args, opts);

module.exports = { ffmpeg, ffprobe, ffmpegPath, ffprobePath };
