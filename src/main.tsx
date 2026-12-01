import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { getState } from './store';
import * as actions from './actions';
import { engine } from './lib/playback';

// Automated tests drive the app through this hook; it only exists when started in test mode.
if (window.crimson?.testMode) (window as unknown as Record<string, unknown>).__crimson = { getState, actions, engine };

createRoot(document.getElementById('root')!).render(<App />);
