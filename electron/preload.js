// The only bridge between the editor UI and the system. The UI gets these functions and nothing else.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const on = (channel) => (fn) => {
  const listener = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('crimson', {
  pickMedia: () => ipcRenderer.invoke('media:pick'),
  probe: (paths) => ipcRenderer.invoke('media:probe', paths),
  analyze: (info) => ipcRenderer.invoke('media:analyze', info),
  track: (opts) => ipcRenderer.invoke('media:track', opts),
  onTrackProgress: on('media:track-progress'),
  detectBeats: (file) => ipcRenderer.invoke('media:beats', file),
  derive: (opts) => ipcRenderer.invoke('media:derive', opts),
  cutout: (opts) => ipcRenderer.invoke('media:cutout', opts),
  stickers: () => ipcRenderer.invoke('stickers:list'),
  builtinLuts: () => ipcRenderer.invoke('luts:builtin'),
  pickLut: () => ipcRenderer.invoke('lut:pick'),
  loadLut: (file) => ipcRenderer.invoke('lut:load', file),
  enhance: (opts) => ipcRenderer.invoke('media:enhance', opts),
  cutoutModels: () => ipcRenderer.invoke('media:cutout-models'),
  cancelCutout: (file) => ipcRenderer.invoke('media:cutout-cancel', file),
  onCutoutProgress: on('media:cutout-progress'),
  makeProxy: (info) => ipcRenderer.invoke('media:proxy', info),
  onProxyProgress: on('media:proxy-progress'),
  relink: (oldPath) => ipcRenderer.invoke('media:relink', oldPath),
  detectSilence: (opts) => ipcRenderer.invoke('media:silence', opts),
  onAnalyzed: on('media:analyzed'),
  pathForFile: (file) => webUtils.getPathForFile(file),

  subsStatus: () => ipcRenderer.invoke('subs:status'),
  downloadModel: (id) => ipcRenderer.invoke('subs:download', id),
  transcribe: (opts) => ipcRenderer.invoke('subs:transcribe', opts),
  cancelTranscribe: (mediaPath) => ipcRenderer.invoke('subs:cancel', mediaPath),
  onSubsProgress: on('subs:progress'),
  saveSrt: (text, name) => ipcRenderer.invoke('subs:save-srt', { text, name }),

  openProject: (file) => ipcRenderer.invoke('project:open', file),
  saveProject: (project, file, saveAs) => ipcRenderer.invoke('project:save', { project, file, saveAs }),
  autosave: (project) => ipcRenderer.invoke('project:autosave', project),
  recover: () => ipcRenderer.invoke('project:recover'),
  clearAutosave: () => ipcRenderer.invoke('project:clear-autosave'),
  recentProjects: () => ipcRenderer.invoke('project:recent'),
  pendingOpen: () => ipcRenderer.invoke('project:pending-open'),
  setDirty: (v) => ipcRenderer.send('project:dirty', v),
  onOpenFile: on('project:open-file'),
  onSaveAndClose: on('app:save-and-close'),
  closeNow: () => ipcRenderer.send('app:close-now'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),

  pickExportPath: (name, audioOnly) => ipcRenderer.invoke('export:pick', { name, audioOnly }),
  startExport: (job) => ipcRenderer.invoke('export:start', job),
  cancelExport: () => ipcRenderer.invoke('export:cancel'),
  onExportProgress: on('export:progress'),
  showInFolder: (file) => ipcRenderer.invoke('shell:show', file),

  testMode: process.argv.includes('--crimson-test'),
  version: () => ipcRenderer.invoke('app:version'),
  onUpdateReady: on('app:update-ready'),
  installUpdate: () => ipcRenderer.invoke('app:install-update'),
});
