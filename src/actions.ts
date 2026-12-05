// Commands used by buttons, menus and keyboard shortcuts.
import { bridge } from './lib/bridge';
import type { CutoutOpts, EnhanceOpts, ProbeInfo } from './lib/bridge';
import { getState } from './store';
import {
  addBlurBox, addStickerClip, addTextClip, findTrack, makeClip, closeGaps, deleteClips, rippleInsertGap, videoLayersAt, findClip, findMedia, linkClips, moveClips, newProject, pasteClips, placeMedia,
  projectDuration, rippleRemoveRanges, splitAt, tracksOfKind, uid, unlinkClips, withLinked,
} from './model/ops';
import type { MediaItem, Project, RemovedPiece } from './model/types';
import { clipEnd, srcAt, timeAtSrc } from './model/types';
import { engine } from './lib/playback';
import { DEFAULT_TEXT, TEXT_TEMPLATES, textBox } from './lib/text';
import { effectBox, layerSize } from './lib/compose';
import { resolveClip, upsertKeyframe } from './model/anim';
import { shortTime } from './lib/format';
import { clamp, snapToFrame } from './lib/format';

// ---------- media ----------

let analyzeListener: (() => void) | null = null;
export function listenForAnalysis() {
  if (analyzeListener) return;
  analyzeListener = bridge().onAnalyzed((u) => {
    const s = getState();
    if (u.error) {
      console.warn(u.error);
      return;
    }
    const patch: Partial<MediaItem> = {};
    if (u.thumb) patch.thumb = u.thumb;
    if (u.filmstrip) patch.filmstrip = u.filmstrip;
    if (u.peaks) patch.peaks = u.peaks;
    s.patchMedia((m) => m.path === u.path, patch);
  });
  bridge().onCutoutProgress((p) => {
    if (getState().cutoutBusy) getState().set('cutoutBusy', p);
  });
  bridge().onProxyProgress(({ path, fraction }) => {
    const s = getState();
    const next = { ...s.proxyProgress };
    if (fraction >= 1) delete next[path];
    else next[path] = fraction;
    s.set('proxyProgress', next);
  });
}

/** Build the fast seeking preview copy for long videos in the background. */
function buildProxy(info: ProbeInfo) {
  if (info.kind !== 'video' || info.alpha) return;
  bridge()
    .makeProxy(info)
    .then((proxy) => {
      if (proxy) getState().patchMedia((m) => m.path === info.path, { proxy });
    })
    .catch((e) => {
      const s = getState();
      const next = { ...s.proxyProgress };
      delete next[info.path];
      s.set('proxyProgress', next);
      console.warn(`proxy for ${info.name} failed: ${e.message}`);
    });
}

function analyze(info: ProbeInfo) {
  const s = getState();
  s.set('analyzing', { ...s.analyzing, [info.path]: true });
  bridge()
    .analyze(info)
    .catch((e) => getState().toast(`Could not prepare ${info.name}: ${e.message}`, 'error'))
    .finally(() => {
      const a = { ...getState().analyzing };
      delete a[info.path];
      getState().set('analyzing', a);
      buildProxy(info);
    });
}

/** Import files. If a drop target is given, the media is placed on the timeline too. */
export async function importPaths(paths: string[], drop?: { trackId: string; time: number }) {
  if (!paths.length) return;
  const results = await bridge().probe(paths);
  const added: MediaItem[] = [];
  const s = getState();
  for (const r of results) {
    if (!r.ok) {
      s.toast(`${r.path.split(/[\\/]/).pop()}: ${r.error}`, 'error');
      continue;
    }
    const existing = s.project.media.find((m) => m.path === r.info.path);
    if (existing) {
      added.push(existing);
      continue;
    }
    added.push({ ...r.info, id: uid('med') });
  }
  if (!added.length) return;
  const fresh = added.filter((m) => !s.project.media.some((x) => x.id === m.id));
  // First import into an empty project: match the project to the footage.
  const firstVideo = fresh.find((m) => m.kind === 'video');
  const adoptFormat = s.project.media.length === 0 && s.project.clips.length === 0 && firstVideo && !s.filePath;
  s.edit((p) => {
    p.media.push(...fresh);
    if (adoptFormat && firstVideo) {
      p.width = firstVideo.width;
      p.height = firstVideo.height;
      p.fps = Math.round(firstVideo.fps) || p.fps;
    }
    if (drop) {
      let t = drop.time;
      for (const m of added) {
        const ids = placeMedia(p, m, drop.trackId, t);
        const c = ids.length ? p.clips.find((x) => x.id === ids[0]) : undefined;
        if (c) t = clipEnd(c);
      }
    }
  });
  for (const m of fresh) analyze(m);
}

