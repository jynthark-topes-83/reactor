const CACHE = 'reactor-v1'
const ASSETS = [
  './',
  './index.html',
  './app.js',
  './src/styles.css',
  './manifest.webmanifest',
  './icon.svg',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event

  if (request.method !== 'GET') {
    return
  }

  const url = new URL(request.url)

  // Only handle same-origin requests; let the browser deal with the font CDN.
  if (url.origin !== self.location.origin) {
    return
  }

  // Stale-while-revalidate: serve cache instantly, refresh in the background.
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone()
            caches.open(CACHE).then((cache) => cache.put(request, copy))
          }

          return response
        })
        .catch(() => cached || caches.match('./index.html'))

      return cached || network
    }),
  )
})
