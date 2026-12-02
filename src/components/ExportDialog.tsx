import { useEffect, useState } from 'react';
import Dialog from './Dialog';
import { useStore, getState } from '../store';
import { bridge } from '../lib/bridge';
import type { ExportOptions } from '../lib/bridge';
import { projectDuration } from '../model/ops';
import { shortTime } from '../lib/format';
import { projectPages } from '../lib/captions';
import { prepareExport } from '../lib/exportPrep';
import { runExportJob } from '../actions';

interface Preset {
  id: string;
  label: string;
  sub: string;
  w?: number;
  h?: number;
}
const PRESETS: Preset[] = [
  { id: 'project', label: 'Match project', sub: 'Same size as the timeline' },
  { id: 'yt1080', label: 'YouTube 1080p', sub: '1920×1080', w: 1920, h: 1080 },
  { id: 'yt1440', label: 'YouTube 1440p', sub: '2560×1440', w: 2560, h: 1440 },
  { id: 'yt4k', label: 'YouTube 4K', sub: '3840×2160', w: 3840, h: 2160 },
  { id: 'short', label: 'Shorts / TikTok / Reels', sub: '1080×1920', w: 1080, h: 1920 },
  { id: 'square', label: 'Square', sub: '1080×1080', w: 1080, h: 1080 },
];

