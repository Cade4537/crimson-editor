import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import { loopMotion, LOOP_KINDS } from '../src/lib/loop';

const require = createRequire(import.meta.url);
const loop = require('../electron/loop.js');

describe('loop animations', () => {
  it('preview and export math agree', () => {
    for (const { id } of LOOP_KINDS) {
      for (const T of [0, 0.13, 0.5, 1.37, 4.2]) {
        const spec = { kind: id, speed: 1.3, amount: 0.7 };
        const a = loopMotion(spec, T);
        const b = loop.value(spec, T);
        for (const k of ['dx', 'dy', 'scale', 'rot'] as const) expect(b[k]).toBeCloseTo(a[k], 9);
        // the FFmpeg expression form, evaluated with JS math, gives the same numbers too
        const e = loop.expr(spec, 'T');
        for (const k of ['dx', 'dy', 'scale', 'rot'] as const) {
          const js = e[k].replace(/abs|sin|cos|max|pow/g, (m: string) => `Math.${m}`);
          // eslint-disable-next-line no-new-func
          expect(new Function('T', `return ${js}`)(T)).toBeCloseTo(a[k], 4);
        }
      }
    }
  });
  it('no loop changes nothing', () => {
    expect(loopMotion(undefined, 2)).toEqual({ dx: 0, dy: 0, scale: 1, rot: 0 });
  });
});
