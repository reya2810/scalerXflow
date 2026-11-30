const CACHE_NAME = 'dukaan-dost-v15';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './css/saas-theme.css',
  './manifest.json',
  './shared-voice-engine/voice-session-manager.js',
  './shared-voice-engine/microphone-controller.js',
  './shared-voice-engine/audio-playback-manager.js',
  './shared-voice-engine/voice-orchestrator.js',
  './js/languages.js',
  './js/ui_full.js',
  './js/idb.js',
  './js/parser.js',
  './js/voice_session.js',
  './js/voice.js',
  './js/voice_agent.js',
  './js/api.js',
  './js/hybrid_ai.js',
  './js/pages.js',
  './js/products_ui.js',
  './js/app.js',
  './js/saas_ui.js'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(ASSETS);
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (k) { return k !== CACHE_NAME; }).map(function (k) { return caches.delete(k); })
      );
    })
  );
});

self.addEventListener('fetch', function (event) {
  if (event.request.url.includes('/api/') || event.request.url.includes('/ws/')) {
    return;
  }
  event.respondWith(
    caches.match(event.request).then(function (cached) {
      return cached || fetch(event.request);
    })
  );
});
