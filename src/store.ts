// App state. The project only changes through edit(), which records undo history.
import { create } from 'zustand';
import { produce } from 'immer';
import type { Clip, MediaItem, Project } from './model/types';
import { newProject, projectDuration } from './model/ops';

const HISTORY_LIMIT = 300;

export type Tool = 'select' | 'razor';
export type Dialog = null | 'export' | 'deadspace' | 'new' | 'shortcuts' | 'subtitles';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
}

interface State {
  project: Project;
  filePath: string | null;
  dirty: boolean;
  past: Project[];
  future: Project[];
  /** Project before a drag started; live drag edits are recomputed from it. */
  gestureBase: Project | null;

  selection: string[];
  playhead: number;
  playing: boolean;
  zoom: number; // pixels per second
  scrollX: number;
  tool: Tool;
  snapping: boolean;
  inPoint: number | null;
  outPoint: number | null;
  clipboard: Clip[];
  dialog: Dialog;
  analyzing: Record<string, boolean>;
  toasts: Toast[];
  previewScale: 1 | 0.5 | 0.25;
  /** Quiet ranges found by the dead space scan, shown on the timeline before removal. */
  deadPreview: [number, number][] | null;
  safeArea: boolean;
  /** Edge drags push later clips instead of covering them (Alt flips it for one drag). */
  rippleTrim: boolean;
  /** Preview plays the fast seeking proxy copies of long videos. */
  useProxies: boolean;
  /** Proxy build progress per media path, 0..1. */
  proxyProgress: Record<string, number>;
  /** Background removal in progress. */
  cutoutBusy: { path: string; stage: string; fraction: number; provider?: string; secondsLeft?: number } | null;
  updateReady: string | null;
  /** Export running in the background (the Export window can be closed meanwhile). */
  exportState: { running: boolean; fraction: number; message: string; done: string | null };

  edit(fn: (p: Project) => void): void;
  beginGesture(): void;
  gestureEdit(fn: (p: Project) => void): void;
  endGesture(commit: boolean): void;
  undo(): void;
  redo(): void;
  /** Change media details (thumbnails and such) without an undo step. */
  patchMedia(match: (m: MediaItem) => boolean, patch: Partial<MediaItem>): void;
  loadProject(p: Project, filePath: string | null): void;
  markSaved(filePath: string): void;

  select(ids: string[], additive?: boolean): void;
  setPlayhead(t: number): void;
  setPlaying(v: boolean): void;
  setZoom(z: number, anchorTime?: number, anchorPx?: number): void;
  setScrollX(x: number): void;
  setTool(t: Tool): void;
  set<K extends keyof State>(key: K, value: State[K]): void;
  toast(text: string, kind?: Toast['kind']): void;
}

let toastId = 0;

export const useStore = create<State>((set, get) => ({
  project: newProject(),
  filePath: null,
  dirty: false,
  past: [],
  future: [],
  gestureBase: null,

  selection: [],
  playhead: 0,
  playing: false,
  zoom: 60,
  scrollX: 0,
  tool: 'select',
  snapping: true,
  inPoint: null,
  outPoint: null,
  clipboard: [],
  dialog: null,
  analyzing: {},
  toasts: [],
  previewScale: 1,
  deadPreview: null,
  safeArea: false,
  rippleTrim: true,
  useProxies: true,
  proxyProgress: {},
  cutoutBusy: null,
  updateReady: null,
  exportState: { running: false, fraction: 0, message: '', done: null },

  edit(fn) {
    const { project, past } = get();
    const next = produce(project, fn);
    if (next === project) return;
    const ids = new Set(next.clips.map((c) => c.id));
    set({
      project: next,
      past: [...past.slice(-HISTORY_LIMIT + 1), project],
      future: [],
      dirty: true,
      selection: get().selection.filter((id) => ids.has(id)),
    });
  },
  beginGesture() {
    set({ gestureBase: get().project });
  },
  gestureEdit(fn) {
    const base = get().gestureBase;
    if (!base) return;
    set({ project: produce(base, fn) });
  },
  endGesture(commit) {
    const { gestureBase, project, past } = get();
    if (!gestureBase) return;
    if (!commit || project === gestureBase) {
      set({ project: gestureBase, gestureBase: null });
      return;
    }
    set({ gestureBase: null, past: [...past.slice(-HISTORY_LIMIT + 1), gestureBase], future: [], dirty: true });
  },
  undo() {
    const { past, project, future } = get();
    if (!past.length) return;
    set({ project: past[past.length - 1], past: past.slice(0, -1), future: [project, ...future], dirty: true });
  },
  redo() {
    const { past, project, future } = get();
    if (!future.length) return;
    set({ project: future[0], future: future.slice(1), past: [...past, project], dirty: true });
  },
  patchMedia(match, patch) {
    const apply = (p: Project) =>
      produce(p, (d) => {
        for (const m of d.media) if (match(m)) Object.assign(m, patch);
      });
    const s = get();
    // Apply to history too, so undo never brings back an old missing thumbnail.
    set({
      project: apply(s.project),
      past: s.past.map(apply),
      future: s.future.map(apply),
      gestureBase: s.gestureBase ? apply(s.gestureBase) : null,
    });
  },
  loadProject(p, filePath) {
    set({
      project: p,
      filePath,
      dirty: false,
      past: [],
      future: [],
      selection: [],
      playhead: 0,
      playing: false,
      scrollX: 0,
      inPoint: null,
      outPoint: null,
      zoom: Math.max(5, Math.min(200, 1200 / Math.max(10, projectDuration(p)))),
    });
  },
  markSaved(filePath) {
    set({ filePath, dirty: false });
  },

  select(ids, additive) {
    if (!additive) return set({ selection: ids });
    const cur = new Set(get().selection);
    for (const id of ids) {
      if (cur.has(id)) cur.delete(id);
      else cur.add(id);
    }
    set({ selection: [...cur] });
  },
  setPlayhead(t) {
    set({ playhead: Math.max(0, t) });
  },
  setPlaying(v) {
    set({ playing: v });
  },
  setZoom(z, anchorTime, anchorPx) {
    const zoom = Math.min(2000, Math.max(0.5, z));
    if (anchorTime != null && anchorPx != null) set({ zoom, scrollX: Math.max(0, anchorTime * zoom - anchorPx) });
    else set({ zoom });
  },
  setScrollX(x) {
    set({ scrollX: Math.max(0, x) });
  },
  setTool(t) {
    set({ tool: t });
  },
  set(key, value) {
    set({ [key]: value } as Partial<State>);
  },
  toast(text, kind = 'info') {
    const id = ++toastId;
    set({ toasts: [...get().toasts, { id, text, kind }] });
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), kind === 'error' ? 7000 : 3500);
  },
}));

export const getState = () => useStore.getState();
