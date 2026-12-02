import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import { engine } from '../lib/playback';
import { timecode } from '../lib/format';
import { projectDuration } from '../model/ops';
import { jumpToEdit, stepFrames } from '../actions';
import { findClip, findMedia, findTrack } from '../model/ops';
import { clipEnd } from '../model/types';
import { resolveClip, setValueAt } from '../model/anim';
import { effectBox, layerSize } from '../lib/compose';
import { textBox } from '../lib/text';
import { getState } from '../store';

/**
 * Drag the selected clip or blur box around the preview; the corner handle resizes it.
 * With keyframes on, each drag sets a keyframe at the playhead.
 */
function TransformBox({ frame }: { frame: { w: number; h: number } }) {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const t = useStore((s) => s.playhead);
  if (selection.length !== 1) return null;
  const c0 = findClip(project, selection[0]);
  if (!c0 || t < c0.start || t > clipEnd(c0) || findTrack(project, c0.trackId)?.kind !== 'video') return null;
  const c = resolveClip(c0, t);
  const W = project.width;
  const H = project.height;
  let box: { x: number; y: number; w: number; h: number };
  if (c.effect) box = effectBox(c, W, H, 1);
  else if (c.text) box = textBox(c, W, H);
  else {
    const m = findMedia(project, c.mediaId);
    if (!m || !m.width || !m.height) return null;
    const { w, h } = layerSize(c.frame === 'blur' ? { ...c, frame: 'fit' } : c, m.width, m.height, W, H);
    box = { x: W / 2 + c.x * W - w / 2, y: H / 2 + c.y * H - h / 2, w, h };
  }
  const drag = (e: React.PointerEvent, mode: 'move' | 'size') => {
    e.stopPropagation();
    e.preventDefault();
    const sx = e.clientX;
    const sy = e.clientY;
    const start = { x: c.x, y: c.y, scale: c.scale, w: c.effect?.w ?? 0, h: c.effect?.h ?? 0 };
    getState().beginGesture();
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / frame.w; // fraction of frame width
      const dy = (ev.clientY - sy) / frame.h;
      getState().gestureEdit((p) => {
        const clip = findClip(p, c0.id);
        if (!clip) return;
        if (mode === 'move') {
          setValueAt(clip, 'x', t, Math.round((start.x + dx) * 1000) / 1000);
          setValueAt(clip, 'y', t, Math.round((start.y + dy) * 1000) / 1000);
        } else if (clip.text) {
          const grow = (box.w / W + dx * 2) / (box.w / W);
          setValueAt(clip, 'scale', t, Math.min(6, Math.max(0.1, Math.round(start.scale * grow * 1000) / 1000)));
        } else if (clip.effect) {
          clip.effect.w = Math.min(1, Math.max(0.02, start.w + dx * 2));
          clip.effect.h = Math.min(1, Math.max(0.02, start.h + dy * 2));
        } else {
          const grow = (box.w / W + dx * 2) / (box.w / W);
          setValueAt(clip, 'scale', t, Math.min(4, Math.max(0.05, Math.round(start.scale * grow * 1000) / 1000)));
        }
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      getState().endGesture(true);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div
      className={`preview-box${c.effect?.shape === 'ellipse' ? ' ellipse' : ''}`}
      style={{ left: `${(box.x / W) * 100}%`, top: `${(box.y / H) * 100}%`, width: `${(box.w / W) * 100}%`, height: `${(box.h / H) * 100}%` }}
      title="Drag to move. Drag the corner to resize."
      onPointerDown={(e) => drag(e, 'move')}
    >
      <div className="grip" onPointerDown={(e) => drag(e, 'size')} />
    </div>
  );
}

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
          <TransformBox frame={box} />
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
