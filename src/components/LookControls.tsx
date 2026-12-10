import { useEffect, useState } from 'react';
import { getState, useStore } from '../store';
import { bridge } from '../lib/bridge';
import { loadLut } from '../lib/lutgl';
import type { BlendMode, Clip, ClipFx, Look, MaskShape, MaskSpec, Project } from '../model/types';
import { BLEND_MODES, DEFAULT_LOOK, FILTERS } from '../lib/look';
import { Slider } from './Inspector';

const FX: { id: keyof ClipFx; label: string }[] = [
  { id: 'blur', label: 'Blur' },
  { id: 'shake', label: 'Camera shake' },
  { id: 'vhs', label: 'VHS' },
  { id: 'glitch', label: 'Glitch' },
  { id: 'vignette', label: 'Vignette' },
];

const SHAPES: { id: MaskShape; label: string }[] = [
  { id: 'rect', label: 'Box' },
  { id: 'rounded', label: 'Rounded' },
  { id: 'ellipse', label: 'Circle' },
  { id: 'heart', label: 'Heart' },
  { id: 'star', label: 'Star' },
  { id: 'split', label: 'Split' },
  { id: 'filmstrip', label: 'Filmstrip' },
];

const pct = (v: number) => `${Math.round(v * 100)}%`;

let builtinCache: { id: string; name: string; path: string }[] | null = null;
const errText = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