export async function importDialog() {
  importPaths(await bridge().pickMedia());
}

export async function relinkMedia(mediaId: string) {
  const s = getState();
  const m = findMedia(s.project, mediaId);
  if (!m) return;
  const info = await bridge().relink(m.path);
  if (!info) return;
  s.edit((p) => {
    const x = findMedia(p, mediaId);
    if (x) Object.assign(x, { path: info.path, name: info.name, missing: false, thumb: undefined, filmstrip: undefined, peaks: undefined, proxy: undefined });
  });
  analyze(info);
}

export function reanalyzeAll(p: Project) {
  for (const m of p.media) {
    if (m.missing) continue;
    if (!m.thumb || (m.hasAudio && !m.peaks)) analyze(m);
    else if (m.kind === 'video') buildProxy(m);
  }
}

/** Add media at the playhead on the lowest video track (or first audio track). */
export function insertMediaAtPlayhead(mediaId: string) {
  const s = getState();
  const m = findMedia(s.project, mediaId);
  if (!m) return;
  const track = m.kind === 'audio' ? tracksOfKind(s.project, 'audio')[0] : tracksOfKind(s.project, 'video').slice(-1)[0];
  if (!track) return;
  s.edit((p) => {
    const ids = placeMedia(p, findMedia(p, mediaId)!, track.id, s.playhead);
    s.set('selection', ids);
  });
}

export function removeMedia(mediaId: string) {
  getState().edit((p) => {
    p.clips = p.clips.filter((c) => c.mediaId !== mediaId);
    p.media = p.media.filter((m) => m.id !== mediaId);
  });
}

// ---------- project ----------

export function newProjectWith(opts: { name: string; width: number; height: number; fps: number }) {
  const s = getState();
  if (s.dirty && !confirm('Discard unsaved changes?')) return;
  engine.pause();
  s.loadProject(newProject(opts), null);
  bridge().clearAutosave();
}

export async function openProject(file?: string) {
  const s = getState();
  if (s.dirty && !confirm('Discard unsaved changes?')) return;
  try {
    const r = await bridge().openProject(file);
    if (!r) return;
    loadOpened(r.project, r.path);
  } catch (e) {
    s.toast(`Could not open project: ${(e as Error).message}`, 'error');
  }
}

export function loadOpened(project: Project, path: string | null) {
  const s = getState();
  engine.pause();
  s.loadProject(project, path);
  const missing = project.media.filter((m) => m.missing).length;
  if (missing) s.toast(`${missing} media file${missing > 1 ? 's are' : ' is'} missing. Right click them in the media bin to relink.`, 'error');
  reanalyzeAll(project);
}

export async function saveProject(saveAs = false): Promise<boolean> {
  const s = getState();
  try {
    const project = { ...s.project, name: s.project.name };
    const file = await bridge().saveProject(project, s.filePath, saveAs);
    if (!file) return false;
    const name = file.split(/[\\/]/).pop()!.replace(/\.crimson$/i, '');
    s.edit((p) => {
      p.name = name;
    });
    s.markSaved(file);
    bridge().clearAutosave();
    s.toast('Project saved', 'success');
    return true;
  } catch (e) {
    s.toast(`Save failed: ${(e as Error).message}`, 'error');
    return false;
  }
}

// ---------- editing ----------

const sel = () => getState().selection;

export function splitAtPlayhead() {
  const s = getState();
  const ids = sel().length ? sel() : undefined;
  s.edit((p) => {
    splitAt(p, snapToFrame(s.playhead, p.fps), ids);
  });
}

export function deleteSelection(ripple: boolean) {
  const ids = sel();
  if (!ids.length) return;
  getState().edit((p) => deleteClips(p, ids, ripple));
  getState().set('selection', []);
}

export function selectAll() {
  const s = getState();
  s.set('selection', s.project.clips.map((c) => c.id));
}

