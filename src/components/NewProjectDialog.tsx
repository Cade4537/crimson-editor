import { useState } from 'react';
import Dialog from './Dialog';
import { useStore } from '../store';
import { newProjectWith } from '../actions';

const SIZES = [
  { label: 'YouTube 1080p', w: 1920, h: 1080 },
  { label: 'YouTube 1440p', w: 2560, h: 1440 },
  { label: 'YouTube 4K', w: 3840, h: 2160 },
  { label: 'Vertical (Shorts, TikTok, Reels)', w: 1080, h: 1920 },
  { label: 'Square', w: 1080, h: 1080 },
];

export default function NewProjectDialog() {
  const set = useStore((s) => s.set);
  const [name, setName] = useState('Untitled');
  const [size, setSize] = useState(0);
  const [fps, setFps] = useState(60);
  const create = () => {
    newProjectWith({ name, width: SIZES[size].w, height: SIZES[size].h, fps });
    set('dialog', null);
  };
  return (
    <Dialog title="New project" footer={<><button onClick={() => set('dialog', null)}>Cancel</button><button className="primary" onClick={create}>Create</button></>}>
      <div className="field">
        <label><span>Name</span></label>
        <input type="text" style={{ width: '100%' }} value={name} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
      </div>
      <div className="field">
        <label><span>Format</span></label>
        <div className="preset-grid">
          {SIZES.map((s, i) => (
            <button key={s.label} className={size === i ? 'active' : ''} onClick={() => setSize(i)}>
              {s.label}
              <small>{s.w}×{s.h}</small>
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label><span>Frame rate</span></label>
        <div className="seg">
          {[24, 30, 60].map((f) => <button key={f} className={fps === f ? 'active' : ''} onClick={() => setFps(f)}>{f} fps</button>)}
        </div>
      </div>
      <div className="hint">You can change all of this later in the Project panel.</div>
    </Dialog>
  );
}
