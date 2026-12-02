import { useStore } from '../store';
import { importDialog, openProject, saveProject } from '../actions';
import { bridge } from '../lib/bridge';

export function Gem({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden>
      <defs>
        <linearGradient id="gemg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ff4a5c" />
          <stop offset="1" stopColor="#8a0f1c" />
        </linearGradient>
      </defs>
      <path d="M32 4 58 22 32 60 6 22Z" fill="url(#gemg)" />
      <path d="M6 22h52L32 60Z" fill="#000" opacity=".18" />
      <path d="M26 26v18l15-9z" fill="#fff" />
    </svg>
  );
}

export default function TitleBar() {
  const name = useStore((s) => s.project.name);
  const dirty = useStore((s) => s.dirty);
  const set = useStore((s) => s.set);
  const updateReady = useStore((s) => s.updateReady);
  const exp = useStore((s) => s.exportState);
  return (
    <div className="titlebar">
      <div className="brand">
        <Gem className="gem" />
        Crimson Editor
      </div>
      <button onClick={() => set('dialog', 'new')}>New</button>
      <button onClick={() => openProject()}>Open</button>
      <button onClick={() => saveProject(false)}>Save</button>
      <button onClick={importDialog}>Import</button>
      <button onClick={() => set('dialog', 'deadspace')}>Dead space</button>
      <button onClick={() => set('dialog', 'subtitles')}>Subtitles</button>
      <button onClick={() => set('dialog', 'export')}>Export</button>
      <button onClick={() => set('dialog', 'shortcuts')}>Shortcuts</button>
      <span className="project-name">
        {name}
        {dirty && <span className="dirty">●</span>}
      </span>
      {exp.running && (
        <button className="update export-chip" title="Export running. Click to see it." onClick={() => set('dialog', 'export')}>
          Exporting {Math.round(exp.fraction * 100)}%
        </button>
      )}
      {updateReady && (
        <button className="update" onClick={() => bridge().installUpdate()}>
          Update to {updateReady}
        </button>
      )}
    </div>
  );
}
