// Keyboard shortcuts. Every command has an id, a label and a default key; users can rebind
// any of them in the Shortcuts window (saved to settings).
import * as A from '../actions';
import { engine } from './playback';
import { getState } from '../store';
import { bridge } from './bridge';

export interface Command {
  id: string;
  label: string;
  group: string;
  key: string;
  run: () => void;
}

const s = () => getState();

export const commands: Command[] = [
  { id: 'play', label: 'Play / pause', group: 'Playback', key: 'Space', run: () => engine.toggle() },
  { id: 'shuttle-back', label: 'Play backward (press again for faster)', group: 'Playback', key: 'J', run: () => A.shuttle('j') },
  { id: 'shuttle-stop', label: 'Stop', group: 'Playback', key: 'K', run: () => A.shuttle('k') },
  { id: 'shuttle-fwd', label: 'Play forward (press again for faster)', group: 'Playback', key: 'L', run: () => A.shuttle('l') },
  { id: 'frame-back', label: 'Back one frame', group: 'Playback', key: 'ArrowLeft', run: () => A.stepFrames(-1) },
  { id: 'frame-fwd', label: 'Forward one frame', group: 'Playback', key: 'ArrowRight', run: () => A.stepFrames(1) },
  { id: 'back-10', label: 'Back 10 frames', group: 'Playback', key: 'Shift+ArrowLeft', run: () => A.stepFrames(-10) },
  { id: 'fwd-10', label: 'Forward 10 frames', group: 'Playback', key: 'Shift+ArrowRight', run: () => A.stepFrames(10) },
  { id: 'prev-edit', label: 'Previous edit point', group: 'Playback', key: 'ArrowUp', run: () => A.jumpToEdit(-1) },
  { id: 'next-edit', label: 'Next edit point', group: 'Playback', key: 'ArrowDown', run: () => A.jumpToEdit(1) },
  { id: 'home', label: 'Go to start', group: 'Playback', key: 'Home', run: () => s().setPlayhead(0) },
  { id: 'in', label: 'Set in point', group: 'Playback', key: 'I', run: () => s().set('inPoint', s().playhead) },
  { id: 'out', label: 'Set out point', group: 'Playback', key: 'O', run: () => s().set('outPoint', s().playhead) },
  { id: 'clear-inout', label: 'Clear in and out', group: 'Playback', key: 'Alt+X', run: () => { s().set('inPoint', null); s().set('outPoint', null); } },

  { id: 'select-tool', label: 'Selection tool', group: 'Editing', key: 'V', run: () => s().setTool('select') },
  { id: 'razor-tool', label: 'Razor tool', group: 'Editing', key: 'C', run: () => s().setTool('razor') },
  { id: 'split', label: 'Split at playhead', group: 'Editing', key: 'S', run: A.splitAtPlayhead },
  { id: 'split-alt', label: 'Split at playhead', group: 'Editing', key: 'Ctrl+K', run: A.splitAtPlayhead },
  { id: 'delete', label: 'Delete', group: 'Editing', key: 'Delete', run: () => A.deleteSelection(false) },
  { id: 'delete-bs', label: 'Delete', group: 'Editing', key: 'Backspace', run: () => A.deleteSelection(false) },
  { id: 'ripple-delete', label: 'Ripple delete', group: 'Editing', key: 'Shift+Delete', run: () => A.deleteSelection(true) },
  { id: 'ripple-delete-bs', label: 'Ripple delete', group: 'Editing', key: 'Shift+Backspace', run: () => A.deleteSelection(true) },
  { id: 'close-gaps', label: 'Close gaps', group: 'Editing', key: 'Shift+G', run: A.closeGapsOnSelectedTracks },
  { id: 'nudge-left', label: 'Nudge clip left one frame', group: 'Editing', key: 'Alt+ArrowLeft', run: () => A.nudgeSelection(-1) },
  { id: 'nudge-right', label: 'Nudge clip right one frame', group: 'Editing', key: 'Alt+ArrowRight', run: () => A.nudgeSelection(1) },
  { id: 'link', label: 'Link / unlink audio and video', group: 'Editing', key: 'Ctrl+L', run: A.toggleLink },
  { id: 'reverse', label: 'Reverse clip', group: 'Editing', key: 'Ctrl+R', run: A.reverseClip },
  { id: 'freeze', label: 'Freeze frame (2 seconds)', group: 'Editing', key: 'Shift+F', run: () => A.freezeFrame() },
  { id: 'text', label: 'Add text', group: 'Editing', key: 'T', run: () => A.addTextAtPlayhead() },
  { id: 'blur-box', label: 'Add blur box', group: 'Editing', key: 'B', run: A.addBlurBoxAtPlayhead },
  { id: 'marker', label: 'Add marker', group: 'Editing', key: 'M', run: A.addMarker },
  { id: 'ripple-trim', label: 'Toggle ripple trim', group: 'Editing', key: 'R', run: () => s().set('rippleTrim', !s().rippleTrim) },
  { id: 'snap', label: 'Toggle snapping', group: 'Editing', key: 'N', run: () => s().set('snapping', !s().snapping) },
  { id: 'undo', label: 'Undo', group: 'Editing', key: 'Ctrl+Z', run: () => s().undo() },
  { id: 'redo', label: 'Redo', group: 'Editing', key: 'Ctrl+Shift+Z', run: () => s().redo() },
  { id: 'redo-y', label: 'Redo', group: 'Editing', key: 'Ctrl+Y', run: () => s().redo() },
  { id: 'copy', label: 'Copy', group: 'Editing', key: 'Ctrl+C', run: () => A.copySelection() },
  { id: 'cut', label: 'Cut', group: 'Editing', key: 'Ctrl+X', run: () => A.copySelection(true) },
  { id: 'paste', label: 'Paste at playhead', group: 'Editing', key: 'Ctrl+V', run: A.paste },
  { id: 'duplicate', label: 'Duplicate', group: 'Editing', key: 'Ctrl+D', run: A.duplicateSelection },
  { id: 'select-all', label: 'Select all', group: 'Editing', key: 'Ctrl+A', run: A.selectAll },
  { id: 'deselect', label: 'Deselect', group: 'Editing', key: 'Escape', run: () => s().set('selection', []) },

  { id: 'zoom-in', label: 'Zoom in', group: 'Timeline', key: '=', run: () => s().setZoom(s().zoom * 1.4) },
  { id: 'zoom-out', label: 'Zoom out', group: 'Timeline', key: '-', run: () => s().setZoom(s().zoom / 1.4) },
  { id: 'zoom-fit', label: 'Fit timeline to window', group: 'Timeline', key: 'Shift+Z', run: () => window.dispatchEvent(new Event('crimson:fit')) },

  { id: 'import', label: 'Import media', group: 'Project', key: 'Ctrl+I', run: A.importDialog },
  { id: 'save', label: 'Save', group: 'Project', key: 'Ctrl+S', run: () => A.saveProject(false) },
  { id: 'save-as', label: 'Save as', group: 'Project', key: 'Ctrl+Shift+S', run: () => A.saveProject(true) },
  { id: 'open', label: 'Open project', group: 'Project', key: 'Ctrl+O', run: () => A.openProject() },
  { id: 'new', label: 'New project', group: 'Project', key: 'Ctrl+N', run: () => s().set('dialog', 'new') },
  { id: 'export', label: 'Export', group: 'Project', key: 'Ctrl+E', run: () => s().set('dialog', 'export') },
  { id: 'deadspace', label: 'Remove dead space', group: 'Project', key: 'Ctrl+Shift+D', run: () => s().set('dialog', 'deadspace') },
  { id: 'subtitles', label: 'Subtitles', group: 'Project', key: 'Ctrl+Shift+T', run: () => s().set('dialog', 'subtitles') },
  { id: 'shortcuts', label: 'Keyboard shortcuts', group: 'Project', key: 'Ctrl+/', run: () => s().set('dialog', 'shortcuts') },
];

