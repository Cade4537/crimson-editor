// Crimson Editor main process: window, file access, media jobs, export and updates.
const { app, BrowserWindow, ipcMain, dialog, protocol, shell, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const media = require('./media');
const { runExport, cancelExport } = require('./export');
const whisper = require('./whisper');
const beats = require('./beats');
const cutout = require('./cutout');
const enhance = require('./enhance');
const { trackBox } = require('./track');

const isDev = !app.isPackaged && process.argv.includes('--dev');
const MEDIA_SCHEME = 'crimson-media';
const MEDIA_EXT = /\.(mp4|mov|mkv|webm|avi|m4v|ts|flv|wmv|mp3|wav|m4a|aac|flac|ogg|opus|png|jpe?g|webp|bmp|gif|tiff?)$/i;

protocol.registerSchemesAsPrivileged([
  { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
]);

let win = null;
let dirty = false;
let pendingOpen = process.argv.find((a) => a.toLowerCase().endsWith('.crimson')) || null;

const userData = () => app.getPath('userData');
const cacheRoot = () => path.join(userData(), 'cache');
const settingsFile = () => path.join(userData(), 'settings.json');
const autosaveFile = () => path.join(userData(), 'autosave.crimson');

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
  } catch {
    return { recent: [] };
  }
}
function writeSettings(s) {
  fs.mkdirSync(userData(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}
function addRecent(file) {
  const s = readSettings();
  s.recent = [file, ...(s.recent || []).filter((f) => f !== file)].slice(0, 12);
  writeSettings(s);
}

// Only files the user picked (and our own cache) can be read through the media protocol.
const allowed = new Set();
function allow(file) {
  allowed.add(path.resolve(file));
}
function isAllowed(file) {
  const abs = path.resolve(file);
  return allowed.has(abs) || abs.startsWith(path.resolve(cacheRoot()) + path.sep);
}

function mimeFor(file) {
  const ext = path.extname(file).toLowerCase();
  return ({
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp',
    '.json': 'application/json',
  })[ext] || 'application/octet-stream';
}

function registerMediaProtocol() {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const url = new URL(request.url);
    const file = decodeURIComponent(url.pathname.slice(1));
    if (!isAllowed(file) || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
    const size = fs.statSync(file).size;
    const headers = { 'Content-Type': mimeFor(file), 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
    const range = request.headers.get('range');
    if (range) {
      const m = range.match(/bytes=(\d*)-(\d*)/);
      let start = m && m[1] ? Number(m[1]) : 0;
      let end = m && m[2] ? Number(m[2]) : size - 1;
      if (m && !m[1] && m[2]) {
        start = Math.max(0, size - Number(m[2]));
        end = size - 1;
      }
      end = Math.min(end, size - 1);
      if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      const stream = Readable.toWeb(fs.createReadStream(file, { start, end }));
      return new Response(stream, { status: 206, headers: { ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` } });
    }
    return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { ...headers, 'Content-Length': String(size) } });
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 940,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0a0a0b',
    title: 'Crimson Editor',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0a0a0b', symbolColor: '#e8e8ea', height: 36 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      additionalArguments: process.env.CRIMSON_TEST === '1' ? ['--crimson-test'] : [],
    },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  if (isDev) win.loadURL('http://localhost:5173');
  else win.loadFile(path.join(__dirname, '..', 'renderer-dist', 'index.html'));

  // Links never open inside the editor window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  win.on('close', (e) => {
    if (!dirty) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Save', "Don't save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      message: 'Save changes to this project before closing?',
    });
    if (choice === 2) e.preventDefault();
    else if (choice === 0) {
      e.preventDefault();
      win.webContents.send('app:save-and-close');
    }
  });
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function checkMedia(project) {
  for (const m of project.media || []) {
    allow(m.path);
    m.missing = !fs.existsSync(m.path);
    if (m.proxy && !fs.existsSync(m.proxy)) delete m.proxy;
  }
}

function readProject(file) {
  const json = fs.readFileSync(file, 'utf8');
  const project = JSON.parse(json);
  checkMedia(project);
  addRecent(file);
  return { path: file, project };
}

// ---------- IPC ----------

ipcMain.handle('media:pick', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Import media',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Media', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }, { name: 'All files', extensions: ['*'] }],
  });
  return r.canceled ? [] : r.filePaths;
});

// LUTs: built-in color looks and the user's own .cube files.
const lut = require('./lut');
const lutDir = () => path.join(__dirname, '..', 'assets', 'luts').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
ipcMain.handle('luts:builtin', async () =>
  JSON.parse(fs.readFileSync(path.join(lutDir(), 'luts.json'), 'utf8')).map((l) => ({ id: l.id, name: l.name, path: path.join(lutDir(), l.file) })));
ipcMain.handle('lut:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Import a LUT', properties: ['openFile'], filters: [{ name: '3D LUT', extensions: ['cube'] }] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('lut:load', async (_e, file) => {
  if (!/\.cube$/i.test(file)) throw new Error('Only .cube LUT files can be used');
  if (fs.statSync(file).size > 20 * 1024 * 1024) throw new Error('The LUT file is too large');
  const l = lut.parseCube(fs.readFileSync(file, 'utf8'));
  return { ...l, title: l.title || path.basename(file, path.extname(file)) };
});

// Built-in sticker pack (PNG files next to the app, outside the archive so FFmpeg can read them).
ipcMain.handle('stickers:list', async () => {
  const dir = path.join(__dirname, '..', 'assets', 'stickers').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  const list = JSON.parse(fs.readFileSync(path.join(dir, 'stickers.json'), 'utf8'));
  return list.map((s) => {
    const file = path.join(dir, s.file);
    allow(file);
    return { id: s.id, name: s.name, category: s.category, path: file };
  });
});
ipcMain.handle('media:probe', async (_e, files) => {
  const results = [];
  for (const f of files) {
    try {
      if (!fs.statSync(f).isFile()) throw new Error('Not a file');
      if (!MEDIA_EXT.test(f)) throw new Error('Unsupported file type');
      const info = await media.probe(f);
      allow(f);
      results.push({ ok: true, info });
    } catch (err) {
      results.push({ ok: false, path: f, error: err.message });
    }
  }
  return results;
});

ipcMain.handle('media:analyze', async (_e, info) => {
  if (!isAllowed(info.path)) throw new Error('File not imported');
  await media.analyze(info, cacheRoot(), (update) => send('media:analyzed', { path: info.path, ...update }));
  return true;
});

ipcMain.handle('media:proxy', async (_e, info) => {
  if (!isAllowed(info.path)) throw new Error('File not imported');
  if (!media.wantsProxy(info)) return null;
  let last = 0;
  return media.makeProxy(info, cacheRoot(), (fraction) => {
    if (fraction - last >= 0.01 || fraction === 1) {
      last = fraction;
      send('media:proxy-progress', { path: info.path, fraction });
    }
  });
});

ipcMain.handle('subs:status', async () => ({ engine: !!whisper.binaryPath(), models: whisper.modelStatus(userData()) }));
ipcMain.handle('subs:download', async (_e, id) => {
  let last = 0;
  await whisper.ensureModel(userData(), id, (fraction) => {
    if (fraction - last >= 0.01 || fraction === 1) {
      last = fraction;
      send('subs:progress', { stage: 'download', fraction });
    }
  });
  return true;
});
ipcMain.handle('subs:transcribe', async (_e, { mediaPath, model, language }) => {
  if (!isAllowed(mediaPath)) throw new Error('File not imported');
  let last = 0;
  return whisper.transcribe({
    mediaPath, model, language, userData: userData(),
    onProgress: (fraction) => {
      if (fraction - last >= 0.005 || fraction === 1) {
        last = fraction;
        send('subs:progress', { stage: 'transcribe', path: mediaPath, fraction });
      }
    },
  });
});
ipcMain.handle('subs:cancel', async (_e, mediaPath) => whisper.cancelTranscribe(mediaPath));
ipcMain.handle('subs:save-srt', async (_e, { text, name }) => {
  const r = await dialog.showSaveDialog(win, { title: 'Save subtitles', defaultPath: path.join(app.getPath('videos'), `${name}.srt`), filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }] });
  if (r.canceled) return null;
  fs.writeFileSync(r.filePath, text, 'utf8');
  return r.filePath;
});

// Freeze frames and reversed clips are new media files made from a clip's footage.
ipcMain.handle('media:derive', async (_e, { kind, path: file, at, start, duration, fps, strength }) => {
  if (!isAllowed(file)) throw new Error('File not imported');
  const dir = path.join(cacheRoot(), 'derived');
  fs.mkdirSync(dir, { recursive: true });
  const key = `${media.cacheKey(file)}-${kind}-${Math.round((at ?? start) * 1000)}-${Math.round((duration || 0) * 1000)}${kind === 'stabilize' ? `-${Math.round((strength ?? 0.5) * 100)}` : ''}`;
  const { ffmpeg } = require('./ffmpeg');
  let out;
  if (kind === 'freeze') {
    out = path.join(dir, `${key}.png`);
    if (!fs.existsSync(out)) await ffmpeg(['-y', '-ss', String(at), '-i', file, '-frames:v', '1', out]).promise;
  } else if (kind === 'stabilize') {
    // Two passes with vidstab (find the shake, then smooth it out and zoom slightly to hide
    // the moving edges); the simpler deshake filter if vidstab isn't in this FFmpeg.
    out = path.join(dir, `${key}.mp4`);
    if (!fs.existsSync(out)) {
      const work = fs.mkdtempSync(path.join(require('os').tmpdir(), 'crimson-stab-'));
      const g = String(Math.max(1, Math.round((fps || 30) / 2)));
      const enc = ['-c:v', 'libx264', '-preset', 'fast', '-crf', '16', '-g', g, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k'];
      const smoothing = Math.round(5 + 35 * (strength ?? 0.5));
      try {
        try {
          await ffmpeg(['-y', '-ss', String(start), '-t', String(duration), '-i', file, '-vf', 'vidstabdetect=shakiness=6:accuracy=12:result=t.trf', '-f', 'null', '-'], { cwd: work }).promise;
          await ffmpeg(['-y', '-ss', String(start), '-t', String(duration), '-i', file, '-vf', `vidstabtransform=input=t.trf:smoothing=${smoothing}:optzoom=1:interpol=bicubic,unsharp=5:5:0.6:3:3:0.3`, ...enc, 'stab.mp4'], { cwd: work }).promise;
        } catch {
          await ffmpeg(['-y', '-ss', String(start), '-t', String(duration), '-i', file, '-vf', `deshake=rx=${16 + Math.round(48 * (strength ?? 0.5))}:ry=${16 + Math.round(48 * (strength ?? 0.5))}:edge=mirror`, ...enc, 'stab.mp4'], { cwd: work }).promise;
        }
        fs.renameSync(path.join(work, 'stab.mp4'), out);
      } finally {
        fs.rm(work, { recursive: true, force: true }, () => {});
      }
    }
  } else {
    if (duration > 120) throw new Error('Reverse works on clips up to 2 minutes. Split the clip first.');
    out = path.join(dir, `${key}.mp4`);
    if (!fs.existsSync(out)) {
      const tmp = `${out}.tmp.mp4`;
      const g = String(Math.max(1, Math.round((fps || 30) / 2)));
      await ffmpeg(['-y', '-ss', String(start), '-t', String(duration), '-i', file, '-vf', 'reverse', '-af', 'areverse', '-c:v', 'libx264', '-preset', 'fast', '-crf', '16', '-g', g, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', tmp]).promise;
      fs.renameSync(tmp, out);
    }
  }
  allow(out);
  const info = await media.probe(out);
  info.name = `${path.basename(file).replace(/\.[^.]+$/, '')} (${kind === 'freeze' ? 'freeze frame' : kind === 'stabilize' ? 'stabilized' : 'reversed'})${path.extname(out)}`;
  return info;
});

ipcMain.handle('media:track', async (_e, opts) => {
  if (!isAllowed(opts.path)) throw new Error('File not imported');
  let last = 0;
  return trackBox(opts, (f) => {
    if (f - last >= 0.02 || f === 1) {
      last = f;
      send('media:track-progress', f);
    }
  });
});

// Background removal (local AI) and green screen keying make a transparent copy of the clip's footage.
ipcMain.handle('media:cutout-models', async () =>
  Object.fromEntries(Object.entries(cutout.MODELS).map(([id, m]) => [id, { label: m.label, sizeMB: m.sizeMB, ready: cutout.modelReady(app.getPath('userData'), id) }])));
ipcMain.handle('media:cutout', async (_e, opts) => {
  if (!isAllowed(opts.path)) throw new Error('File not imported');
  const dir = path.join(cacheRoot(), 'derived');
  fs.mkdirSync(dir, { recursive: true });
  const scale = Math.min(1, 1920 / Math.max(opts.width, opts.height));
  const even = (v) => Math.max(2, 2 * Math.round((v * scale) / 2));
  const job = { ...opts, width: even(opts.width), height: even(opts.height), userData: app.getPath('userData') };
  const params = opts.mode === 'ai' ? opts.model : `${opts.color.replace('#', '')}-${Math.round(opts.similarity * 100)}-${Math.round(opts.blend * 100)}`;
  job.out = path.join(dir, `${media.cacheKey(opts.path)}-cutout-${params}-${Math.round(opts.start * 1000)}-${Math.round(opts.duration * 1000)}.webm`);
  if (!fs.existsSync(job.out)) {
    let last = -1;
    const progress = (p) => {
      if (p.fraction - last >= 0.01 || p.fraction >= 1 || p.stage === 'download') {
        last = p.fraction;
        send('media:cutout-progress', { path: opts.path, ...p });
      }
    };
    if (opts.mode === 'ai') await cutout.removeBackground(job, progress);
    else await cutout.keyColor(job, progress);
  }
  allow(job.out);
  const info = await media.probe(job.out);
  info.alpha = true;
  info.name = `${path.basename(opts.path).replace(/\.[^.]+$/, '')} (${opts.mode === 'ai' ? 'cutout' : 'keyed'}).webm`;
  return info;
});
ipcMain.handle('media:enhance', async (_e, opts) => {
  if (!isAllowed(opts.path)) throw new Error('File not imported');
  const dir = path.join(cacheRoot(), 'derived');
  fs.mkdirSync(dir, { recursive: true });
  const out = path.join(dir, `${media.cacheKey(opts.path)}-enhance-${opts.targetHeight}-${Math.round(opts.strength * 100)}-${Math.round(opts.start * 1000)}-${Math.round(opts.duration * 1000)}.mp4`);
  if (!fs.existsSync(out)) {
    let last = -1;
    await enhance.enhance({ ...opts, out }, (p) => {
      if (p.fraction - last >= 0.005 || p.fraction >= 1) {
        last = p.fraction;
        send('media:cutout-progress', { path: opts.path, ...p });
      }
    });
  }
  allow(out);
  const info = await media.probe(out);
  info.name = `${path.basename(opts.path).replace(/\.[^.]+$/, '')} (enhanced ${info.height}p).mp4`;
  return info;
});
ipcMain.handle('media:cutout-cancel', async (_e, file) => cutout.cancel(file));

ipcMain.handle('media:beats', async (_e, file) => {
  if (!isAllowed(file)) throw new Error('File not imported');
  return beats.detectBeats({ path: file });
});

ipcMain.handle('media:relink', async (_e, oldPath) => {
  const r = await dialog.showOpenDialog(win, { title: `Find ${path.basename(oldPath)}`, properties: ['openFile'], defaultPath: path.dirname(oldPath) });
  if (r.canceled) return null;
  const info = await media.probe(r.filePaths[0]);
  allow(info.path);
  return info;
});

ipcMain.handle('media:silence', async (_e, opts) => {
  if (!isAllowed(opts.path)) throw new Error('File not imported');
  return media.detectSilence(opts);
});

ipcMain.handle('project:open', async (_e, file) => {
  if (!file) {
    const r = await dialog.showOpenDialog(win, { title: 'Open project', properties: ['openFile'], filters: [{ name: 'Crimson Editor project', extensions: ['crimson'] }] });
    if (r.canceled) return null;
    file = r.filePaths[0];
  }
  return readProject(file);
});

ipcMain.handle('project:save', async (_e, { project, file, saveAs }) => {
  if (!file || saveAs) {
    const r = await dialog.showSaveDialog(win, {
      title: 'Save project',
      defaultPath: file || path.join(app.getPath('videos'), `${project.name || 'Untitled'}.crimson`),
      filters: [{ name: 'Crimson Editor project', extensions: ['crimson'] }],
    });
    if (r.canceled) return null;
    file = r.filePath;
  }
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(project, null, 1));
  fs.renameSync(tmp, file);
  addRecent(file);
  return file;
});

ipcMain.handle('project:autosave', async (_e, project) => {
  fs.mkdirSync(userData(), { recursive: true });
  fs.writeFileSync(autosaveFile(), JSON.stringify(project));
  return true;
});

ipcMain.handle('project:recover', async () => {
  if (!fs.existsSync(autosaveFile())) return null;
  try {
    const project = JSON.parse(fs.readFileSync(autosaveFile(), 'utf8'));
    checkMedia(project);
    return project;
  } catch {
    return null;
  }
});

ipcMain.handle('project:clear-autosave', async () => {
  fs.rmSync(autosaveFile(), { force: true });
  return true;
});

ipcMain.handle('project:recent', async () => (readSettings().recent || []).filter((f) => fs.existsSync(f)));
ipcMain.handle('project:pending-open', async () => {
  const f = pendingOpen;
  pendingOpen = null;
  return f && fs.existsSync(f) ? readProject(f) : null;
});
ipcMain.on('project:dirty', (_e, value) => {
  dirty = !!value;
});
ipcMain.on('app:close-now', () => {
  dirty = false;
  if (win) win.close();
});

ipcMain.handle('settings:get', async () => readSettings());
ipcMain.handle('settings:set', async (_e, patch) => {
  const s = { ...readSettings(), ...patch };
  writeSettings(s);
  return s;
});

ipcMain.handle('export:pick', async (_e, { name, audioOnly }) => {
  const filters = audioOnly
    ? [{ name: 'MP3', extensions: ['mp3'] }, { name: 'WAV', extensions: ['wav'] }, { name: 'AAC', extensions: ['m4a'] }]
    : [{ name: 'MP4 video', extensions: ['mp4'] }, { name: 'MOV video', extensions: ['mov'] }, { name: 'MKV video', extensions: ['mkv'] }];
  const r = await dialog.showSaveDialog(win, { title: 'Export', defaultPath: path.join(app.getPath('videos'), `${name}.${filters[0].extensions[0]}`), filters });
  return r.canceled ? null : r.filePath;
});

ipcMain.handle('export:start', async (_e, job) => {
  for (const m of job.project.media) if (!isAllowed(m.path)) throw new Error(`Media not imported: ${m.name}`);
  return runExport(job, (p) => send('export:progress', p));
});
ipcMain.handle('export:cancel', async () => cancelExport());
ipcMain.handle('shell:show', async (_e, file) => {
  if (isAllowed(file) || fs.existsSync(file)) shell.showItemInFolder(file);
});
ipcMain.handle('app:version', async () => app.getVersion());

// ---------- app lifecycle ----------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const file = argv.find((a) => a.toLowerCase().endsWith('.crimson'));
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      if (file && fs.existsSync(file)) send('project:open-file', readProject(file));
    }
  });

  app.whenReady().then(() => {
    registerMediaProtocol();
    createWindow();
    if (app.isPackaged) {
      try {
        const { autoUpdater } = require('electron-updater');
        autoUpdater.autoDownload = true;
        autoUpdater.on('update-downloaded', (info) => send('app:update-ready', info.version));
        autoUpdater.checkForUpdates().catch(() => {});
      } catch {
        // updates are optional
      }
    }
  });

  app.on('window-all-closed', () => app.quit());
}

ipcMain.handle('app:install-update', async () => {
  const { autoUpdater } = require('electron-updater');
  dirty = false;
  autoUpdater.quitAndInstall();
});
