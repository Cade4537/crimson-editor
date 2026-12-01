import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { engine } from '../lib/playback';
import { timecode } from '../lib/format';
import { projectDuration } from '../model/ops';
import { jumpToEdit, stepFrames } from '../actions';

/** Areas where TikTok, Shorts and Reels buttons and captions sit on a 9:16 video. */
function SafeArea() {
  return (
    <div className="safe-area">
      <div className="zone" style={{ left: 0, right: 0, top: 0, height: '9%' }} />
      <div className="label" style={{ left: 4, top: 4 }}>Top bar</div>
      <div className="zone" style={{ right: 0, width: '15%', top: '38%', height: '42%' }} />
      <div className="label" style={{ right: 4, top: '38%' }}>Buttons</div>
      <div className="zone" style={{ left: 0, right: 0, bottom: 0, height: '20%' }} />
      <div className="label" style={{ left: 4, bottom: '20%' }}>Caption and username</div>
    </div>
  );
}

export default function Preview() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const width = useStore((s) => s.project.width);
  const height = useStore((s) => s.project.height);
  const fps = useStore((s) => s.project.fps);
  const playhead = useStore((s) => s.playhead);
  const playing = useStore((s) => s.playing);
  const empty = useStore((s) => s.project.clips.length === 0);
  const duration = useStore((s) => projectDuration(s.project));
  const previewScale = useStore((s) => s.previewScale);
  const safeArea = useStore((s) => s.safeArea);
  const useProxies = useStore((s) => s.useProxies);
  const hasProxies = useStore((s) => s.project.media.some((m) => m.proxy));
  const set = useStore((s) => s.set);
  const [box, setBox] = useState({ w: 0, h: 0 });

  useEffect(() => {
    if (canvasRef.current) engine.attach(canvasRef.current);
    return () => engine.detach();
  }, []);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const aw = r.width - 20;
      const ah = r.height - 20;
      const k = Math.min(aw / width, ah / height);
      setBox({ w: Math.max(10, width * k), h: Math.max(10, height * k) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [width, height]);

  return (
    <div className="preview">
      <div className="preview-stage" ref={stageRef}>
        <div className="preview-frame" style={{ width: box.w, height: box.h }}>
          <canvas ref={canvasRef} />
          {safeArea && <SafeArea />}
        </div>
        {empty && <div className="preview-empty">Add clips to the timeline to see them here</div>}
      </div>
      <div className="transport">
        <span className="timecode">{timecode(playhead, fps)}</span>
        <span className="timecode dim">/ {timecode(duration, fps)}</span>
        <span className="spacer" />
        <button className="icon ghost" title="Previous edit (Up)" onClick={() => jumpToEdit(-1)}>⏮</button>
        <button className="icon ghost" title="Back one frame (Left)" onClick={() => stepFrames(-1)}>◀|</button>
        <button className="icon primary" title="Play / pause (Space)" onClick={() => engine.toggle()} style={{ minWidth: 44 }}>
          {playing ? '❚❚' : '▶'}
        </button>
        <button className="icon ghost" title="Forward one frame (Right)" onClick={() => stepFrames(1)}>|▶</button>
        <button className="icon ghost" title="Next edit (Down)" onClick={() => jumpToEdit(1)}>⏭</button>
        <span className="spacer" />
        <button className={`icon${safeArea ? ' active' : ''}`} title="Show where app buttons cover a vertical video" onClick={() => set('safeArea', !safeArea)}>
          Safe area
        </button>
        {hasProxies && (
          <button className={`icon${useProxies ? ' active' : ''}`} title="Play long videos from their fast seeking preview copies. Exports always use the originals." onClick={() => set('useProxies', !useProxies)}>
            Fast seek
          </button>
        )}
        <select value={previewScale} title="Preview quality" onChange={(e) => set('previewScale', Number(e.target.value) as 1 | 0.5 | 0.25)}>
          <option value={1}>Full</option>
          <option value={0.5}>Half</option>
          <option value={0.25}>Quarter</option>
        </select>
        <span className="hint">{width}×{height} · {fps} fps</span>
      </div>
    </div>
  );
}