export function copySelection(cut = false) {
  const s = getState();
  const ids = withLinked(s.project, sel());
  s.set('clipboard', s.project.clips.filter((c) => ids.has(c.id)).map((c) => ({ ...c })));
  if (cut) deleteSelection(false);
}

export function paste() {
  const s = getState();
  if (!s.clipboard.length) return;
  let ids: string[] = [];
  s.edit((p) => {
    ids = pasteClips(p, s.clipboard, s.playhead);
  });
  s.set('selection', ids);
}

export function duplicateSelection() {
  const s = getState();
  const ids = withLinked(s.project, sel());
  const clips = s.project.clips.filter((c) => ids.has(c.id));
  if (!clips.length) return;
  const end = Math.max(...clips.map(clipEnd));
  let fresh: string[] = [];
  s.edit((p) => {
    fresh = pasteClips(p, clips, end);
  });
  s.set('selection', fresh);
}

export function nudgeSelection(frames: number) {
  const s = getState();
  if (!sel().length) return;
  s.edit((p) => moveClips(p, sel(), frames / p.fps));
}

export function toggleLink() {
  const s = getState();
  const ids = sel();
  if (!ids.length) return;
  const linked = ids.some((id) => findClip(s.project, id)?.linkId);
  s.edit((p) => (linked ? unlinkClips(p, ids) : linkClips(p, ids)));
}

export function closeGapsOnSelectedTracks() {
  const s = getState();
  const tracks = new Set(sel().map((id) => findClip(s.project, id)?.trackId).filter(Boolean) as string[]);
  if (!tracks.size) for (const t of s.project.tracks) tracks.add(t.id);
  s.edit((p) => {
    for (const t of tracks) closeGaps(p, t);
  });
}

// ---------- playhead ----------

export function stepFrames(n: number) {
  const s = getState();
  engine.pause();
  s.setPlayhead(clamp(snapToFrame(s.playhead, s.project.fps) + n / s.project.fps, 0, projectDuration(s.project)));
}

export function jumpToEdit(dir: 1 | -1) {
  const s = getState();
  const pts = [0, ...s.project.clips.flatMap((c) => [c.start, clipEnd(c)]), ...s.project.markers.map((m) => m.time)].sort((a, b) => a - b);
  const t = s.playhead;
  const next = dir > 0 ? pts.find((p) => p > t + 1e-3) : [...pts].reverse().find((p) => p < t - 1e-3);
  if (next != null) s.setPlayhead(next);
}

export function shuttle(dir: 'j' | 'k' | 'l') {
  const s = getState();
  if (dir === 'k') return engine.pause();
  const cur = s.playing ? engine.rate : 0;
  if (dir === 'l') engine.play(cur >= 1 ? Math.min(cur * 2, 8) : 1);
  else engine.play(cur <= -1 ? Math.max(cur * 2, -8) : -1);
}

/** Add a file made by the app (freeze frame, reversed clip) to the project. */
function addDerived(info: ProbeInfo): MediaItem {
  const s = getState();
  const existing = s.project.media.find((m) => m.path === info.path);
  if (existing) return existing;
  const m: MediaItem = { ...info, id: uid('med') };
  s.edit((p) => {
    p.media.push(m);
  });
  analyze(info);
  return m;
}

const errText = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** The selected video clip, or the top visible video clip under the playhead. */
function targetVideoClip() {
  const s = getState();
  const sel = s.selection.map((id) => s.project.clips.find((c) => c.id === id)).find((c) => c && !c.effect && s.project.tracks.find((t) => t.id === c.trackId)?.kind === 'video');
  if (sel) return sel;
  return videoLayersAt(s.project, s.playhead).filter((c) => !c.effect).pop();
}

