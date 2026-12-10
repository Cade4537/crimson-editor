// 3D LUTs in the .cube format (Adobe/Resolve): read, blend with the original by intensity, write.
// Intensity is baked into the table (mix with an identity table), so the preview and FFmpeg's
// lut3d filter both blend exactly the same way.
const MAX_SIZE = 65;

function parseCube(text) {
  let size = 0;
  let min = [0, 0, 0];
  let max = [1, 1, 1];
  let title = '';
  const values = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (key === 'TITLE') title = line.slice(5).trim().replace(/^"|"$/g, '');
    else if (key === 'LUT_3D_SIZE') size = Number(parts[1]);
    else if (key === 'LUT_1D_SIZE') throw new Error('This is a 1D LUT. Only 3D LUTs (.cube) are supported.');
    else if (key === 'DOMAIN_MIN') min = parts.slice(1, 4).map(Number);
    else if (key === 'DOMAIN_MAX') max = parts.slice(1, 4).map(Number);
    else if (/^[-+.\deE]/.test(parts[0]) && parts.length >= 3) values.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
  }
  if (!Number.isInteger(size) || size < 2 || size > MAX_SIZE) throw new Error(`Not a usable 3D LUT (size ${size || 'missing'})`);
  if (values.length !== size ** 3 * 3) throw new Error(`The LUT is incomplete (${values.length / 3} of ${size ** 3} entries)`);
  if (values.some((v) => !Number.isFinite(v)) || [...min, ...max].some((v) => !Number.isFinite(v))) throw new Error('The LUT has unreadable numbers');
  return { title, size, min, max, data: Float32Array.from(values) };
}

/** Mix the table with "no change" by intensity (0 = original, 1 = full LUT). Red changes fastest. */
function bake(lut, intensity) {
  const k = Math.max(0, Math.min(1, intensity));
  const { size: n, min, max, data } = lut;
  const out = new Float32Array(data.length);
  let i = 0;
  for (let b = 0; b < n; b++) {
    for (let g = 0; g < n; g++) {
      for (let r = 0; r < n; r++) {
        const id = [r, g, b];
        for (let c = 0; c < 3; c++, i++) {
          const ident = min[c] + (id[c] / (n - 1)) * (max[c] - min[c]);
          out[i] = ident + (data[i] - ident) * k;
        }
      }
    }
  }
  return out;
}

function toCube(lut, data = lut.data, title = lut.title) {
  const lines = [];
  if (title) lines.push(`TITLE "${title.replace(/"/g, '')}"`);
  lines.push(`LUT_3D_SIZE ${lut.size}`);
  lines.push(`DOMAIN_MIN ${lut.min.join(' ')}`, `DOMAIN_MAX ${lut.max.join(' ')}`);
  for (let i = 0; i < data.length; i += 3) lines.push(`${data[i].toFixed(5)} ${data[i + 1].toFixed(5)} ${data[i + 2].toFixed(5)}`);
  return `${lines.join('\n')}\n`;
}

module.exports = { parseCube, bake, toCube, MAX_SIZE };
