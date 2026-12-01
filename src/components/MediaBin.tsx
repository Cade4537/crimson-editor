import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import type { MediaItem } from '../model/types';
import { importDialog, importPaths, insertMediaAtPlayhead, openProject, relinkMedia, removeMedia } from '../actions';
import { bridge } from '../lib/bridge';
import { loadPeaks, mediaUrl } from '../lib/media';
import { shortTime } from '../lib/format';

export const MEDIA_DRAG_TYPE = 'application/x-crimson-media';

function MiniWave({ path }: { path: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    loadPeaks(path).then((pk) => {
      const c = ref.current;
      if (!alive || !pk || !c) return;
      const w = (c.width = 236);
      const h = (c.height = 132);
      const g = c.getContext('2d')!;
      g.fillStyle = '#4fd1c5';
      const per = pk.data.length / w;
      for (let x = 0; x < w; x++) {
        let m = 0;
        const end = Math.min(pk.data.length, Math.floor((x + 1) * per));
        for (let i = Math.floor(x * per); i < end; i++) m = Math.max(m, pk.data[i]);
        const bh = Math.max(1, (m / 255) * h * 0.9);
        g.fillRect(x, (h - bh) / 2, 1, bh);
      }
    });
    return () => {
      alive = false;
    };
  }, [path]);
  return <canvas ref={ref} />;
}

function BinItem({ m, onMenu }: { m: MediaItem; onMenu: (e: React.MouseEvent, m: MediaItem) => void }) {
  const busy = useStore((s) => !!s.analyzing[m.path]);
  const proxy = useStore((s) => s.proxyProgress[m.path]);
  const [hover, setHover] = useState<number | null>(null);
  const fs = m.filmstrip;
  let style: React.CSSProperties = m.thumb ? { backgroundImage: `url("${mediaUrl(m.thumb)}")` } : {};
  if (fs && hover != null) {
    // Hover scrubbing: show the filmstrip frame under the mouse.
    const i = Math.min(fs.count - 1, Math.floor(hover * fs.count));
    style = {
      backgroundImage: `url("${mediaUrl(fs.sprite)}")`,
      backgroundSize: `${fs.count * 100}% 100%`,
      backgroundPosition: `${fs.count > 1 ? (i / (fs.count - 1)) * 100 : 0}% 0`,
    };
  }
  return (
    <div
      className={`bin-item${m.missing ? ' missing' : ''}`}
      draggable={!m.missing}
      title={m.path}
      onDragStart={(e) => {
        e.dataTransfer.setData(MEDIA_DRAG_TYPE, m.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onDoubleClick={() => (m.missing ? relinkMedia(m.id) : insertMediaAtPlayhead(m.id))}
      onContextMenu={(e) => onMenu(e, m)}
    >
      <div
        className="bin-thumb"
        style={style}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover((e.clientX - r.left) / r.width);
        }}
        onMouseLeave={() => setHover(null)}
      >
        {m.kind === 'audio' && m.peaks && <MiniWave path={m.peaks} />}
        {busy && !m.thumb && !m.peaks && <div className="spinner" />}
        {hover != null && fs && <div className="scrub-line" style={{ left: `${hover * 100}%` }} />}
        <span className="badge">{m.missing ? 'missing' : m.kind}</span>
        {proxy != null && <span className="badge proxy" title="Making a fast seeking preview copy">Prepping {Math.round(proxy * 100)}%</span>}
        {proxy == null && m.proxy && <span className="badge proxy ready" title="Fast seeking preview copy ready">Fast seek</span>}
      </div>
      <div className="bin-meta">
        <div className="name">{m.name}</div>
        <div className="sub">
          <span>{m.kind === 'image' ? `${m.width}×${m.height}` : shortTime(m.duration)}</span>
          <span>{m.kind === 'video' ? `${m.height}p${Math.round(m.fps)}` : ''}</span>
        </div>
      </div>
    </div>
  );
}

export default function MediaBin() {
  const media = useStore((s) => s.project.media);
  const [drop, setDrop] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; m: MediaItem } | null>(null);
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    if (!media.length) bridge().recentProjects().then(setRecent).catch(() => {});
  }, [media.length]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);

  return (
    <div
      className={`panel${drop ? ' dropzone-active' : ''}`}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDrop(true);
        }
      }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrop(false);
        const paths = [...e.dataTransfer.files].map((f) => bridge().pathForFile(f)).filter(Boolean);
        importPaths(paths);
      }}
    >
      <div className="panel-head">
        Media
        <span className="spacer" />
        <button className="icon" title="Import media (Ctrl+I)" onClick={importDialog}>
          + Import
        </button>
      </div>
      <div className="panel-body">
        {media.length ? (
          <div className="bin-grid">
            {media.map((m) => (
              <BinItem key={m.id} m={m} onMenu={(e, mm) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, m: mm }); }} />
            ))}
          </div>
        ) : (
          <div className="empty">
            Drop videos, audio or images here
            <br />
            or <button onClick={importDialog}>Import media</button>
            {recent.length > 0 && (
              <div className="recent">
                <div className="hint">Recent projects</div>
                {recent.map((f) => (
                  <button key={f} className="ghost" title={f} onClick={() => openProject(f)}>
                    {f.split(/[\\/]/).pop()}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {menu && (
        <div className="context-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()}>
          {!menu.m.missing && <button onClick={() => { insertMediaAtPlayhead(menu.m.id); setMenu(null); }}>Add at playhead</button>}
          <button onClick={() => { relinkMedia(menu.m.id); setMenu(null); }}>Relink file…</button>
          <button onClick={() => { bridge().showInFolder(menu.m.path); setMenu(null); }}>Show in folder</button>
          <button onClick={() => { removeMedia(menu.m.id); setMenu(null); }}>Remove from project</button>
        </div>
      )}
    </div>
  );
}