/** Hold the current frame for 2 seconds: splits the clip and pushes everything after it. */
export async function freezeFrame(length = 2) {
  const s = getState();
  const c = targetVideoClip();
  const m = c && findMedia(s.project, c.mediaId);
  if (!c || !m || m.kind !== 'video' || s.playhead < c.start || s.playhead >= clipEnd(c)) {
    s.toast('Put the playhead over a video clip to freeze a frame');
    return;
  }
  const t = snapToFrame(s.playhead, s.project.fps);
  try {
    const info = await bridge().derive({ kind: 'freeze', path: m.path, at: Math.max(0, srcAt(c, t)) });
    const still = addDerived(info);
    let id = '';
    getState().edit((p) => {
      splitAt(p, t, [c.id]);
      rippleInsertGap(p, t, length);
      const clip = p.clips.find((x) => x.id === c.id)!;
      const placed = makeClip(findMedia(p, still.id)!, clip.trackId, t, {
        out: length, frame: clip.frame, scale: clip.scale, x: clip.x, y: clip.y, rotation: clip.rotation, mirror: clip.mirror, blurAmount: clip.blurAmount,
      });
      id = placed.id;
      p.clips.push(placed); // the gap was just opened, so nothing is covered
    });
    getState().set('selection', [id]);
  } catch (e) {
    getState().toast(`Freeze frame failed: ${errText(e)}`, 'error');
  }
}

/** Play the selected clip backwards (makes a reversed copy of its footage). Again to undo. */
export async function reverseClip() {
  const s = getState();
  const c = targetVideoClip();
  if (!c) {
    s.toast('Select a video clip to reverse');
    return;
  }
  const group = s.project.clips.filter((x) => x.id === c.id || (c.linkId && x.linkId === c.linkId));
  if (c.reversedFrom) {
    s.edit((p) => {
      for (const g of p.clips.filter((x) => group.some((y) => y.id === x.id))) {
        if (!g.reversedFrom) continue;
        Object.assign(g, { mediaId: g.reversedFrom.mediaId, in: g.reversedFrom.in, out: g.reversedFrom.out });
        delete g.reversedFrom;
      }
    });
    return;
  }
  const m = findMedia(s.project, c.mediaId);
  if (!m || m.kind !== 'video') return;
  s.toast('Reversing clip…');
  try {
    const info = await bridge().derive({ kind: 'reverse', path: m.path, start: c.in, duration: c.out - c.in, fps: m.fps });
    const rev = addDerived(info);
    getState().edit((p) => {
      for (const g of p.clips.filter((x) => group.some((y) => y.id === x.id))) {
        const len = g.out - g.in;
        g.reversedFrom = { mediaId: g.mediaId, in: g.in, out: g.out };
        g.mediaId = rev.id;
        g.in = 0;
        g.out = Math.min(len, rev.duration || len);
        delete g.keyframes; // keyframes were on the forward footage
      }
    });
    getState().toast('Clip reversed', 'success');
  } catch (e) {
    getState().toast(`Reverse failed: ${errText(e)}`, 'error');
  }
}

/** Find the beats in a clip's media (music works best). Cuts and clips then snap to them. */
export async function detectBeatsFor(mediaId: string) {
  const s = getState();
  const m = findMedia(s.project, mediaId);
  if (!m || !m.hasAudio) return;
  s.toast(`Finding beats in ${m.name}…`);
  try {
    const r = await bridge().detectBeats(m.path);
    if (!r.beats.length) {
      getState().toast(`No clear beat found in ${m.name}. Press M during playback to tap markers instead.`);
      return;
    }
    getState().patchMedia((x) => x.id === mediaId, { beats: r.beats, bpm: r.bpm });
    getState().toast(`${r.beats.length} beats found (${r.bpm} BPM). Clips and cuts now snap to them.`, 'success');
  } catch (e) {
    getState().toast(`Beat detection failed: ${errText(e)}`, 'error');
  }
}

/** Where a video clip's picture sits in the frame (project pixels) at a timeline time. */
function pictureRect(p: Project, c: import('./model/types').Clip, t: number) {
  const r = resolveClip(c, t);
  const m = findMedia(p, c.mediaId)!;
  const { w, h } = layerSize(r.frame === 'blur' ? { ...r, frame: 'fit' } : r, m.width, m.height, p.width, p.height);
  return { x: p.width / 2 + r.x * p.width - w / 2, y: p.height / 2 + r.y * p.height - h / 2, w, h };
}

/** The box a clip covers in the frame (project pixels). */
function clipBox(p: Project, c: import('./model/types').Clip, t: number) {
  const r = resolveClip(c, t);
  if (r.effect) return effectBox(r, p.width, p.height, 1);
  if (r.text) return textBox(r, p.width, p.height);
  return pictureRect(p, c, t);
}

