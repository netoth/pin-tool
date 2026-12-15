import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import pkg from './package.json';

const nativeBuild = process.env.CAPACITOR_BUILD === '1' || process.env.DESKTOP_BUILD === '1';

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    react(),
    ...(nativeBuild
      ? []
      : [
          VitePWA({
            registerType: 'autoUpdate',
            includeAssets: ['icon.svg'],
            manifest: {
              name: 'pin tool',
              short_name: 'pin tool',
              description: 'Notes and pin boards',
              theme_color: '#0d0d0d',
              background_color: '#0d0d0d',
              display: 'standalone',
              start_url: './',
              scope: './',
              icons: [
                { src: './pwa-192.png', sizes: '192x192', type: 'image/png' },
                { src: './pwa-512.png', sizes: '512x512', type: 'image/png' },
                { src: './pwa-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
              ],
            },
            workbox: {
              globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
              navigateFallback: 'index.html',
            },
          }),
        ]),
  ],
});
