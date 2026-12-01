const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, '0');

/** HH:MM:SS:FF timecode. */
export function timecode(t: number, fps: number): string {
  const frames = Math.round(Math.max(0, t) * fps);
  const f = frames % Math.round(fps);
  const s = Math.floor(frames / Math.round(fps));
  return `${pad(s / 3600)}:${pad((s / 60) % 60)}:${pad(s % 60)}:${pad(f)}`;
}

/** Short time like 1:05 or 1:02:05. */
export function shortTime(t: number): string {
  const s = Math.floor(Math.max(0, t));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s / 60) % 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

export const snapToFrame = (t: number, fps: number) => Math.round(t * fps) / fps;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
