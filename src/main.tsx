import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { getState } from './store';
import * as actions from './actions';
import { engine } from './lib/playback';
import { projectPages } from './lib/captions';
import { prepareExport } from './lib/exportPrep';
import type { Project } from './model/types';
import montserrat from '../assets/fonts/Montserrat-ExtraBold.ttf?url';
import bebas from '../assets/fonts/BebasNeue-Regular.ttf?url';
import inter from '../assets/fonts/Inter-Bold.ttf?url';

// The caption and text fonts: the same files the exporter uses, so preview and export match.
for (const [family, url, weight] of [['Montserrat', montserrat, '800'], ['Bebas Neue', bebas, '400'], ['Inter', inter, '700']]) {
  new FontFace(family, `url(${url})`, { weight })
    .load()
    .then((f) => {
      document.fonts.add(f);
      engine.requestDraw();
    })
    .catch(() => {});
}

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
