// SPDX-License-Identifier: AGPL-3.0-or-later

// Substituted with the release's file digests during the build.
declare const __FILES__: Record<string, string>

const scope = self as ServiceWorkerGlobalScope & typeof globalThis
const release = '__RELEASE__'
const files = __FILES__
const root = scope.registration.scope
const prefix = 'busbande:' + root + ':'
const buildPrefix = prefix + 'build:'
const current = buildPrefix + release
const url = (name: string) => new URL(name, root).href
const cacheClients = url('.busbande-cache-clients')
const releasePath = /^(v-[a-f0-9]{14})\//

// Activation never exposes an incomplete release.
scope.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const responses = await Promise.all(
        Object.entries(files).map(async ([name, expected]) => {
          // Static hosts may redirect index.html to the canonical directory URL.
          const response = await fetch(name === 'index.html' ? root : url(name), { cache: 'no-store' })
          if (!response.ok) throw Error(name)
          const bytes = await response.clone().arrayBuffer()
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
          const actual = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
          if (actual !== expected) throw Error(name)
          return [url(name), response] as const
        }),
      )
      const cache = await caches.open(current)
      try {
        for (const [name, response] of responses) await cache.put(name, response)
      } catch (error) {
        if (!(await cache.match(cacheClients))) await caches.delete(current)
        throw error
      }
      await scope.skipWaiting()
    })(),
  )
})
scope.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      // Older documents can still request their own versioned assets, even offline.
      // Remember the clients present when a build stops being the active one.
      const clients = new Set(
        (await scope.clients.matchAll({ includeUncontrolled: true }))
          .filter((client) => client.url.startsWith(root))
          .map((client) => client.id),
      )
      for (const key of await caches.keys()) {
        if (!key.startsWith(prefix) || key === current) continue
        const cache = await caches.open(key)
        const marker = await cache.match(cacheClients)
        // A build without a marker can still be installing. Before this
        // protocol, cache names did not have the build prefix.
        if (!marker && key.startsWith(buildPrefix)) continue
        const retired: string[] | null = marker ? await marker.json() : null
        const remaining = retired ? retired.filter((id) => clients.has(id)) : [...clients]
        // Keep the preceding build through the next update, including when a
        // navigation served by the old worker has yet to become a client.
        if (!retired || remaining.length) await cache.put(cacheClients, Response.json(remaining))
        else await caches.delete(key)
      }
      await (await caches.open(current)).put(cacheClients, Response.json(null))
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
  const version = releasePath.exec(key)?.[1]
  if (!Object.hasOwn(files, key) && !version) return
  event.respondWith(
    (async () => {
      const name = url(key)
      const stored = await caches.match(name, { cacheName: version ? buildPrefix + version : current })
      if (stored) return stored
      if (version && version !== release) {
        const legacy = await caches.match(name, { cacheName: prefix + version })
        if (legacy) return legacy
      }
      return fetch(request)
    })(),
  )
})
