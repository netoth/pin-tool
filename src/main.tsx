import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initDevice } from './db';
import './styles.css';

initDevice()
  .catch((error) => console.error('Не удалось инициализировать устройство', error))
  .finally(() => {
    const root = document.getElementById('root');
    if (!root) return;
    createRoot(root).render(<App />);
  });