/**
 * Motion tracking: follow what is under the selected blur box, text or image from the
 * playhead to the end of the clip, and keyframe its position to stay on it.
 */
export async function trackSelected() {
  const s = getState();
  const p = s.project;
  const target = p.clips.find((c) => c.id === s.selection[0]);
  const t0 = snapToFrame(s.playhead, p.fps);
  if (!target || t0 < target.start || t0 >= clipEnd(target)) {
    s.toast('Select a blur box, text or image and put the playhead over it to track motion');
    return;
  }
  // the footage underneath: the highest video clip below the target at the playhead
  const order = p.tracks.filter((t) => t.kind === 'video').map((t) => t.id);
  const below = videoLayersAt(p, t0).filter((c) => c.id !== target.id && !c.effect && !c.text && findMedia(p, c.mediaId)?.kind === 'video' && order.indexOf(c.trackId) > order.indexOf(target.trackId));
  const v = below[below.length - 1];
  if (!v) {
    s.toast('No video under this clip to track');
    return;
  }
  const m = findMedia(p, v.mediaId)!;
  const t1 = Math.min(clipEnd(target), clipEnd(v));
  const rect = pictureRect(p, v, t0);
  const box = clipBox(p, target, t0);
  const nb = { x: (box.x - rect.x) / rect.w, y: (box.y - rect.y) / rect.h, w: box.w / rect.w, h: box.h / rect.h };
  if (nb.w <= 0.005 || nb.h <= 0.005 || nb.x + nb.w < 0 || nb.y + nb.h < 0 || nb.x > 1 || nb.y > 1) {
    s.toast('Move the box over the thing you want to follow first');
    return;
  }
  const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
  const sb = { x: clamp01(nb.x), y: clamp01(nb.y), w: Math.min(nb.w, 1 - clamp01(nb.x)), h: Math.min(nb.h, 1 - clamp01(nb.y)) };
  const srcStart = srcAt(v, t0);
  const srcLen = Math.abs(srcAt(v, t1) - srcStart);
  s.toast(`Tracking ${(t1 - t0).toFixed(1)}s…`);
  try {
    const pts = await bridge().track({ path: m.proxy && s.useProxies ? m.proxy : m.path, start: srcStart, duration: srcLen, box: sb, fps: 30 });
    const startCenter = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const startTarget = resolveClip(target, t0);
    let lostAt: number | null = null;
    getState().edit((d) => {
      const tc = d.clips.find((c) => c.id === target.id);
      const vc = d.clips.find((c) => c.id === v.id);
      if (!tc || !vc) return;
      // clear old position keyframes in the tracked stretch
      const srcFrom = srcAt(tc, t0);
      const srcTo = srcAt(tc, t1);
      for (const prop of ['x', 'y'] as const) {
        if (tc.keyframes?.[prop]) tc.keyframes[prop] = tc.keyframes[prop]!.filter((k) => k.t < srcFrom - 1e-3 || k.t > srcTo + 1e-3);
      }
      pts.forEach((pt, i) => {
        if (i % 3 && i !== pts.length - 1) return; // a keyframe every 0.1 s is plenty
        if (pt.score < 0.35 && lostAt === null) lostAt = timeAtSrc(vc, pt.t);
        if (lostAt !== null) return;
        const T = timeAtSrc(vc, pt.t);
        const r = pictureRect(d, vc, T);
        const cx = r.x + pt.x * r.w;
        const cy = r.y + pt.y * r.h;
        upsertKeyframe(tc, 'x', srcAt(tc, T), startTarget.x + (cx - startCenter.x) / d.width, 'linear');
        upsertKeyframe(tc, 'y', srcAt(tc, T), startTarget.y + (cy - startCenter.y) / d.height, 'linear');
      });
    });
    const lost = lostAt as number | null;
    getState().toast(lost !== null ? `Tracked until ${shortTime(lost)}, then lost it. Move the box there and track again.` : 'Motion tracked. The position now follows it.', lost !== null ? 'info' : 'success');
  } catch (e) {
    getState().toast(`Tracking failed: ${errText(e)}`, 'error');
  }
}