let overrides: Record<string, string> = {};

export async function loadKeymap() {
  try {
    overrides = (await bridge().getSettings()).keymap || {};
  } catch {
    overrides = {};
  }
}

export const keyFor = (c: Command) => overrides[c.id] ?? c.key;

export async function rebind(id: string, key: string | null) {
  if (key === null) delete overrides[id];
  else overrides[id] = key;
  await bridge().setSettings({ keymap: { ...overrides } });
}

/** Turn a keyboard event into a string like "Ctrl+Shift+S". */
export function eventKey(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.shiftKey) parts.push('Shift');
  if (e.altKey) parts.push('Alt');
  let k = e.key;
  if (k === ' ') k = 'Space';
  else if (k.length === 1) k = k.toUpperCase();
  if (k === '+') k = '=';
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return parts.join('+');
  parts.push(k);
  return parts.join('+');
}

export function handleKey(e: KeyboardEvent) {
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
  if (getState().dialog && e.key !== 'Escape') return;
  const key = eventKey(e);
  if (e.key === 'Escape' && getState().dialog) {
    getState().set('dialog', null);
    e.preventDefault();
    return;
  }
  const cmd = commands.find((c) => keyFor(c) === key);
  if (cmd) {
    e.preventDefault();
    cmd.run();
  }
}
