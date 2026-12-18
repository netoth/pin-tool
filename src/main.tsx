import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { App } from './App';
import { initDevice, pruneEmptyNotes } from './db';
import { messages } from './i18n';
import { presence } from './net/presence';
import './styles.css';
import './lib/theme';

if (Capacitor.isNativePlatform()) {
  // The Android app is updated together with its bundled assets, so the PWA
  // service worker would only risk serving an older copy of the app.
  navigator.serviceWorker
    ?.getRegistrations()
    .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
    .catch(() => undefined);
  if (typeof caches !== 'undefined') {
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .catch(() => undefined);
  }
}

initDevice()
  .then(() => pruneEmptyNotes())
  .then(() => presence.start())
  .catch((error) => console.error(messages().errors.initDevice, error))
  .finally(() => {
    const root = document.getElementById('root');
    if (!root) return;
    createRoot(root).render(<App />);
  });
