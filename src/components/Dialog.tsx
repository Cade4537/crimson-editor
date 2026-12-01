import type { ReactNode } from 'react';
import { useStore } from '../store';

export default function Dialog({ title, children, footer, wide, onClose }: { title: string; children: ReactNode; footer?: ReactNode; wide?: boolean; onClose?: () => void }) {
  const set = useStore((s) => s.set);
  const close = onClose ?? (() => set('dialog', null));
  return (
    <div className="overlay" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className={`dialog${wide ? ' wide' : ''}`}>
        <div className="dialog-head">
          {title}
          <span className="spacer" />
          <button className="ghost icon" onClick={close}>✕</button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>
  );
}
