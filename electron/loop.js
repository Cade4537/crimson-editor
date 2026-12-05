// Looping animations for stickers, text, images and video (bounce, pulse, wiggle...).
// value(): numbers for one moment. expr(): the same math as an FFmpeg expression of T.
// Keep in step with src/lib/loop.ts (a test checks they agree).
const KINDS = ['bounce', 'pulse', 'heartbeat', 'wiggle', 'spin', 'float'];

function value(loop, T) {
  const none = { dx: 0, dy: 0, scale: 1, rot: 0 };
  if (!loop || !KINDS.includes(loop.kind)) return none;
  const f = loop.speed || 1;
  const a = loop.amount ?? 0.5;
  const p = 2 * Math.PI * f * T;
  const beat = (x) => Math.pow(Math.max(0, Math.sin(x)), 8);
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

const n = (v) => (Math.round(v * 1e6) / 1e6).toString();

/** Same as value() but as FFmpeg expressions of T (an expression for clip time in seconds). */
function expr(loop, T) {
  const none = { dx: '0', dy: '0', scale: '1', rot: '0', maxScale: 1 };
  if (!loop || !KINDS.includes(loop.kind)) return none;
  const f = loop.speed || 1;
  const a = loop.amount ?? 0.5;
  const p = `(${n(2 * Math.PI * f)}*${T})`;
  const beat = (x) => `pow(max(0,sin(${x})),8)`;
  switch (loop.kind) {
    case 'bounce': return { ...none, dy: `(${n(-0.06 * a)}*abs(sin(${n(Math.PI * f)}*${T})))` };
    case 'pulse': return { ...none, scale: `(1+${n(0.15 * a)}*(0.5-0.5*cos(${p})))`, maxScale: 1 + 0.15 * a };
    case 'heartbeat': return { ...none, scale: `(1+${n(0.18 * a)}*(${beat(p)}+0.6*${beat(`${p}-0.9`)}))`, maxScale: 1 + 0.29 * a };
    case 'wiggle': return { ...none, rot: `(${n(12 * a)}*sin(${p}))` };
    case 'spin': return { ...none, rot: `(${n(360 * f)}*${T})` };
    case 'float': return { ...none, dx: `(${n(0.012 * a)}*sin(${p}/2))`, dy: `(${n(0.025 * a)}*sin(${p}))` };
  }
  return none;
}

module.exports = { KINDS, value, expr };
