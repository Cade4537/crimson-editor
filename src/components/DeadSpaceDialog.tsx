import { useEffect, useMemo, useState } from 'react';
import Dialog from './Dialog';
import { useStore, getState } from '../store';
import { findDeadSpace, removeDeadSpace } from '../actions';
import { mergeRanges } from '../model/ops';

export default function DeadSpaceDialog() {
  const project = useStore((s) => s.project);
  const set = useStore((s) => s.set);
  const preview = useStore((s) => s.deadPreview);
  const audioTracks = project.tracks.filter((t) => t.kind === 'audio' && project.clips.some((c) => c.trackId === t.id));
  const [trackId, setTrackId] = useState(audioTracks[0]?.id ?? '');
  const [noiseDb, setNoiseDb] = useState(-35);
  const [minSilence, setMinSilence] = useState(0.6);
  const [padding, setPadding] = useState(0.15);
  const [cutAll, setCutAll] = useState(true);
  const [busy, setBusy] = useState(false);

  // Clear the highlight when the dialog closes.
  useEffect(() => () => getState().set('deadPreview', null), []);

  const total = useMemo(() => (preview ? mergeRanges(preview).reduce((s, [a, b]) => s + (b - a), 0) : 0), [preview]);
  const cutTracks = () => {
    if (cutAll) return project.tracks.filter((t) => !t.locked).map((t) => t.id);
    // just the detection track and the video linked to it
    const ids = new Set([trackId]);
    for (const c of project.clips) {
      if (c.trackId !== trackId || !c.linkId) continue;
      for (const o of project.clips) if (o.linkId === c.linkId) ids.add(o.trackId);
    }
    return [...ids];
  };

  const scan = async () => {
    setBusy(true);
    try {
      const ranges = await findDeadSpace({ noiseDb, minSilence, padding, trackId, cutTracks: cutTracks() });
      set('deadPreview', ranges);
      if (!ranges.length) getState().toast('No dead space found with these settings');
    } catch (e) {
      getState().toast(`Scan failed: ${(e as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const apply = () => {
    if (!preview?.length) return;
    removeDeadSpace(preview, cutTracks());
    set('deadPreview', null);
    set('dialog', null);
  };

  const footer = (
    <>
      <span className="left">{preview ? `${preview.length} sections, ${total.toFixed(1)}s` : ''}</span>
      <button onClick={() => set('dialog', null)}>Close</button>
      <button onClick={scan} disabled={busy || !trackId}>{busy ? 'Scanning…' : preview ? 'Scan again' : 'Scan'}</button>
      <button className="primary" onClick={apply} disabled={!preview?.length || busy}>Remove</button>
    </>
  );

  return (
    <Dialog title="Remove dead space" footer={footer}>
      {!audioTracks.length ? (
        <div className="hint">Add a clip with sound to the timeline first.</div>
      ) : (
        <>
          <div className="hint" style={{ marginBottom: 12 }}>
            Finds quiet sections and highlights them in yellow on the timeline. Nothing is deleted from your files: after removing, drag any clip edge to bring footage back.
          </div>
          <div className="field">
            <label><span>Listen to</span></label>
            <select style={{ width: '100%' }} value={trackId} onChange={(e) => { setTrackId(e.target.value); set('deadPreview', null); }}>
              {audioTracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div className="field">
            <label><span>Quiet below</span><span>{noiseDb} dB</span></label>
            <input type="range" min={-60} max={-15} step={1} value={noiseDb} onChange={(e) => setNoiseDb(Number(e.target.value))} />
          </div>
          <div className="field">
            <label><span>Shortest gap to remove</span><span>{minSilence.toFixed(2)}s</span></label>
            <input type="range" min={0.2} max={5} step={0.05} value={minSilence} onChange={(e) => setMinSilence(Number(e.target.value))} />
          </div>
          <div className="field">
            <label><span>Keep before and after sound</span><span>{padding.toFixed(2)}s</span></label>
            <input type="range" min={0} max={1} step={0.01} value={padding} onChange={(e) => setPadding(Number(e.target.value))} />
          </div>
          <div className="field">
            <label>
              <span><input type="checkbox" checked={cutAll} onChange={(e) => setCutAll(e.target.checked)} /> Cut every unlocked track (keeps music and overlays in sync)</span>
            </label>
          </div>
        </>
      )}
    </Dialog>
  );
}
