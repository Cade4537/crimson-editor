import { useStore, getState } from '../store';
import type { Clip, FrameMode, Project } from '../model/types';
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
}) {
  const { label, value, min, max, step, format, onChange } = props;
  const s = getState();
  return (
    <div className="field">
      <label>
        <span>{label}</span>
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
          <Slider label="Scale" value={clip.scale} min={0.1} max={4} step={0.01} format={pct} onChange={(p, v) => setAll((c) => (c.scale = v))(p)} />
          <div className="row">
            <Slider label="Position X" value={clip.x} min={-1} max={1} step={0.001} format={pct} onChange={(p, v) => setAll((c) => (c.x = v))(p)} />
            <Slider label="Position Y" value={clip.y} min={-1} max={1} step={0.001} format={pct} onChange={(p, v) => setAll((c) => (c.y = v))(p)} />
          </div>
          <Slider label="Rotation" value={clip.rotation} min={-180} max={180} step={0.5} format={(v) => `${v}°`} onChange={(p, v) => setAll((c) => (c.rotation = v))(p)} />
          <Slider label="Opacity" value={clip.opacity} min={0} max={1} step={0.01} format={pct} onChange={(p, v) => setAll((c) => (c.opacity = v))(p)} />
          <div className="row" style={{ marginBottom: 12 }}>
            <button className={clip.mirror ? 'active' : ''} onClick={() => edit(setAll((c) => (c.mirror = !clip.mirror)))}>Mirror</button>
            <button onClick={() => edit(setAll((c) => Object.assign(c, { scale: 1, x: 0, y: 0, rotation: 0, mirror: false, opacity: 1 })))}>Reset</button>
          </div>
        </>
      )}

      {!isVideo && (
        <Slider label="Volume" value={clip.volume} min={0} max={3} step={0.01} format={db} onChange={(p, v) => setAll((c) => (c.volume = v))(p)} />
      )}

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
      <div className="panel-head">{clip ? 'Clip' : 'Project'}</div>
      <div className="panel-body">{clip ? <ClipInspector clip={clip} project={project} /> : <ProjectInspector project={project} />}</div>
    </div>
  );
}
