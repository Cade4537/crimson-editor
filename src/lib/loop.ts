// Looping animations (bounce, pulse, wiggle...). Same math as electron/loop.js, which the exporter uses.
import type { LoopAnim } from '../model/types';

export const LOOP_KINDS: { id: LoopAnim['kind']; label: string }[] = [
  { id: 'bounce', label: 'Bounce' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'heartbeat', label: 'Heartbeat' },
  { id: 'wiggle', label: 'Wiggle' },
  { id: 'spin', label: 'Spin' },
  { id: 'float', label: 'Float' },
];

/** Offsets (fractions of the frame), extra scale and extra rotation (degrees) at clip time T. */
export function loopMotion(loop: LoopAnim | undefined, T: number) {
  const none = { dx: 0, dy: 0, scale: 1, rot: 0 };
  if (!loop) return none;
  const f = loop.speed || 1;
  const a = loop.amount ?? 0.5;
  const p = 2 * Math.PI * f * T;
  const beat = (x: number) => Math.pow(Math.max(0, Math.sin(x)), 8);
  switch (loop.kind) {
    case 'bounce': return { ...none, dy: -0.06 * a * Math.abs(Math.sin(Math.PI * f * T)) };
    case 'pulse': return { ...none, scale: 1 + 0.15 * a * (0.5 - 0.5 * Math.cos(p)) };
    case 'heartbeat': return { ...none, scale: 1 + 0.18 * a * (beat(p) + 0.6 * beat(p - 0.9)) };
    case 'wiggle': return { ...none, rot: 12 * a * Math.sin(p) };
    case 'spin': return { ...none, rot: 360 * f * T };
    case 'float': return { ...none, dx: 0.012 * a * Math.sin(p / 2), dy: 0.025 * a * Math.sin(p) };
  }
  return none;
}
