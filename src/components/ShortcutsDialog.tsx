import { useEffect, useState } from 'react';
import Dialog from './Dialog';
import { commands, eventKey, keyFor, rebind } from '../lib/keymap';
import { getState } from '../store';

export default function ShortcutsDialog() {
  const [listening, setListening] = useState<string | null>(null);
  const [, refresh] = useState(0);

  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return setListening(null);
      const key = eventKey(e);
      if (!key || ['Ctrl', 'Shift', 'Alt'].includes(key)) return;
      const clash = commands.find((c) => c.id !== listening && keyFor(c) === key);
      if (clash) getState().toast(`${key} was used by "${clash.label}". That command now has no key.`);
      if (clash) rebind(clash.id, '');
      rebind(listening, key).then(() => refresh((n) => n + 1));
      setListening(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening]);

  const groups = [...new Set(commands.map((c) => c.group))];
  return (
    <Dialog title="Keyboard shortcuts" wide>
      <div className="hint" style={{ marginBottom: 6 }}>Click a key to change it, then press the new key. Right click to reset it.</div>
      <div className="keylist">
        {groups.map((g) => (
          <div key={g} style={{ display: 'contents' }}>
            <h4>{g}</h4>
            {commands.filter((c) => c.group === g).map((c) => (
              <div key={c.id} style={{ display: 'contents' }}>
                <span>{c.label}</span>
                <span
                  className={`kbd${listening === c.id ? ' listening' : ''}`}
                  onClick={() => setListening(c.id)}
                  onContextMenu={(e) => { e.preventDefault(); rebind(c.id, null).then(() => refresh((n) => n + 1)); }}
                >
                  {listening === c.id ? 'Press a key…' : keyFor(c) || '—'}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Dialog>
  );
}
