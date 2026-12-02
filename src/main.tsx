import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { getState } from './store';
import * as actions from './actions';
import { engine } from './lib/playback';
import { projectPages } from './lib/captions';
import { prepareExport } from './lib/exportPrep';
import type { Project } from './model/types';
import captionFont from '../assets/fonts/Montserrat-ExtraBold.ttf?url';

// The caption font, the same file the exporter uses, so preview and export match.
new FontFace('Montserrat', `url(${captionFont})`, { weight: '800' })
  .load()
  .then((f) => {
    document.fonts.add(f);
    engine.requestDraw();
  })
  .catch(() => {});

// Automated tests drive the app through this hook; it only exists when started in test mode.
if (window.crimson?.testMode) {
  (window as unknown as Record<string, unknown>).__crimson = {
    getState,
    actions,
    engine,
    prepareExport,
    captions: (p: Project) => (p.captions?.enabled ? { pages: projectPages(p), style: p.captions.style } : undefined),
  };
}

createRoot(document.getElementById('root')!).render(<App />);