export function addTextAtPlayhead(template = 'Title') {
  const s = getState();
  const t = TEXT_TEMPLATES.find((x) => x.name === template) ?? TEXT_TEMPLATES[0];
  let id = '';
  s.edit((p) => {
    id = addTextClip(p, snapToFrame(s.playhead, p.fps), { ...DEFAULT_TEXT, ...t.text }, t.length, t.clip);
  });
  s.set('selection', [id]);
}

/** Smooth out shaky footage (makes a stabilized copy of the clip's footage). Off restores it. */
export async function stabilizeClip(strength: number | null) {
  const s = getState();
  const c = targetVideoClip();
  if (!c) {
    s.toast('Select a video clip to stabilize');
    return;
  }
  const group = s.project.clips.filter((x) => x.id === c.id || (c.linkId && x.linkId === c.linkId));
  const restore = () =>
    getState().edit((p) => {
      for (const g of p.clips.filter((x) => group.some((y) => y.id === x.id))) {
        if (!g.stabilizedFrom) continue;
        Object.assign(g, { mediaId: g.stabilizedFrom.mediaId, in: g.stabilizedFrom.in, out: g.stabilizedFrom.out });
        delete g.stabilizedFrom;
      }
    });
  if (c.stabilizedFrom) restore();
  if (strength === null) return;
  const base = getState().project.clips.find((x) => x.id === c.id)!;
  const m = findMedia(getState().project, base.mediaId);
  if (!m || m.kind !== 'video') return;
  const len = Math.abs(base.out - base.in);
  getState().toast(`Stabilizing ${len.toFixed(0)}s of footage… this can take a while for long clips`);
  try {
    const info = await bridge().derive({ kind: 'stabilize', path: m.path, start: Math.min(base.in, base.out), duration: len, fps: m.fps, strength });
    const stab = addDerived(info);
    getState().edit((p) => {
      for (const g of p.clips.filter((x) => group.some((y) => y.id === x.id))) {
        const l = g.out - g.in;
        g.stabilizedFrom = { mediaId: g.mediaId, in: g.in, out: g.out, strength };
        g.mediaId = stab.id;
        g.in = 0;
        g.out = Math.min(l, stab.duration || l);
      }
    });
    getState().toast('Clip stabilized', 'success');
  } catch (e) {
    getState().toast(`Stabilize failed: ${errText(e)}`, 'error');
  }
}

/**
 * Remove the background (local AI) or key out a green/blue screen. The clip switches to a
 * transparent copy of its footage; null puts the original footage back.
 */
export async function cutoutClip(settings: CutoutOpts | null) {
  const s = getState();
  const c = targetVideoClip();
  if (!c) {
    s.toast('Select a video clip first');
    return;
  }
  const group = s.project.clips.filter((x) => x.id === c.id || (c.linkId && x.linkId === c.linkId));
  const groupIds = new Set(group.map((g) => g.id));
  if (c.cutoutFrom) {
    getState().edit((p) => {
      for (const g of p.clips.filter((x) => groupIds.has(x.id) && x.cutoutFrom)) {
        Object.assign(g, { mediaId: g.cutoutFrom!.mediaId, in: g.cutoutFrom!.in, out: g.cutoutFrom!.out });
        delete g.cutoutFrom;
      }
    });
  }
  if (settings === null) return;
  const base = getState().project.clips.find((x) => x.id === c.id)!;
  const m = findMedia(getState().project, base.mediaId);
  if (!m || m.kind !== 'video' || !m.hasVideo) {
    getState().toast('Background removal works on video clips');
    return;
  }
  const len = Math.abs(base.out - base.in);
  getState().set('cutoutBusy', { path: m.path, stage: 'cutout', fraction: 0 });
  try {
    const info = await bridge().cutout({ ...settings, path: m.path, start: Math.min(base.in, base.out), duration: len, fps: m.fps, width: m.width, height: m.height });
    const keyed = addDerived(info);
    getState().edit((p) => {
      for (const g of p.clips.filter((x) => groupIds.has(x.id))) {
        const l = g.out - g.in;
        g.cutoutFrom = { mediaId: g.mediaId, in: g.in, out: g.out, settings };
        g.mediaId = keyed.id;
        g.in = 0;
        g.out = Math.min(l, keyed.duration || l);
      }
    });
    getState().toast(settings.mode === 'ai' ? 'Background removed' : 'Screen color keyed out', 'success');
  } catch (e) {
    const msg = errText(e);
    getState().toast(msg === 'Cancelled' ? 'Background removal cancelled' : `Background removal failed: ${msg}`, msg === 'Cancelled' ? undefined : 'error');
  } finally {
    getState().set('cutoutBusy', null);
  }
}

