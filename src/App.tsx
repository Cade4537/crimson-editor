import { useEffect, useRef, useState } from 'react';
import { useStore, getState } from './store';
import { bridge } from './lib/bridge';
import { handleKey, loadKeymap } from './lib/keymap';
import { listenForAnalysis, loadOpened, saveProject } from './actions';
import TitleBar from './components/TitleBar';
import MediaBin from './components/MediaBin';
import Preview from './components/Preview';
import Inspector from './components/Inspector';
import Timeline from './components/Timeline';
import ExportDialog from './components/ExportDialog';
import DeadSpaceDialog from './components/DeadSpaceDialog';
import NewProjectDialog from './components/NewProjectDialog';
import ShortcutsDialog from './components/ShortcutsDialog';
import SubtitlesDialog from './components/SubtitlesDialog';
import Toasts from './components/Toasts';

const AUTOSAVE_MS = 60_000;

export default function App() {
  const dialog = useStore((s) => s.dialog);
  const [timelineH, setTimelineH] = useState(() => Math.round(window.innerHeight * 0.4));
  const dragging = useRef(false);

  useEffect(() => {
    listenForAnalysis();
    loadKeymap();
    window.addEventListener('keydown', handleKey);
    const offs = [
      bridge().onOpenFile((r) => loadOpened(r.project, r.path)),
      bridge().onSaveAndClose(async () => {
        if (await saveProject(false)) bridge().closeNow();
      }),
      bridge().onUpdateReady((v) => getState().set('updateReady', v)),
    ];
    // Open a project passed on the command line, or offer to recover after a crash.
    (async () => {
      const pending = await bridge().pendingOpen();
      if (pending) return loadOpened(pending.project, pending.path);
      const recovered = await bridge().recover();
      if (recovered && (recovered.clips.length || recovered.media.length) && confirm('Crimson Editor closed without saving. Recover your last project?')) {
        loadOpened(recovered, null);
        getState().set('dirty', true);
      } else bridge().clearAutosave();
    })();
    const autosave = setInterval(() => {
      const s = getState();
      if (s.dirty) bridge().autosave(s.project);
    }, AUTOSAVE_MS);
    const unsubDirty = useStore.subscribe((s, prev) => {
      if (s.dirty !== prev.dirty) bridge().setDirty(s.dirty);
    });
    return () => {
      window.removeEventListener('keydown', handleKey);
      offs.forEach((f) => f());
      clearInterval(autosave);
      unsubDirty();
    };
  }, []);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!dragging.current) return;
      setTimelineH(Math.min(window.innerHeight - 220, Math.max(180, window.innerHeight - e.clientY)));
    };
    const up = () => (dragging.current = false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, []);

  return (
    <div className="app" style={{ ['--timeline-h' as string]: `${timelineH}px` }}>
      <TitleBar />
      <div className="workspace">
        <MediaBin />
        <Preview />
        <Inspector />
      </div>
      <div className="splitter" onPointerDown={() => (dragging.current = true)} />
      <Timeline />
      {dialog === 'export' && <ExportDialog />}
      {dialog === 'deadspace' && <DeadSpaceDialog />}
      {dialog === 'new' && <NewProjectDialog />}
      {dialog === 'shortcuts' && <ShortcutsDialog />}
      {dialog === 'subtitles' && <SubtitlesDialog />}
      <Toasts />
    </div>
  );
}
