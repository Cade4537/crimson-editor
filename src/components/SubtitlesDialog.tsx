import { useEffect, useMemo, useState } from 'react';
import Dialog from './Dialog';
import { Slider } from './Inspector';
import { useStore, getState } from '../store';
import { bridge } from '../lib/bridge';
import type { SpeechModel, SubsProgress } from '../lib/bridge';
import type { CaptionStyle, Project } from '../model/types';
import { STYLE_PRESETS, defaultCaptions, editPageText, projectPages, toSrt } from '../lib/captions';
import type { CaptionPage } from '../lib/captions';
import { findMedia } from '../model/ops';
import { timecode } from '../lib/format';

const LANGUAGES = [
  ['auto', 'Detect automatically'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'],
  ['pt', 'Portuguese'], ['nl', 'Dutch'], ['pl', 'Polish'], ['ru', 'Russian'], ['ja', 'Japanese'], ['ko', 'Korean'], ['zh', 'Chinese'],
];

function Line({ page, fps, onSeek }: { page: CaptionPage; fps: number; onSeek: (t: number) => void }) {
  const [editing, setEditing] = useState(false);
  const text = page.words.map((w) => w.w).join(' ');
  return (
    <div className="cap-line">
      <button className="ghost cap-time" onClick={() => onSeek(page.start)}>{timecode(page.start, fps)}</button>
      {editing ? (
        <input
          type="text"
          autoFocus
          defaultValue={text}
          onBlur={(e) => {
            setEditing(false);
            const v = e.target.value.trim();
            if (v && v !== text) getState().edit((p) => editPageText(p, page, v));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setEditing(false);
            e.stopPropagation();
          }}
        />
      ) : (
        <span className="cap-text" title="Click to edit" onClick={() => setEditing(true)}>{text}</span>
      )}
    </div>
  );
}

export default function SubtitlesDialog() {
  const project = useStore((s) => s.project);
  const edit = useStore((s) => s.edit);
  const set = useStore((s) => s.set);
  const audioTracks = project.tracks.filter((t) => t.kind === 'audio' && project.clips.some((c) => c.trackId === t.id));
  const [trackId, setTrackId] = useState(project.captions?.trackId ?? audioTracks[0]?.id ?? '');
  const [models, setModels] = useState<SpeechModel[]>([]);
  const [engine, setEngine] = useState(true);
  const [model, setModel] = useState('base.en');
  const [language, setLanguage] = useState('auto');
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const cap = project.captions;
  const pages = useMemo(() => projectPages(project), [project]);

  const refresh = () => bridge().subsStatus().then((s) => { setEngine(s.engine); setModels(s.models); });
  useEffect(() => {
    refresh();
    bridge().getSettings().then((s) => { if (typeof s.speechModel === 'string') setModel(s.speechModel); });
    return bridge().onSubsProgress((p: SubsProgress) => setProgress(p.fraction));
  }, []);

  const mediaOnTrack = (p: Project) => [...new Set(p.clips.filter((c) => c.trackId === trackId).map((c) => c.mediaId))]
    .map((id) => findMedia(p, id))
    .filter((m): m is NonNullable<typeof m> => !!m && m.hasAudio && !m.missing);

  const generate = async (redo: boolean) => {
    const chosen = models.find((m) => m.id === model);
    bridge().setSettings({ speechModel: model });
    try {
      if (chosen && !chosen.downloaded) {
        setBusy(`Downloading the speech model (${chosen.sizeMB} MB, one time only)`);
        setProgress(0);
        await bridge().downloadModel(model);
        await refresh();
      }
      const todo = mediaOnTrack(getState().project).filter((m) => redo || getState().project.transcripts?.[m.id]?.model !== model);
      for (let i = 0; i < todo.length; i++) {
        const m = todo[i];
        setBusy(`Listening to ${m.name}${todo.length > 1 ? ` (${i + 1} of ${todo.length})` : ''}`);
        setProgress(0);
        const tr = await bridge().transcribe({ mediaPath: m.path, model, language: chosen?.english ? 'en' : language });
        getState().edit((p) => {
          p.transcripts = { ...(p.transcripts ?? {}), [m.id]: tr };
        });
      }
      getState().edit((p) => {
        p.captions = p.captions ?? defaultCaptions(trackId);
        p.captions.trackId = trackId;
        p.captions.enabled = true;
      });
      const count = projectPages(getState().project).length;
      getState().toast(count ? `Subtitles ready: ${count} lines` : 'No speech found on that track', count ? 'success' : 'info');
    } catch (e) {
      const msg = (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      if (!/cancel/i.test(msg)) getState().toast(`Subtitles failed: ${msg}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  const cancel = () => {
    for (const m of mediaOnTrack(getState().project)) bridge().cancelTranscribe(m.path);
  };

  const setStyle = (fn: (s: CaptionStyle) => void) => (p: Project) => {
    if (p.captions) fn(p.captions.style);
  };

  const footer = busy ? (
    <>
      <span className="left">{busy} · {Math.round(progress * 100)}%</span>
      <button onClick={cancel}>Cancel</button>
    </>
  ) : (
    <>
      {pages.length > 0 && (
        <button className="left-btn" onClick={() => bridge().saveSrt(toSrt(pages, cap!.style), project.name || 'Untitled')}>Save .srt file</button>
      )}
      <span className="left" />
      <button onClick={() => set('dialog', null)}>Close</button>
      <button className="primary" disabled={!trackId || !engine} onClick={() => generate(false)}>{cap?.trackId === trackId && pages.length ? 'Update subtitles' : 'Generate subtitles'}</button>
    </>
  );

  return (
    <Dialog title="Subtitles" footer={footer} wide onClose={busy ? () => {} : undefined}>
      {!engine && <div className="hint" style={{ color: 'var(--danger)', marginBottom: 10 }}>The subtitle engine is missing from this install. Reinstall Crimson Editor to fix it.</div>}
      {!audioTracks.length ? (
        <div className="hint">Add a clip with speech to the timeline first.</div>
      ) : (
        <div className="subs-grid">
          <div>
            <fieldset disabled={!!busy} style={{ border: 'none', padding: 0, margin: 0 }}>
              <div className="hint" style={{ marginBottom: 10 }}>Speech is turned into text on this PC, free with no limits. Subtitles follow your edits, including trims and dead space removal.</div>
              <div className="row">
                <div className="field">
                  <label><span>Listen to</span></label>
                  <select style={{ width: '100%' }} value={trackId} onChange={(e) => setTrackId(e.target.value)}>
                    {audioTracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label><span>Quality</span></label>
                  <select style={{ width: '100%' }} value={model} onChange={(e) => setModel(e.target.value)}>
                    {models.map((m) => <option key={m.id} value={m.id}>{m.label}{m.downloaded ? '' : ` (${m.sizeMB} MB download)`}</option>)}
                  </select>
                </div>
              </div>
              {models.find((m) => m.id === model && !m.english) && (
                <div className="field">
                  <label><span>Language</span></label>
                  <select style={{ width: '100%' }} value={language} onChange={(e) => setLanguage(e.target.value)}>
                    {LANGUAGES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                  </select>
                </div>
              )}
              {cap && pages.length > 0 && (
                <button style={{ marginBottom: 12 }} onClick={() => generate(true)}>Listen again from scratch</button>
              )}
            </fieldset>

            {cap && (
              <>
                <div className="section">Style</div>
                <div className="field">
                  <label><span><input type="checkbox" checked={cap.enabled} onChange={(e) => edit((p) => { if (p.captions) p.captions.enabled = e.target.checked; })} /> Show subtitles</span></label>
                </div>
                <div className="seg" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
                  {STYLE_PRESETS.map((s) => (
                    <button key={s.name} onClick={() => edit(setStyle((st) => Object.assign(st, s.style)))}>{s.name}</button>
                  ))}
                </div>
                <div className="row">
                  <Slider label="Size" value={cap.style.size} min={0.02} max={0.12} step={0.001} format={(v) => `${Math.round(v * 1000) / 10}%`} onChange={(p, v) => setStyle((s) => (s.size = v))(p)} />
                  <Slider label="Height on screen" value={cap.style.y} min={0.05} max={0.95} step={0.005} format={(v) => `${Math.round(v * 100)}%`} onChange={(p, v) => setStyle((s) => (s.y = v))(p)} />
                </div>
                <div className="row">
                  <Slider label="Words at a time" value={cap.style.maxWords} min={1} max={10} step={1} onChange={(p, v) => setStyle((s) => (s.maxWords = v))(p)} />
                  <Slider label="Outline" value={cap.style.outlineWidth} min={0} max={0.25} step={0.005} format={(v) => `${Math.round(v * 100)}%`} onChange={(p, v) => setStyle((s) => (s.outlineWidth = v))(p)} />
                </div>
                <div className="row" style={{ marginBottom: 10 }}>
                  <label className="color"><input type="color" value={cap.style.color} onChange={(e) => edit(setStyle((s) => (s.color = e.target.value)))} /> Text</label>
                  <label className="color"><input type="color" value={cap.style.highlight} onChange={(e) => edit(setStyle((s) => (s.highlight = e.target.value)))} /> Highlight</label>
                  <label className="color"><input type="color" value={cap.style.outline} onChange={(e) => edit(setStyle((s) => (s.outline = e.target.value)))} /> Outline</label>
                </div>
                <div className="row">
                  <label className="color"><input type="checkbox" checked={cap.style.karaoke} onChange={(e) => edit(setStyle((s) => (s.karaoke = e.target.checked)))} /> Highlight spoken word</label>
                  <label className="color"><input type="checkbox" checked={cap.style.uppercase} onChange={(e) => edit(setStyle((s) => (s.uppercase = e.target.checked)))} /> All caps</label>
                  <label className="color"><input type="checkbox" checked={cap.style.box} onChange={(e) => edit(setStyle((s) => (s.box = e.target.checked)))} /> Background box</label>
                </div>
              </>
            )}
          </div>
          <div className="cap-list">
            {pages.length ? (
              pages.map((pg, i) => <Line key={`${i}-${pg.start}`} page={pg} fps={project.fps} onSeek={(t) => getState().setPlayhead(t)} />)
            ) : (
              <div className="empty">Generated lines show up here. Click a line to fix a word.</div>
            )}
          </div>
        </div>
      )}
      {busy && <div className="progress" style={{ marginTop: 14 }}><div style={{ width: `${Math.round(progress * 100)}%` }} /></div>}
    </Dialog>
  );
}
