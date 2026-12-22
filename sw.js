// 오프라인에서도 열리도록 앱 파일을 저장해 둔다.
// 인터넷이 되면 항상 최신 파일을 먼저 받고, 안 되면 저장본을 쓴다.
const CACHE = 'album-studio-v17';
const ASSETS = [
  './', './index.html', './css/style.css', './manifest.webmanifest',
  './js/app.js', './js/dom.js', './js/editor.js', './js/engine.js', './js/guide.js',
  './js/instruments.js', './js/store.js', './js/theory.js', './js/wav.js',
  './js/fx.js', './js/db.js', './js/dsp.js', './js/dsp-worker.js', './js/recorder.js', './js/recorder-worklet.js',
  './js/vocals.js', './js/voicefx.js', './js/vocal-editor.js', './js/mixer.js', './js/album.js', './js/zip.js', './js/midi.js', './js/arranger.js', './js/expand.js', './js/genres.js', './js/examples.js', './js/variation.js', './js/transcribe.js', './js/i18n.js', './js/i18n-en.js', './js/native.js', './js/voices.js', './js/composer.js', './js/layers.js', './js/automix.js', './js/ads-config.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    // cache: 'no-cache' → 브라우저 캐시에 오래된 파일이 있어도 서버에 새 버전이 있는지 꼭 확인한다
    fetch(req, { cache: 'no-cache' })
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req).then(r => r || caches.match('./index.html'))));
});
