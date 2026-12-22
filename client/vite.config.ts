import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function aeroShuttlePwaPlugin(): Plugin {
  return {
    name: 'aeroshuttle-pwa-sw',
    apply: 'build',
    generateBundle(_options, bundle) {
      const precacheAssets = new Set<string>([
        '/',
        '/index.html',
        '/manifest.webmanifest',
        '/icons/icon.svg',
        '/icons/icon-192.png',
        '/icons/icon-512.png',
        '/icons/icon-maskable-512.png',
      ]);
      for (const fileName of Object.keys(bundle)) {
        precacheAssets.add(`/${fileName}`);
      }

      const swSource = `/* AeroShuttle 3D Offline Service Worker (M9 PWA) */
const CACHE_NAME = 'aeroshuttle-pwa-v7';
const PRECACHE_URLS = ${JSON.stringify(Array.from(precacheAssets), null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Strict NetworkOnly for backend health probe, WebSocket endpoints, and cross-origin realtime traffic
  if (
    url.origin !== self.location.origin ||
    url.pathname === '/health' ||
    url.pathname.startsWith('/ws') ||
    req.headers.get('upgrade') === 'websocket'
  ) {
    event.respondWith(fetch(req));
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/index.html')),
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        const isWavReq = url.pathname.endsWith('.wav') || url.pathname.startsWith('/audio/');
        if (res && res.status === 200 && res.type === 'basic' && (!isWavReq || !ct.includes('text/html'))) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      });
    }),
  );
});
`;

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: swSource,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), aeroShuttlePwaPlugin()],
  resolve: {
    alias: {
      '@aeroshuttle/shared': path.resolve(__dirname, '../shared/src/index.ts'),
    },
  },
  build: {
    sourcemap: false,
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
