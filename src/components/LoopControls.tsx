import type { Clip, LoopAnim, Project } from '../model/types';
import { useStore } from '../store';
import { LOOP_KINDS } from '../lib/loop';

/** Looping animation for any picture or text clip: bounce, pulse, wiggle and so on. */
export function LoopControls({ clip, targets }: { clip: Clip; targets: string[] }) {
  const edit = useStore((s) => s.edit);
  const gesture = useStore((s) => s.gestureEdit);
  const begin = useStore((s) => s.beginGesture);
  const end = useStore((s) => s.endGesture);
  const ids = new Set(targets.length ? targets : [clip.id]);
  const setLoop = (fn: (l: LoopAnim | undefined) => LoopAnim | undefined, live = false) => {
    const apply = (p: Project) => {
      for (const c of p.clips) {
        if (!ids.has(c.id)) continue;
        const next = fn(c.loop);
        if (next) c.loop = next;
        else delete c.loop;
      }
    };
    if (live) gesture(apply);
    else edit(apply);
  };
  const lp = clip.loop;
  return (
    <>
      <div className="section">Loop animation</div>
      <div className="field">
        <div className="seg wrap">
          <button className={!lp ? 'active' : ''} onClick={() => setLoop(() => undefined)}>None</button>
          {LOOP_KINDS.map((k) => (
            <button key={k.id} className={lp?.kind === k.id ? 'active' : ''} onClick={() => setLoop((l) => ({ kind: k.id, speed: l?.speed ?? (k.id === 'spin' ? 0.5 : 1), amount: l?.amount ?? 0.5 }))}>
              {k.label}
            </button>
          ))}
        </div>
      </div>
      {lp && (
        <div className="row">
          <label className="slider" style={{ flex: 1 }}>
            <span>Speed {lp.speed.toFixed(2)}x</span>
            <input type="range" min={0.1} max={4} step={0.05} value={lp.speed}
              onPointerDown={begin} onPointerUp={() => end(true)}
              onChange={(e) => setLoop((l) => l && { ...l, speed: Number(e.target.value) }, true)} />
          </label>
          {lp.kind !== 'spin' && (
            <label className="slider" style={{ flex: 1 }}>
              <span>Amount {Math.round(lp.amount * 100)}%</span>
              <input type="range" min={0.05} max={1} step={0.05} value={lp.amount}
                onPointerDown={begin} onPointerUp={() => end(true)}
                onChange={(e) => setLoop((l) => l && { ...l, amount: Number(e.target.value) }, true)} />
            </label>
          )}
        </div>
      )}
    </>
  );
}
