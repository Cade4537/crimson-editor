// Speed math for export. Mirrors the speed section of src/model/types.ts.

const hasRamp = (c) => !!c.ramp && c.ramp.length >= 2;

function rampValue(r, u) {
  if (u <= r[0].u) return r[0].v;
  for (let i = 0; i < r.length - 1; i++) {
    const a = r[i];
    const b = r[i + 1];
    if (u <= b.u) return a.v + ((b.v - a.v) * (u - a.u)) / Math.max(1e-9, b.u - a.u);
  }
  return r[r.length - 1].v;
}

function rampArea(r, u) {
  if (u <= 0) return u * r[0].v;
  let area = 0;
  let prevU = 0;
  let prevV = rampValue(r, 0);
  for (const p of r) {
    if (p.u <= 0) continue;
    const upto = Math.min(p.u, u);
    const v = rampValue(r, upto);
    area += ((prevV + v) / 2) * (upto - prevU);
    prevU = upto;
    prevV = v;
    if (upto >= u) return area;
  }
  return area + (u - prevU) * r[r.length - 1].v;
}

const avgSpeed = (c) => (hasRamp(c) ? Math.max(0.01, rampArea(c.ramp, 1)) : Math.max(0.01, c.speed || 1));
const clipDuration = (c) => (c.out - c.in) / avgSpeed(c);
const clipEnd = (c) => c.start + clipDuration(c);

function srcAt(c, t) {
  if (!hasRamp(c)) return c.in + (t - c.start) * (c.speed || 1);
  const D = clipDuration(c);
  return c.in + D * rampArea(c.ramp, (t - c.start) / D);
}

function subRamp(r, u0, u1) {
  const us = [u0, ...r.map((p) => p.u).filter((u) => u > u0 && u < u1), u1];
  return us.map((u) => ({ u: (u - u0) / (u1 - u0), v: rampValue(r, u) }));
}

/** Copy of a clip covering timeline times t0..t1 of its footage (see reshape in types.ts). */
function reshaped(c, t0, t1) {
  const out = { ...c, in: srcAt(c, t0), out: srcAt(c, t1), start: t0 };
  if (hasRamp(c)) {
    const D = clipDuration(c);
    out.ramp = subRamp(c.ramp, (t0 - c.start) / D, (t1 - c.start) / D);
  }
  return out;
}

module.exports = { hasRamp, avgSpeed, clipDuration, clipEnd, srcAt, reshaped };