export default function ExportDialog() {
  const project = useStore((s) => s.project);
  const inPoint = useStore((s) => s.inPoint);
  const outPoint = useStore((s) => s.outPoint);
  const set = useStore((s) => s.set);
  const duration = projectDuration(project);
  const [preset, setPreset] = useState('project');
  const [range, setRange] = useState<'all' | 'inout'>('all');
  const [audioOnly, setAudioOnly] = useState(false);
  const [opts, setOpts] = useState<ExportOptions>({ codec: 'h264', encoder: 'gpu', quality: 'high' });
  const [useBitrate, setUseBitrate] = useState(false);
  const [bitrate, setBitrate] = useState(16000);
  const exportState = useStore((s) => s.exportState);
  const running = exportState.running;
  const progress = exportState.fraction;
  const message = exportState.message;
  const done = exportState.done;
  const hasCaptions = !!project.captions?.enabled && projectPages(project).length > 0;
  const [burnCaptions, setBurnCaptions] = useState(true);
  const hasInOut = inPoint != null || outPoint != null;

  // a finished export is shown once; opening the window again starts fresh
  useEffect(() => () => {
    if (!getState().exportState.running) getState().set('exportState', { running: false, fraction: 0, message: '', done: null });
  }, []);

  const start = range === 'inout' && hasInOut ? Math.max(0, inPoint ?? 0) : 0;
  const end = range === 'inout' && hasInOut ? Math.min(duration, outPoint ?? duration) : duration;

  const run = async () => {
    if (end - start <= 0) {
      getState().toast('Nothing to export: the timeline is empty', 'error');
      return;
    }
    const out = await bridge().pickExportPath(project.name || 'Untitled', audioOnly);
    if (!out) return;
    const p = PRESETS.find((x) => x.id === preset)!;
    const proj = p.w && p.h ? { ...project, width: p.w, height: p.h } : project;
    const prep = prepareExport(proj);
    runExportJob({
      project: prep.project,
      masks: prep.masks,
      outFile: out,
      range: [start, end],
      audioOnly,
      captions: proj.captions?.enabled && burnCaptions ? { pages: projectPages(proj), style: proj.captions.style } : undefined,
      opts: { ...opts, bitrate: useBitrate ? bitrate : undefined },
    });
  };

  const footer = running ? (
    <>
      <span className="left">{message} · {Math.round(progress * 100)}%</span>
      <button onClick={() => bridge().cancelExport()}>Cancel</button>
      <button onClick={() => set('dialog', null)}>Keep editing</button>
    </>
  ) : done ? (
    <>
      <span className="left">Saved {done.split(/[\\/]/).pop()}</span>
      <button onClick={() => bridge().showInFolder(done)}>Show in folder</button>
      <button className="primary" onClick={() => set('dialog', null)}>Done</button>
    </>
  ) : (
    <>
      <span className="left">{shortTime(end - start)} to export</span>
      <button onClick={() => set('dialog', null)}>Close</button>
      <button className="primary" onClick={run}>Export…</button>
    </>
  );

  return (
    <Dialog title="Export" footer={footer} wide>
      <fieldset disabled={running} style={{ border: 'none', padding: 0, margin: 0 }}>
        {!audioOnly && (
          <div className="preset-grid">
            {PRESETS.map((p) => (
              <button key={p.id} className={preset === p.id ? 'active' : ''} onClick={() => setPreset(p.id)}>
                {p.label}
                <small>{p.id === 'project' ? `${project.width}×${project.height}` : p.sub}</small>
              </button>
            ))}
          </div>
        )}
        <div className="row" style={{ marginBottom: 12 }}>
          <div className="field">
            <label><span>Range</span></label>
            <div className="seg">
              <button className={range === 'all' ? 'active' : ''} onClick={() => setRange('all')}>Whole timeline</button>
              <button className={range === 'inout' ? 'active' : ''} disabled={!hasInOut} onClick={() => setRange('inout')}>In to out</button>
            </div>
          </div>
          <div className="field">
            <label><span>Output</span></label>
            <div className="seg">
              <button className={!audioOnly ? 'active' : ''} onClick={() => setAudioOnly(false)}>Video</button>
              <button className={audioOnly ? 'active' : ''} onClick={() => setAudioOnly(true)}>Audio only</button>
            </div>
          </div>
        </div>
        {!audioOnly && (
          <>
            <div className="row">
              <div className="field">
                <label><span>Codec</span></label>
                <select style={{ width: '100%' }} value={opts.codec} onChange={(e) => setOpts({ ...opts, codec: e.target.value as ExportOptions['codec'] })}>
                  <option value="h264">H.264 (plays everywhere)</option>
                  <option value="h265">H.265 (smaller files)</option>
                </select>
              </div>
              <div className="field">
                <label><span>Encoder</span></label>
                <select style={{ width: '100%' }} value={opts.encoder} onChange={(e) => setOpts({ ...opts, encoder: e.target.value as ExportOptions['encoder'] })}>
                  <option value="gpu">GPU (NVIDIA, fast)</option>
                  <option value="cpu">CPU (works on any PC)</option>
                </select>
              </div>
            </div>
            <div className="field">
              <label><span>Sharpen (helps soft or fuzzy footage)</span></label>
              <div className="seg">
                {(['off', 'light', 'strong'] as const).map((v) => (
                  <button key={v} className={(opts.sharpen ?? 'off') === v ? 'active' : ''} onClick={() => setOpts({ ...opts, sharpen: v })}>{v === 'off' ? 'Off' : v === 'light' ? 'Light' : 'Strong'}</button>
                ))}
              </div>
            </div>
            <div className="row">
              <div className="field">
                <label><span>Quality</span></label>
                <select style={{ width: '100%' }} value={opts.quality} disabled={useBitrate} onChange={(e) => setOpts({ ...opts, quality: e.target.value as ExportOptions['quality'] })}>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="small">Small file</option>
                </select>
              </div>
              <div className="field">
                <label>
                  <span><input type="checkbox" checked={useBitrate} onChange={(e) => setUseBitrate(e.target.checked)} /> Set bitrate</span>
                  <span>{useBitrate ? `${(bitrate / 1000).toFixed(0)} Mbps` : ''}</span>
                </label>
                <input type="range" min={2000} max={80000} step={1000} value={bitrate} disabled={!useBitrate} onChange={(e) => setBitrate(Number(e.target.value))} />
              </div>
            </div>
            {hasCaptions && (
              <div className="field">
                <label><span><input type="checkbox" checked={burnCaptions} onChange={(e) => setBurnCaptions(e.target.checked)} /> Burn subtitles into the video</span></label>
              </div>
            )}
            <div className="hint">If the GPU encoder is not available, Crimson Editor switches to the CPU automatically.</div>
          </>
        )}
      </fieldset>
      {(running || done) && (
        <div className="progress" style={{ marginTop: 14 }}>
          <div style={{ width: `${Math.round((done ? 1 : progress) * 100)}%` }} />
        </div>
      )}
    </Dialog>
  );
}