/** AI upscale the clip's footage into a sharper copy; null puts the original footage back. */
export async function enhanceClip(settings: EnhanceOpts | null) {
  const s = getState();
  const c = targetVideoClip();
  if (!c) {
    s.toast('Select a video clip first');
    return;
  }
  const group = s.project.clips.filter((x) => x.id === c.id || (c.linkId && x.linkId === c.linkId));
  const groupIds = new Set(group.map((g) => g.id));
  if (c.enhancedFrom) {
    getState().edit((p) => {
      for (const g of p.clips.filter((x) => groupIds.has(x.id) && x.enhancedFrom)) {
        Object.assign(g, { mediaId: g.enhancedFrom!.mediaId, in: g.enhancedFrom!.in, out: g.enhancedFrom!.out });
        delete g.enhancedFrom;
      }
    });
  }
  if (settings === null) return;
  const base = getState().project.clips.find((x) => x.id === c.id)!;
  const m = findMedia(getState().project, base.mediaId);
  if (!m || !m.hasVideo || m.kind !== 'video') {
    getState().toast('Enhance works on video clips');
    return;
  }
  if (m.alpha) {
    getState().toast('Enhance the clip before removing its background');
    return;
  }
  const len = Math.abs(base.out - base.in);
  getState().set('cutoutBusy', { path: m.path, stage: 'enhance', fraction: 0 });
  try {
    const info = await bridge().enhance({ ...settings, path: m.path, start: Math.min(base.in, base.out), duration: len, fps: m.fps || 30, width: m.width, height: m.height });
    const up = addDerived(info);
    getState().edit((p) => {
      for (const g of p.clips.filter((x) => groupIds.has(x.id))) {
        const l = g.out - g.in;
        g.enhancedFrom = { mediaId: g.mediaId, in: g.in, out: g.out, settings };
        g.mediaId = up.id;
        g.in = 0;
        g.out = Math.min(l, up.duration || l);
      }
    });
    getState().toast('Clip enhanced', 'success');
  } catch (e) {
    const msg = errText(e);
    getState().toast(msg === 'Cancelled' ? 'Enhance cancelled' : `Enhance failed: ${msg}`, msg === 'Cancelled' ? undefined : 'error');
  } finally {
    getState().set('cutoutBusy', null);
  }
}

/** Put a built-in sticker on top of the video at the playhead. */
export async function addStickerAtPlayhead(file: string) {
  const s = getState();
  let media = s.project.media.find((m) => m.path === file);
  if (!media) {
    const [r] = await bridge().probe([file]);
    if (!r.ok) {
      s.toast(`Sticker failed: ${r.error}`, 'error');
      return;
    }
    media = { ...r.info, id: uid('med') };
    const m = media;
    getState().edit((p) => {
      p.media.push(m);
    });
  }
  let id = '';
  const m = media;
  getState().edit((p) => {
    id = addStickerClip(p, m, snapToFrame(getState().playhead, p.fps));
  });
  getState().set('selection', [id]);
}

/** Put a removed piece back at the playhead, pushing everything after it. */
export function restorePiece(id: string, at?: number) {
  const s = getState();
  const piece = s.project.removed?.find((r) => r.id === id);
  const m = piece && findMedia(s.project, piece.mediaId);
  if (!piece || !m) return;
  const t = snapToFrame(at ?? s.playhead, s.project.fps);
  const track = m.kind === 'audio' ? tracksOfKind(s.project, 'audio')[0] : tracksOfKind(s.project, 'video').slice(-1)[0];
  let ids: string[] = [];
  s.edit((p) => {
    rippleInsertGap(p, t, piece.out - piece.in);
    ids = placeMedia(p, findMedia(p, m.id)!, track.id, t, { in: piece.in, out: piece.out });
    p.removed = (p.removed ?? []).filter((r) => r.id !== id);
  });
  s.set('selection', ids);
}

export function addBlurBoxAtPlayhead() {
  const s = getState();
  let id = '';
  s.edit((p) => {
    id = addBlurBox(p, snapToFrame(s.playhead, p.fps));
  });
  s.set('selection', [id]);
  s.toast('Blur box added. Drag it in the preview over what you want hidden.');
}

