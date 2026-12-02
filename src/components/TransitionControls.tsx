import { useStore, getState } from '../store';
import type { Clip, Project } from '../model/types';
import { TRANSITIONS, maxTransition, previousClip } from '../lib/transitions';
import { Slider } from './Inspector';

/** Pick how this clip comes in from the clip before it. */
export default function TransitionControls({ clip, project }: { clip: Clip; project: Project }) {
  const edit = useStore((s) => s.edit);
  const prev = previousClip(project, clip);
  if (!prev) return null;
  const tr = clip.transition;
  const max = Math.min(3, maxTransition(prev, clip));
  const set = (type: string | null) =>
    edit((p) => {
      const c = p.clips.find((x) => x.id === clip.id);
      if (!c) return;
      if (type) c.transition = { type, duration: Math.min(tr?.duration ?? 0.5, max) };
      else delete c.transition;
    });
  const applyAll = () => {
    if (!tr) return;
    let n = 0;
    edit((p) => {
      for (const c of p.clips) {
        if (c.trackId !== clip.trackId || c.effect || !previousClip(p, c)) continue;
        c.transition = { ...tr };
        n++;
      }
    });
    getState().toast(`${tr ? TRANSITIONS.find((x) => x.id === tr.type)?.label : ''} added to ${n} cut${n === 1 ? '' : 's'} on this track`, 'success');
  };
  return (
    <>
      <div className="section">Transition in</div>
      <div className="tr-grid">
        <button className={!tr ? 'active' : ''} onClick={() => set(null)}>Cut</button>
        {TRANSITIONS.map((t) => (
          <button key={t.id} className={tr?.type === t.id ? 'active' : ''} onClick={() => set(t.id)}>{t.label}</button>
        ))}
      </div>
      {tr && (
        <>
          <Slider label="Length" value={Math.min(tr.duration, max)} min={0.1} max={max} step={0.05} format={(v) => `${v.toFixed(2)}s`}
            onChange={(p, v) => {
              const c = p.clips.find((x) => x.id === clip.id);
              if (c?.transition) c.transition.duration = v;
            }} />
          <button style={{ width: '100%', marginBottom: 12 }} onClick={applyAll}>Use on every cut on this track</button>
        </>
      )}
    </>
  );
}
