// SPDX-License-Identifier: AGPL-3.0-or-later

// Substituted with the release's file digests during the build.
declare const __FILES__: Record<string, string>

interface RoutingInstallEvent extends ExtendableEvent {
  addRoutes?(rule: {
    condition: { urlPattern: URLPattern; requestMethod: string }
    source: { cacheName: string }
  }): Promise<void>
}

const scope = self as ServiceWorkerGlobalScope & typeof globalThis
const release = '__RELEASE__'
const files = __FILES__
const root = scope.registration.scope
const prefix = 'busbande:' + root + ':'
const current = prefix + release
const url = (name: string) => new URL(name, root).href

// Only activate a complete release. The previous worker continues to control open rounds.
scope.addEventListener('install', (event: RoutingInstallEvent) => {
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
scope.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith(prefix) && key !== current) await caches.delete(key)
      }
      await scope.clients.claim()
    })(),
  ),
)
scope.addEventListener('message', (event) => {
  if (event.data !== 'offline') return
  event.waitUntil(
    (async () => {
      const cache = await caches.open(current)
      const keys = new Set((await cache.keys()).map((req) => req.url))
      event.ports[0].postMessage(Object.keys(files).every((name) => keys.has(url(name))) && release)
    })(),
  )
})
scope.addEventListener('fetch', (event) => {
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
