// SPDX-License-Identifier: AGPL-3.0-or-later

const release = '__RELEASE__'
const files = __FILES__
const root = self.registration.scope
const prefix = 'busbande:' + root + ':'
const current = prefix + release
const url = (name) => new URL(name, root).href

// Only activate a complete release. The previous worker continues to control open rounds.
self.addEventListener('install', (event) => {
  if (event.addRoutes) {
    event
      .addRoutes({
        condition: { urlPattern: new URLPattern(url(release + '/*')), requestMethod: 'GET' },
        source: { cacheName: current },
      })
      .catch(() => {}) // The fetch handler below also covers browsers without routing.
  }
  event.waitUntil(
    (async () => {
      const cache = await caches.open(current)
      await Promise.all(
        Object.entries(files).map(async ([name, expected]) => {
          const response = await fetch(url(name), { cache: 'no-store' })
          if (!response.ok) throw Error(name)
          const bytes = await response.clone().arrayBuffer()
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
          const actual = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
          if (actual !== expected) throw Error(name)
          await cache.put(url(name), response)
        }),
      )
    })(),
  )
})
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== current) await caches.delete(key)
      }
      await self.clients.claim()
    })(),
  ),
)
self.addEventListener('message', (event) => {
  if (event.data !== 'offline') return
  event.waitUntil(
    (async () => {
      const cache = await caches.open(current)
      const keys = new Set((await cache.keys()).map((req) => req.url))
      event.ports[0].postMessage(Object.keys(files).every((name) => keys.has(url(name))) && release)
    })(),
  )
})
self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET' || !request.url.startsWith(root)) return
  const path = new URL(request.url)
  path.search = ''
  const key = path.href === root ? 'index.html' : path.href.slice(root.length)
  if (!Object.hasOwn(files, key)) return
  event.respondWith(
    caches.open(current).then(async (cache) => (await cache.match(url(key))) ?? fetch(request)),
  )
})