/** Color filters, adjustments, effects, mask and blend mode for video and image clips. */
export default function LookControls({ clip }: { clip: Clip }) {
  const edit = useStore((s) => s.edit);
  const selection = useStore((s) => s.selection);
  const targets = (p: Project) => p.clips.filter((c) => selection.includes(c.id) && !c.effect);
  const each = (fn: (c: Clip) => void) => (p: Project) => targets(p).forEach(fn);
  const look = clip.look ?? DEFAULT_LOOK;
  const setLook = (fn: (l: Look) => void) => each((c) => {
    c.look = { ...(c.look ?? DEFAULT_LOOK) };
    fn(c.look);
  });
  const fx = clip.fx ?? {};
  const mask = clip.mask;
  const setMask = (fn: (m: MaskSpec) => void) => each((c) => {
    if (c.mask) fn(c.mask);
  });
  const [builtins, setBuiltins] = useState(builtinCache ?? []);
  useEffect(() => {
    if (!builtinCache) bridge().builtinLuts().then((l) => setBuiltins((builtinCache = l))).catch(() => {});
  }, []);
  const lut = look.lut;
  const useLut = async (path: string, name: string) => {
    try {
      await loadLut(path);
    } catch (e) {
      getState().toast(`That LUT can't be used: ${errText(e)}`, 'error');
      return;
    }
    edit(setLook((l) => (l.lut = { path, name, intensity: l.lut?.intensity ?? 1 })));
  };
  const importLut = async () => {
    const file = await bridge().pickLut();
    if (file) await useLut(file, file.split(/[\\/]/).pop()!.replace(/\.cube$/i, ''));
  };
  const custom = lut && !builtins.some((b) => b.path === lut.path);
  return (
    <>
      <div className="section">LUT</div>
      <div className="tr-grid">
        <button className={!lut ? 'active' : ''} onClick={() => edit(setLook((l) => delete l.lut))}>None</button>
        {builtins.map((b) => (
          <button key={b.id} className={lut?.path === b.path ? 'active' : ''} onClick={() => useLut(b.path, b.name)}>{b.name}</button>
        ))}
        {custom && <button className="active" title={lut.path}>{lut.name}</button>}
        <button title="Use your own .cube LUT file" onClick={importLut}>Import .cube</button>
      </div>
      {lut && <Slider label="LUT strength" value={lut.intensity} min={0} max={1} step={0.01} format={pct} onChange={(p, v) => setLook((l) => l.lut && (l.lut = { ...l.lut, intensity: v }))(p)} />}

      <div className="section">Filter</div>
      <div className="tr-grid">
        <button className={!look.filter ? 'active' : ''} onClick={() => edit(setLook((l) => (l.filter = null)))}>None</button>
        {Object.entries(FILTERS).map(([id, f]) => (
          <button key={id} className={look.filter === id ? 'active' : ''} onClick={() => edit(setLook((l) => { l.filter = id; l.intensity = l.intensity || 1; }))}>{f.name}</button>
        ))}
      </div>
      {look.filter && <Slider label="Filter strength" value={look.intensity} min={0} max={1} step={0.01} format={pct} onChange={(p, v) => setLook((l) => (l.intensity = v))(p)} />}
      <div className="row">
        <Slider label="Brightness" value={look.brightness} min={0.3} max={2} step={0.01} format={pct} onChange={(p, v) => setLook((l) => (l.brightness = v))(p)} />
        <Slider label="Contrast" value={look.contrast} min={0.3} max={2} step={0.01} format={pct} onChange={(p, v) => setLook((l) => (l.contrast = v))(p)} />
      </div>
      <div className="row">
        <Slider label="Saturation" value={look.saturation} min={0} max={2.5} step={0.01} format={pct} onChange={(p, v) => setLook((l) => (l.saturation = v))(p)} />
        <Slider label="Temperature" value={look.temperature} min={-1} max={1} step={0.01} format={(v) => (v > 0 ? `+${Math.round(v * 100)} warm` : v < 0 ? `${Math.round(v * 100)} cool` : '0')} onChange={(p, v) => setLook((l) => (l.temperature = v))(p)} />
      </div>
      {clip.look && <button style={{ width: '100%', marginBottom: 10 }} onClick={() => edit(each((c) => delete c.look))}>Reset color</button>}

      <div className="section">Effects</div>
      {FX.map((f) => (
        <div key={f.id} className="fx-row">
          <label className="color">
            <input type="checkbox" checked={(fx[f.id] ?? 0) > 0} onChange={(e) => edit(each((c) => { c.fx = { ...(c.fx ?? {}), [f.id]: e.target.checked ? 0.5 : 0 }; }))} />
            {f.label}
          </label>
          {(fx[f.id] ?? 0) > 0 && (
            <Slider label="" value={fx[f.id] ?? 0} min={0.05} max={1} step={0.01} format={pct} onChange={(p, v) => each((c) => { c.fx = { ...(c.fx ?? {}), [f.id]: v }; })(p)} />
          )}
        </div>
      ))}

      <div className="section">Mask</div>
      <div className="tr-grid">
        <button className={!mask ? 'active' : ''} onClick={() => edit(each((c) => delete c.mask))}>None</button>
        {SHAPES.map((sh) => (
          <button key={sh.id} className={mask?.shape === sh.id ? 'active' : ''}
            onClick={() => edit(each((c) => { c.mask = { ...(c.mask ?? { w: 0.6, h: 0.6, x: 0, y: 0, feather: 0, invert: false }), shape: sh.id }; }))}>{sh.label}</button>
        ))}
      </div>
      {mask && (
        <>
          {mask.shape !== 'split' && (
            <div className="row">
              <Slider label="Width" value={mask.w} min={0.05} max={1.5} step={0.01} format={pct} onChange={(p, v) => setMask((m) => (m.w = v))(p)} />
              <Slider label="Height" value={mask.h} min={0.05} max={1.5} step={0.01} format={pct} onChange={(p, v) => setMask((m) => (m.h = v))(p)} />
            </div>
          )}
          <div className="row">
            <Slider label="Position X" value={mask.x} min={-0.5} max={0.5} step={0.005} format={pct} onChange={(p, v) => setMask((m) => (m.x = v))(p)} />
            <Slider label="Position Y" value={mask.y} min={-0.5} max={0.5} step={0.005} format={pct} onChange={(p, v) => setMask((m) => (m.y = v))(p)} />
          </div>
          <div className="row">
            <Slider label="Soft edge" value={mask.feather} min={0} max={0.2} step={0.005} format={pct} onChange={(p, v) => setMask((m) => (m.feather = v))(p)} />
            <label className="color" style={{ marginTop: 8 }}><input type="checkbox" checked={mask.invert} onChange={(e) => edit(setMask((m) => (m.invert = e.target.checked)))} /> Invert</label>
          </div>
        </>
      )}

      <div className="section">Blend</div>
      <select style={{ width: '100%', marginBottom: 12 }} value={clip.blend ?? 'normal'} onChange={(e) => edit(each((c) => { c.blend = e.target.value as BlendMode; }))}>
        {BLEND_MODES.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
      </select>
    </>
  );
}
