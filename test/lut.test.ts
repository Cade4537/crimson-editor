import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const { parseCube, bake, toCube } = require('../electron/lut.js');

const identity = (n: number) => {
  const v: number[] = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) v.push(r / (n - 1), g / (n - 1), b / (n - 1));
  return v;
};

describe('LUT files', () => {
  it('reads a .cube with comments, a title and Windows line endings', () => {
    const text = `# made by hand\r\nTITLE "Test"\r\nLUT_3D_SIZE 2\r\n${identity(2).map((v, i) => (i % 3 === 2 ? `${v}\r\n` : `${v} `)).join('')}`;
    const l = parseCube(text);
    expect(l.title).toBe('Test');
    expect(l.size).toBe(2);
    expect([...l.data]).toEqual(identity(2));
  });
  it('turns away 1D and broken tables', () => {
    expect(() => parseCube('LUT_1D_SIZE 1024\n0 0 0\n')).toThrow(/1D/);
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n')).toThrow(/incomplete/);
  });
  it('strength 0 is no change, 1 is the full table, and it survives writing out', () => {
    const l = parseCube(fs.readFileSync(path.join(__dirname, '../assets/luts/mono.cube'), 'utf8'));
    const none = bake(l, 0);
    const id = identity(l.size);
    for (let i = 0; i < id.length; i += 97) expect(none[i]).toBeCloseTo(id[i], 6);
    const full = bake(l, 1);
    for (let i = 0; i < id.length; i += 97) expect(full[i]).toBeCloseTo(l.data[i], 6);
    const again = parseCube(toCube(l, bake(l, 0.5)));
    for (let i = 0; i < id.length; i += 97) expect(again.data[i]).toBeCloseTo((id[i] + l.data[i]) / 2, 4);
  });
  it('every built-in LUT is valid', () => {
    const list = JSON.parse(fs.readFileSync(path.join(__dirname, '../assets/luts/luts.json'), 'utf8'));
    expect(list.length).toBeGreaterThanOrEqual(8);
    for (const e of list) expect(parseCube(fs.readFileSync(path.join(__dirname, '../assets/luts', e.file), 'utf8')).size).toBe(33);
  });
});
