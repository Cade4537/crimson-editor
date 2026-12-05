import { LoopControls } from './LoopControls';
import type { ReactNode } from 'react';
import { useStore, getState } from '../store';
import type { AnimProp, Clip, Ease, FrameMode, Project } from '../model/types';
import { clipEnd } from '../model/types';
import SpeedControls from './SpeedControls';
import { detectBeatsFor, trackSelected } from '../actions';
import TransitionControls from './TransitionControls';
import LookControls from './LookControls';
import { FONTS } from '../lib/text';
import type { TextAnim, TextSpec } from '../model/types';
import { ANIM_PROPS, isAnimated, keyframeAt, keyframeTimes, setEaseAt, setValueAt, toggleKeyframe, valueAt } from '../model/anim';
import { clipDuration } from '../model/types';
import { findMedia, findTrack, withLinked } from '../model/ops';
import { timecode } from '../lib/format';

/** Slider whose whole drag counts as one undo step. */
export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format?: (v: number) => string;
  onChange: (p: Project, v: number) => void;
  extra?: ReactNode;
}) {
  const { label, value, min, max, step, format, onChange, extra } = props;
  const s = getState();
  return (
    <div className="field">
      <label>
        <span>{label}{extra}</span>
        <span>{format ? format(value) : value}</span>
      </label>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onPointerDown={() => s.beginGesture()}
        onPointerUp={() => getState().endGesture(true)}
        onDoubleClick={() => {}}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (getState().gestureBase) getState().gestureEdit((p) => onChange(p, v));
          else getState().edit((p) => onChange(p, v));
        }}
      />
    </div>
  );
}

/**
 * A slider for a property that can be keyframed. ◆ adds or removes a keyframe at the playhead;
 * once a property has keyframes, moving the slider sets the value at the playhead.
 */
function AnimSlider(props: {
  clip: Clip;
  prop: AnimProp;
  label: string;
  min: number;
  max: number;
  step: number;
  format?: (v: number) => string;
  targets: (p: Project) => Clip[];
}) {
  const { clip, prop, targets } = props;
  const t = useStore((s) => s.playhead);
  const inside = t >= clip.start && t <= clipEnd(clip);
  const animated = !!clip.keyframes?.[prop]?.length;
  const onKf = inside && !!keyframeAt(clip, prop, t);
  const value = valueAt(clip, prop, inside ? t : clip.start);
  const times = (clip.keyframes?.[prop] ?? []).map((k) => clip.start + (k.t - clip.in));
  const jump = (dir: 1 | -1) => {
    const next = dir > 0 ? times.find((x) => x > t + 1e-3) : [...times].reverse().find((x) => x < t - 1e-3);
    if (next != null) getState().setPlayhead(next);
  };
  const extra = (
    <span className="kf-btns">
      {animated && <button className="kf-nav" title="Previous keyframe" onClick={() => jump(-1)}>‹</button>}
      <button
        className={`kf-toggle${onKf ? ' on' : animated ? ' anim' : ''}`}
        disabled={!inside}
        title={inside ? (onKf ? 'Remove keyframe here' : 'Add keyframe here (animate this)') : 'Move the playhead over this clip to add keyframes'}
        onClick={() => getState().edit((p) => targets(p).forEach((c) => toggleKeyframe(c, prop, t)))}
      >◆</button>
      {animated && <button className="kf-nav" title="Next keyframe" onClick={() => jump(1)}>›</button>}
    </span>
  );
  return (
    <Slider
      label={props.label}
      value={value}
      min={props.min}
      max={props.max}
      step={props.step}
      format={props.format}
      extra={extra}
      onChange={(p, v) =>
        targets(p).forEach((c) => {
          const tin = t >= c.start && t <= clipEnd(c);
          if (tin) setValueAt(c, prop, t, v);
          else if (!c.keyframes?.[prop]?.length) c[prop] = v;
        })
      }
    />
  );
}

