import { useRef } from 'react';
import { useStore, getState } from '../store';
import type { Clip, SpeedPoint } from '../model/types';
import { clipDuration } from '../model/types';
import { setClipSpeed } from '../model/ops';
import { freezeFrame, reverseClip, stabilizeClip } from '../actions';

export const RAMP_PRESETS: { name: string; ramp: SpeedPoint[] }[] = [
  { name: 'Montage', ramp: [{ u: 0, v: 2 }, { u: 0.3, v: 2 }, { u: 0.45, v: 0.5 }, { u: 0.55, v: 0.5 }, { u: 0.7, v: 2 }, { u: 1, v: 2 }] },
  { name: 'Hero', ramp: [{ u: 0, v: 1.5 }, { u: 0.35, v: 1.5 }, { u: 0.45, v: 0.25 }, { u: 0.65, v: 0.25 }, { u: 0.75, v: 1.5 }, { u: 1, v: 1.5 }] },
  { name: 'Bullet', ramp: [{ u: 0, v: 1 }, { u: 0.3, v: 1 }, { u: 0.4, v: 0.1 }, { u: 0.7, v: 0.1 }, { u: 0.8, v: 1 }, { u: 1, v: 1 }] },
  { name: 'Flash in', ramp: [{ u: 0, v: 4 }, { u: 0.35, v: 1 }, { u: 1, v: 1 }] },
  { name: 'Flash out', ramp: [{ u: 0, v: 1 }, { u: 0.65, v: 1 }, { u: 1, v: 4 }] },
];

const W = 260;
const H = 90;
const RANGE = 3; // log2 range: 1/8x to 8x
const yOf = (v: number) => H / 2 - (Math.log2(v) / RANGE) * (H / 2 - 6);
const vOf = (y: number) => Math.pow(2, ((H / 2 - y) / (H / 2 - 6)) * RANGE);

/** Drag points to shape a speed ramp. Double click adds a point, right click removes one. */
function SpeedCurve({ ramp, apply }: { ramp: SpeedPoint[]; apply: (r: SpeedPoint[], live: boolean) => void }) {
  const ref = useRef<SVGSVGElement>(null);
  const pos = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect();
    return { u: (e.clientX - r.left) / r.width, y: ((e.clientY - r.top) / r.height) * H };
  };
  const drag = (i: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    getState().beginGesture();
    const move = (ev: PointerEvent) => {
      const { u, y } = pos(ev);
      const next = ramp.map((p) => ({ ...p }));
      const lo = i === 0 ? 0 : next[i - 1].u + 0.02;
      const hi = i === next.length - 1 ? 1 : next[i + 1].u - 0.02;
      next[i] = { u: i === 0 ? 0 : i === next.length - 1 ? 1 : Math.min(hi, Math.max(lo, u)), v: Math.round(Math.min(8, Math.max(0.125, vOf(y))) * 100) / 100 };
      apply(next, true);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      getState().endGesture(true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const path = ramp.map((p, i) => `${i ? 'L' : 'M'}${p.u * W},${yOf(p.v)}`).join(' ');
  return (
    <svg
      ref={ref}
      className="speed-curve"
      viewBox={`0 0 ${W} ${H}`}
      onDoubleClick={(e) => {
        const { u, y } = pos(e);
        const next = [...ramp, { u, v: Math.min(8, Math.max(0.125, vOf(y))) }].sort((a, b) => a.u - b.u);
        apply(next, false);
      }}
    >
      <line x1={0} x2={W} y1={yOf(1)} y2={yOf(1)} className="one" />
      <text x={4} y={yOf(1) - 3}>1×</text>
      <text x={4} y={10}>8×</text>
      <text x={4} y={H - 3}>⅛×</text>
      <path d={path} />
      {ramp.map((p, i) => (
        <circle
          key={i}
          cx={p.u * W}
          cy={yOf(p.v)}
          r={5}
          onPointerDown={drag(i)}
          onContextMenu={(e) => {
            e.preventDefault();
            if (i > 0 && i < ramp.length - 1) apply(ramp.filter((_, j) => j !== i), false);
          }}
        >
          <title>{p.v.toFixed(2)}×</title>
        </circle>
      ))}
    </svg>
  );
}

export default function SpeedControls({ clip }: { clip: Clip }) {
  const selection = useStore((s) => s.selection);
  const edit = useStore((s) => s.edit);
  const ramp = clip.ramp && clip.ramp.length >= 2 ? clip.ramp : null;
  const speed = clip.speed ?? 1;
  const setSpeed = (v: number) => edit((p) => setClipSpeed(p, selection, v));
  const applyRamp = (r: SpeedPoint[], live: boolean) => {
    if (live) getState().gestureEdit((p) => setClipSpeed(p, selection, 1, r));
    else edit((p) => setClipSpeed(p, selection, 1, r));
  };
  return (
    <>
      <div className="section">Speed</div>
      <div className="seg" style={{ marginBottom: 8 }}>
        {[0.25, 0.5, 1, 1.5, 2, 4].map((v) => (
          <button key={v} className={!ramp && Math.abs(speed - v) < 1e-3 ? 'active' : ''} onClick={() => setSpeed(v)}>{v}×</button>
        ))}
      </div>
      {!ramp && (
        <div className="field">
          <label><span>Speed</span><span>{speed.toFixed(2)}×</span></label>
          <input type="range" min={-3} max={3} step={0.01} value={Math.log2(speed)}
            onPointerDown={() => getState().beginGesture()}
            onPointerUp={() => getState().endGesture(true)}
            onChange={(e) => {
              const v = Math.round(Math.pow(2, Number(e.target.value)) * 100) / 100;
              if (getState().gestureBase) getState().gestureEdit((p) => setClipSpeed(p, selection, v));
              else setSpeed(v);
            }} />
        </div>
      )}
      <div className="field">
        <label><span>Speed ramp</span><span>{clipDuration(clip).toFixed(2)}s long</span></label>
        <div className="seg" style={{ flexWrap: 'wrap' }}>
          <button className={!ramp ? 'active' : ''} onClick={() => setSpeed(ramp ? 1 : speed)}>None</button>
          {RAMP_PRESETS.map((r) => (
            <button key={r.name} className={ramp && JSON.stringify(ramp) === JSON.stringify(r.ramp) ? 'active' : ''} onClick={() => applyRamp(r.ramp, false)}>{r.name}</button>
          ))}
        </div>
      </div>
      {ramp && (
        <>
          <SpeedCurve ramp={ramp} apply={applyRamp} />
          <div className="hint" style={{ marginBottom: 10 }}>Drag points to shape the ramp. Double click adds a point, right click removes one. Speed ramps mute the clip's sound.</div>
        </>
      )}
      <div className="row" style={{ marginBottom: 12 }}>
        <button title="Play this clip backwards (Ctrl+R). Press again to undo." className={clip.reversedFrom ? 'active' : ''} onClick={reverseClip}>⟲ Reverse</button>
        <button title="Hold the frame at the playhead for 2 seconds (Shift+F)" onClick={() => freezeFrame()}>❄ Freeze frame</button>
      </div>
      <div className="field">
        <label><span>Stabilize (shaky handheld or drone footage)</span></label>
        <div className="seg">
          {([['Off', null], ['Light', 0.25], ['Medium', 0.5], ['Strong', 0.9]] as const).map(([name, v]) => (
            <button key={name} className={(clip.stabilizedFrom?.strength ?? null) === v ? 'active' : ''} onClick={() => stabilizeClip(v)}>{name}</button>
          ))}
        </div>
      </div>
    </>
  );
}
