import { createRoot } from 'react-dom/client';
import { App } from './App';
import { vscodeBridge } from './bridge';
import { SettingsApp } from './settings/SettingsApp';
import type { SettingsToHost } from './settingsProtocol';
import './styles.css';

const root = document.getElementById('root');
if (root) {
  const screen =
    document.body.dataset.view === 'settings' ? (
      <SettingsApp bridge={vscodeBridge<SettingsToHost>()} />
    ) : (
      <App bridge={vscodeBridge()} />
    );
  createRoot(root).render(screen);
}
