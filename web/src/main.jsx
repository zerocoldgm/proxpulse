import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from './theme.jsx';
import App from './App.jsx';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Manca #root in index.html');

// Registra il Service Worker PWA solo su HTTPS o localhost (mai nei test automatizzati)
if (
  'serviceWorker' in navigator &&
  !navigator.webdriver &&
  (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

createRoot(root).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>,
);