export function addMarker() {
  const s = getState();
  s.edit((p) => {
    p.markers.push({ id: uid('mrk'), time: s.playhead, label: `Marker ${p.markers.length + 1}`, color: '#e11d2e' });
  });
}

// ---------- dead space ----------

export interface DeadSpaceOptions {
  noiseDb: number;
  minSilence: number;
  padding: number;
  /** Track whose audio decides what is quiet. */
  trackId: string;
  /** Tracks that get cut. */
  cutTracks: string[];
}

/** Find quiet ranges on the timeline (not yet removed). */
export async function findDeadSpace(o: DeadSpaceOptions): Promise<[number, number][]> {
  const s = getState();
  const p = s.project;
  const ranges: [number, number][] = [];
  const clips = p.clips.filter((c) => c.trackId === o.trackId).sort((a, b) => a.start - b.start);
  for (const c of clips) {
    const m = findMedia(p, c.mediaId);
    if (!m || !m.hasAudio || m.missing) continue;
    if (c.ramp && c.ramp.length >= 2) continue; // ramped clips are silent
    const lo = Math.min(c.in, c.out);
    const quiet = await bridge().detectSilence({ path: m.path, start: lo, duration: Math.abs(c.out - c.in), noiseDb: o.noiseDb, minSilence: o.minSilence });
    for (const [qs, qe] of quiet) {
      // convert source time to timeline time and keep padding around the sound
      const s0 = timeAtSrc(c, qs) + o.padding;
      const e0 = timeAtSrc(c, qe) - o.padding;
      const s1 = Math.max(s0, c.start);
      const e1 = Math.min(e0, clipEnd(c));
      if (e1 - s1 >= 1 / p.fps) ranges.push([snapToFrame(s1, p.fps), snapToFrame(e1, p.fps)]);
    }
  }
  return ranges;
}

export function removeDeadSpace(ranges: [number, number][], cutTracks: string[]) {
  const s = getState();
  let removed = 0;
  s.edit((p) => {
    // remember what is cut (from the video, or the audio if there is no video) so it can be put back
    const pieces: RemovedPiece[] = [];
    const trackSet = new Set(cutTracks);
    for (const [a, b] of ranges) {
      const under = p.clips.filter((c) => trackSet.has(c.trackId) && !c.effect && !c.text && c.start < b && clipEnd(c) > a);
      const pick = under.find((c) => findTrack(p, c.trackId)?.kind === 'video') ?? under[0];
      if (!pick) continue;
      const s0 = srcAt(pick, Math.max(a, pick.start));
      const s1 = srcAt(pick, Math.min(b, clipEnd(pick)));
      pieces.push({ id: uid('rm'), mediaId: pick.mediaId, in: Math.min(s0, s1), out: Math.max(s0, s1), at: a });
    }
    removed = rippleRemoveRanges(p, ranges, trackSet);
    p.removed = [...pieces, ...(p.removed ?? [])].slice(0, 500);
  });
  s.toast(`Removed ${removed.toFixed(1)}s of dead space. Drag clip edges to bring any of it back.`, 'success');
}

// ---------- export (runs in the background) ----------

export async function runExportJob(job: import('./lib/bridge').ExportJob) {
  const s = getState();
  if (s.exportState.running) return;
  s.set('exportState', { running: true, fraction: 0, message: 'Starting', done: null });
  const off = bridge().onExportProgress((p) =>
    getState().set('exportState', { ...getState().exportState, fraction: p.fraction, message: p.message ?? getState().exportState.message }),
  );
  try {
    const r = await bridge().startExport(job);
    getState().set('exportState', { running: false, fraction: 1, message: 'Export finished', done: r.outFile });
    getState().toast(`Export finished: ${r.outFile.split(/[\\/]/).pop()}`, 'success');
  } catch (e) {
    const msg = errText(e);
    const cancelled = /cancel/i.test(msg);
    if (!cancelled) getState().toast(`Export failed: ${msg}`, 'error');
    getState().set('exportState', { running: false, fraction: 0, message: cancelled ? 'Cancelled' : 'Failed', done: null });
  } finally {
    off();
  }
}
