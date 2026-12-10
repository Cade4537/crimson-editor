// Everything the exporter needs that is computed in the editor: color math and mask images.
import type { Project } from '../model/types';
import { findMedia } from '../model/ops';
import { lookMath, maskPng } from './look';

export function prepareExport(p: Project): { project: Project; masks: Record<string, string> } {
  const masks: Record<string, string> = {};
  const clips = p.clips.map((c) => {
    const extra: Record<string, unknown> = {};
    const lm = lookMath(c.look);
    if (lm) extra._look = lm;
    if (c.look?.lut) extra._lut = { path: c.look.lut.path, intensity: c.look.lut.intensity };
    if (c.mask) {
      const m = findMedia(p, c.mediaId);
      if (m && m.width && m.height) {
        const k = Math.min(1, 1280 / Math.max(m.width, m.height));
        masks[c.id] = maskPng(c.mask, Math.round(m.width * k), Math.round(m.height * k));
      }
    }
    return { ...c, ...extra };
  });
  return { project: { ...p, clips }, masks };
}