/** Ease choice for keyframes sitting under the playhead. */
function EaseRow({ clip, targets }: { clip: Clip; targets: (p: Project) => Clip[] }) {
  const t = useStore((s) => s.playhead);
  const edit = useStore((s) => s.edit);
  const here = ANIM_PROPS.map((p) => keyframeAt(clip, p, t)).filter(Boolean);
  if (!isAnimated(clip)) return null;
  const count = keyframeTimes(clip).length;
  return (
    <div className="field">
      <label><span>{here.length ? 'Keyframe here moves to the next one' : `${count} keyframe${count === 1 ? '' : 's'} on this clip`}</span></label>
      {here.length > 0 && (
        <div className="seg">
          {(['smooth', 'linear', 'hold'] as Ease[]).map((e) => (
            <button key={e} className={here[0]!.ease === e ? 'active' : ''} onClick={() => edit((p) => targets(p).forEach((c) => setEaseAt(c, t, e)))}>
              {e === 'smooth' ? 'Smoothly' : e === 'linear' ? 'Steadily' : 'Jump (hold)'}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function resetTransform(c: Clip) {
  Object.assign(c, { scale: 1, x: 0, y: 0, rotation: 0, mirror: false, opacity: 1 });
  if (c.keyframes) for (const p of ['scale', 'x', 'y', 'rotation', 'opacity'] as AnimProp[]) delete c.keyframes[p];
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const db = (v: number) => (v <= 0 ? '-∞ dB' : `${(20 * Math.log10(v)).toFixed(1)} dB`);

function ClipInspector({ clip, project }: { clip: Clip; project: Project }) {
  const media = findMedia(project, clip.mediaId);
  const track = findTrack(project, clip.trackId);
  const edit = useStore((s) => s.edit);
  const selection = useStore((s) => s.selection);
  // Changes apply to every selected clip of the same kind.
  const targets = (p: Project) => p.clips.filter((c) => selection.includes(c.id) && findTrack(p, c.trackId)?.kind === track?.kind);
  const setAll = (fn: (c: Clip) => void) => (p: Project) => targets(p).forEach(fn);
  const isVideo = track?.kind === 'video';

  return (
    <>
      <div className="hint" style={{ marginBottom: 10 }}>
        <b style={{ color: 'var(--text)' }}>{media?.name ?? 'Missing media'}</b>
        <br />
        {timecode(clip.start, project.fps)} · {clipDuration(clip).toFixed(2)}s on {track?.name}
        {selection.length > 1 && ` · ${selection.length} selected`}
      </div>

      {isVideo && (
        <>
          <div className="field">
            <label><span>Frame</span></label>
            <div className="seg">
              {(['fit', 'fill', 'blur'] as FrameMode[]).map((f) => (
                <button key={f} className={clip.frame === f ? 'active' : ''} onClick={() => edit(setAll((c) => (c.frame = f)))}>
                  {f === 'fit' ? 'Fit' : f === 'fill' ? 'Fill (crop)' : 'Blur fill'}
                </button>
              ))}
            </div>
          </div>
          {clip.frame === 'blur' && (
            <Slider label="Background blur" value={clip.blurAmount} min={2} max={100} step={1} onChange={(p, v) => setAll((c) => (c.blurAmount = v))(p)} />
          )}
          <AnimSlider clip={clip} prop="scale" targets={targets} label="Scale" min={0.1} max={4} step={0.01} format={pct} />
          <div className="row">
            <AnimSlider clip={clip} prop="x" targets={targets} label="Position X" min={-1} max={1} step={0.001} format={pct} />
            <AnimSlider clip={clip} prop="y" targets={targets} label="Position Y" min={-1} max={1} step={0.001} format={pct} />
          </div>
          <AnimSlider clip={clip} prop="rotation" targets={targets} label="Rotation" min={-180} max={180} step={0.5} format={(v) => `${Math.round(v * 10) / 10}°`} />
          <AnimSlider clip={clip} prop="opacity" targets={targets} label="Opacity" min={0} max={1} step={0.01} format={pct} />
          <EaseRow clip={clip} targets={targets} />
          <LoopControls clip={clip} targets={selection.length ? selection : [clip.id]} />
          {media?.kind === 'image' && <button className="track-btn" title="Pin this image to something moving in the video under it" onClick={trackSelected}>◎ Track motion from the playhead</button>}
          <div className="row" style={{ marginBottom: 12 }}>
            <button className={clip.mirror ? 'active' : ''} onClick={() => edit(setAll((c) => (c.mirror = !clip.mirror)))}>Mirror</button>
            <button onClick={() => edit(setAll(resetTransform))}>Reset</button>
          </div>
        </>
      )}

      {!isVideo && media?.hasAudio && (
        <div className="row" style={{ marginBottom: 10 }}>
          <button onClick={() => detectBeatsFor(media.id)}>{media.beats?.length ? `♪ ${media.bpm} BPM · find again` : '♪ Detect beats'}</button>
        </div>
      )}
      {!isVideo && (
        <>
          <AnimSlider clip={clip} prop="volume" targets={targets} label="Volume" min={0} max={3} step={0.01} format={db} />
          <EaseRow clip={clip} targets={targets} />
        </>
      )}

      {isVideo && <TransitionControls clip={clip} project={project} />}
      {isVideo && <LookControls clip={clip} />}
      {media && media.kind !== 'image' && <SpeedControls clip={clip} />}
      <div className="section">Label</div>
      <div className="seg label-swatches" style={{ marginBottom: 10 }}>
        {[undefined, '#e11d2e', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#94a3b8'].map((col) => (
          <button key={col ?? 'none'} className={clip.labelColor === col ? 'active' : ''} style={{ background: col ?? undefined }} title={col ? 'Color label' : 'No label'}
            onClick={() => edit(setAll((c) => { if (col) c.labelColor = col; else delete c.labelColor; }))}>{col ? '' : '∅'}</button>
        ))}
      </div>
      <div className="section">Fades</div>
      <div className="row">
        <Slider label="Fade in" value={clip.fadeIn} min={0} max={Math.min(10, clipDuration(clip))} step={0.05} format={(v) => `${v.toFixed(2)}s`}
          onChange={(p, v) => {
            // fades apply to the linked partner too, so picture and sound fade together
            const ids = withLinked(p, selection);
            p.clips.filter((c) => ids.has(c.id)).forEach((c) => (c.fadeIn = Math.min(v, clipDuration(c))));
          }} />
        <Slider label="Fade out" value={clip.fadeOut} min={0} max={Math.min(10, clipDuration(clip))} step={0.05} format={(v) => `${v.toFixed(2)}s`}
          onChange={(p, v) => {
            const ids = withLinked(p, selection);
            p.clips.filter((c) => ids.has(c.id)).forEach((c) => (c.fadeOut = Math.min(v, clipDuration(c))));
          }} />
      </div>
      <div className="hint">Source {clip.in.toFixed(2)}s to {clip.out.toFixed(2)}s{media && media.kind !== 'image' ? ` of ${media.duration.toFixed(2)}s` : ''}. Drag a clip edge on the timeline to bring back trimmed footage.</div>
    </>
  );
}

const ANIMS: { id: TextAnim; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'fade', label: 'Fade' },
  { id: 'pop', label: 'Pop' },
  { id: 'slide', label: 'Slide' },
  { id: 'typewriter', label: 'Type' },
];

function TextInspector({ clip, project }: { clip: Clip; project: Project }) {
  const edit = useStore((s) => s.edit);
  const selection = useStore((s) => s.selection);
  const targets = (p: Project) => p.clips.filter((c) => selection.includes(c.id) && c.text);
  const tx = (fn: (t: TextSpec) => void) => (p: Project) => targets(p).forEach((c) => fn(c.text!));
  const t = clip.text!;
  return (
    <>
      <div className="hint" style={{ marginBottom: 8 }}>{timecode(clip.start, project.fps)} · {clipDuration(clip).toFixed(2)}s · drag the text in the preview to move it</div>
      <textarea className="text-area" value={t.text} onChange={(e) => edit(tx((x) => (x.text = e.target.value)))} onKeyDown={(e) => e.stopPropagation()} />
      <div className="row">
        <div className="field">
          <label><span>Font</span></label>
          <select style={{ width: '100%' }} value={t.font} onChange={(e) => edit(tx((x) => (x.font = e.target.value)))}>
            {FONTS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
        </div>
        <div className="field">
          <label><span>Align</span></label>
          <div className="seg">
            {(['left', 'center', 'right'] as const).map((a) => (
              <button key={a} className={t.align === a ? 'active' : ''} onClick={() => edit(tx((x) => (x.align = a)))}>{a === 'left' ? '⇤' : a === 'center' ? '↔' : '⇥'}</button>
            ))}
          </div>
        </div>
      </div>
      <Slider label="Size" value={t.size} min={0.015} max={0.3} step={0.001} format={(v) => `${Math.round(v * 1000) / 10}%`} onChange={(p, v) => tx((x) => (x.size = v))(p)} />
      <div className="row" style={{ marginBottom: 10 }}>
        <label className="color"><input type="color" value={t.color} onChange={(e) => edit(tx((x) => (x.color = e.target.value)))} /> Text</label>
        <label className="color"><input type="color" value={t.outline} onChange={(e) => edit(tx((x) => (x.outline = e.target.value)))} /> Outline</label>
        <label className="color"><input type="color" value={t.boxColor} onChange={(e) => edit(tx((x) => (x.boxColor = e.target.value)))} /> Box</label>
      </div>
      <div className="row">
        <Slider label="Outline" value={t.outlineWidth} min={0} max={0.25} step={0.005} format={pct} onChange={(p, v) => tx((x) => (x.outlineWidth = v))(p)} />
        <label className="color" style={{ marginTop: 8 }}><input type="checkbox" checked={t.box} onChange={(e) => edit(tx((x) => (x.box = e.target.checked)))} /> Background box</label>
      </div>
      <div className="field">
        <label><span>Comes in</span></label>
        <div className="seg">{ANIMS.map((a) => <button key={a.id} className={t.animIn === a.id ? 'active' : ''} onClick={() => edit(tx((x) => (x.animIn = a.id)))}>{a.label}</button>)}</div>
      </div>
      <div className="field">
        <label><span>Goes out</span></label>
        <div className="seg">{ANIMS.filter((a) => a.id !== 'typewriter').map((a) => <button key={a.id} className={t.animOut === a.id ? 'active' : ''} onClick={() => edit(tx((x) => (x.animOut = a.id)))}>{a.label}</button>)}</div>
      </div>
      <LoopControls clip={clip} targets={selection.length ? selection : [clip.id]} />
      <div className="section">Position</div>
      <AnimSlider clip={clip} prop="scale" targets={targets} label="Scale" min={0.1} max={4} step={0.01} format={pct} />
      <div className="row">
        <AnimSlider clip={clip} prop="x" targets={targets} label="Position X" min={-0.5} max={0.5} step={0.001} format={pct} />
        <AnimSlider clip={clip} prop="y" targets={targets} label="Position Y" min={-0.5} max={0.5} step={0.001} format={pct} />
      </div>
      <AnimSlider clip={clip} prop="rotation" targets={targets} label="Rotation" min={-180} max={180} step={0.5} format={(v) => `${Math.round(v * 10) / 10}°`} />
      <AnimSlider clip={clip} prop="opacity" targets={targets} label="Opacity" min={0} max={1} step={0.01} format={pct} />
      <EaseRow clip={clip} targets={targets} />
      <button className="track-btn" title="Follow whatever is under this from the playhead to the end of the clip; its position gets keyframes" onClick={trackSelected}>◎ Track motion from the playhead</button>
    </>
  );
}

function EffectInspector({ clip, project }: { clip: Clip; project: Project }) {
  const edit = useStore((s) => s.edit);
  const selection = useStore((s) => s.selection);
  const targets = (p: Project) => p.clips.filter((c) => selection.includes(c.id) && c.effect);
  const fx = (fn: (c: Clip) => void) => (p: Project) => targets(p).forEach(fn);
  const e = clip.effect!;
  return (
    <>
      <div className="hint" style={{ marginBottom: 10 }}>
        <b style={{ color: 'var(--text)' }}>{e.type === 'blur' ? 'Blur box' : 'Pixelate box'}</b> · {timecode(clip.start, project.fps)} · {clipDuration(clip).toFixed(2)}s
        <br />
        Hides whatever is under it. Drag the box in the preview, or its edges on the timeline to change when it shows.
      </div>
      <div className="field">
        <div className="seg">
          <button className={e.type === 'blur' ? 'active' : ''} onClick={() => edit(fx((c) => { c.effect!.type = 'blur'; c.effect!.amount = 30; }))}>Blur</button>
          <button className={e.type === 'pixelate' ? 'active' : ''} onClick={() => edit(fx((c) => { c.effect!.type = 'pixelate'; c.effect!.amount = 24; }))}>Pixelate</button>
        </div>
      </div>
      <div className="field">
        <div className="seg">
          <button className={e.shape === 'rect' ? 'active' : ''} onClick={() => edit(fx((c) => (c.effect!.shape = 'rect')))}>Box</button>
          <button className={e.shape === 'ellipse' ? 'active' : ''} onClick={() => edit(fx((c) => (c.effect!.shape = 'ellipse')))}>Oval</button>
        </div>
      </div>
      <Slider label="Strength" value={e.amount} min={4} max={80} step={1} onChange={(p, v) => fx((c) => (c.effect!.amount = v))(p)} />
      <div className="row">
        <Slider label="Width" value={e.w} min={0.02} max={1} step={0.005} format={pct} onChange={(p, v) => fx((c) => (c.effect!.w = v))(p)} />
        <Slider label="Height" value={e.h} min={0.02} max={1} step={0.005} format={pct} onChange={(p, v) => fx((c) => (c.effect!.h = v))(p)} />
      </div>
      <div className="row">
        <AnimSlider clip={clip} prop="x" targets={targets} label="Position X" min={-0.5} max={0.5} step={0.001} format={pct} />
        <AnimSlider clip={clip} prop="y" targets={targets} label="Position Y" min={-0.5} max={0.5} step={0.001} format={pct} />
      </div>
      <EaseRow clip={clip} targets={targets} />
      <button className="track-btn" title="Follow whatever is under this from the playhead to the end of the clip; its position gets keyframes" onClick={trackSelected}>◎ Track motion from the playhead</button>
      <div className="hint">Track motion follows the picture under the box automatically. You can also do it by hand: press ◆ on X and Y, move the playhead and drag the box.</div>
    </>
  );
}

const SIZES = [
  { label: '1080p 16:9', w: 1920, h: 1080 },
  { label: '1440p 16:9', w: 2560, h: 1440 },
  { label: '4K 16:9', w: 3840, h: 2160 },
  { label: 'Vertical 9:16', w: 1080, h: 1920 },
  { label: 'Square 1:1', w: 1080, h: 1080 },
];

function ProjectInspector({ project }: { project: Project }) {
  const edit = useStore((s) => s.edit);
  const vertical = project.height > project.width;
  return (
    <>
      <div className="field">
        <label><span>Project name</span></label>
        <input type="text" style={{ width: '100%' }} value={project.name} onChange={(e) => edit((p) => { p.name = e.target.value; })} />
      </div>
      <div className="field">
        <label><span>Frame size</span><span>{project.width}×{project.height}</span></label>
        <select style={{ width: '100%' }} value={`${project.width}x${project.height}`}
          onChange={(e) => {
            const [w, h] = e.target.value.split('x').map(Number);
            edit((p) => { p.width = w; p.height = h; });
          }}>
          {!SIZES.some((s) => s.w === project.width && s.h === project.height) && <option value={`${project.width}x${project.height}`}>Custom {project.width}×{project.height}</option>}
          {SIZES.map((s) => <option key={s.label} value={`${s.w}x${s.h}`}>{s.label} ({s.w}×{s.h})</option>)}
        </select>
      </div>
      <div className="field">
        <label><span>Frame rate</span></label>
        <select style={{ width: '100%' }} value={project.fps} onChange={(e) => edit((p) => { p.fps = Number(e.target.value); })}>
          {[24, 25, 30, 50, 60, 120].map((f) => <option key={f} value={f}>{f} fps</option>)}
        </select>
      </div>
      <div className="section">Horizontal to vertical</div>
      <div className="hint" style={{ marginBottom: 8 }}>Switch the whole project to 9:16 for TikTok, Shorts and Reels. Every video clip gets the frame style you pick, and you can change single clips after.</div>
      <div className="seg" style={{ marginBottom: 8 }}>
        <button onClick={() => edit((p) => { p.width = 1080; p.height = 1920; p.clips.forEach((c) => { if (findTrack(p, c.trackId)?.kind === 'video') c.frame = 'fill'; }); })}>Full vertical</button>
        <button onClick={() => edit((p) => { p.width = 1080; p.height = 1920; p.clips.forEach((c) => { if (findTrack(p, c.trackId)?.kind === 'video') c.frame = 'blur'; }); })}>Blur fill</button>
      </div>
      {vertical && (
        <button style={{ width: '100%' }} onClick={() => edit((p) => { p.width = 1920; p.height = 1080; p.clips.forEach((c) => { c.frame = 'fit'; }); })}>
          Back to horizontal 16:9
        </button>
      )}
      <div className="section">Tips</div>
      <div className="hint">Select a clip to change its frame, position, volume and fades. Press Ctrl+/ to see every shortcut.</div>
    </>
  );
}

export default function Inspector() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const clip = selection.length ? project.clips.find((c) => c.id === selection[0]) : undefined;
  return (
    <div className="panel">
      <div className="panel-head">{clip ? (clip.effect ? 'Blur box' : clip.text ? 'Text' : 'Clip') : 'Project'}</div>
      <div className="panel-body">
        {clip ? (
          clip.effect ? <EffectInspector clip={clip} project={project} /> : clip.text ? <TextInspector clip={clip} project={project} /> : <ClipInspector clip={clip} project={project} />
        ) : (
          <ProjectInspector project={project} />
        )}
      </div>
    </div>
  );
}
