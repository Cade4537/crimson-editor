// Helpers for reaching media files from the UI.

/** URL the UI uses to load a local file (served by the main process, with seeking support). */
export const mediaUrl = (path: string) => `crimson-media://local/${encodeURIComponent(path)}`;

export interface Peaks {
  rate: number;
  data: Uint8Array;
}

const peaksCache = new Map<string, Promise<Peaks | null>>();

export function loadPeaks(path: string): Promise<Peaks | null> {
  let p = peaksCache.get(path);
  if (!p) {
    p = fetch(mediaUrl(path))
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j) return null;
        const bin = atob(j.data);
        const data = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
        return { rate: j.rate, data };
      })
      .catch(() => null);
    peaksCache.set(path, p);
  }
  return p;
}

/** Already-loaded peaks, or undefined while loading. */
export const peaksReady = new Map<string, Peaks>();
export function usePeaksPreload(path?: string, onReady?: () => void) {
  if (!path || peaksReady.has(path)) return;
  loadPeaks(path).then((pk) => {
    if (pk) {
      peaksReady.set(path, pk);
      onReady?.();
    }
  });
}

const imageCache = new Map<string, HTMLImageElement>();
export function cachedImage(path: string, onLoad?: () => void): HTMLImageElement {
  let img = imageCache.get(path);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.crossOrigin = 'anonymous';
    img.src = mediaUrl(path);
    imageCache.set(path, img);
  }
  if (onLoad && !img.complete) img.addEventListener('load', onLoad, { once: true });
  return img;
}
