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
const cacheFiles = url('.busbande-cache-files')
const releasePath = /^(v-[a-f0-9]{14})\//
const owns = (key: string) =>
  key.startsWith(prefix) && /^(?:build:)?v-[a-f0-9]{14}$/.test(key.slice(prefix.length))

async function verified(response: Response | undefined, expected: string) {
  if (!response || response.status !== 200 || response.redirected) return false
  const bytes = await response.clone().arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') === expected
}

async function download(name: string, expected: string) {
  // Static hosts may redirect index.html to the canonical directory URL.
  const path = name === 'index.html' ? root : url(name)
  if (!path.startsWith(root)) throw Error('Invalid release path')
  const response = await fetch(path, { cache: 'no-store', redirect: 'error' })
  if (!(await verified(response, expected))) throw Error('Unverified release file: ' + name)
  return response
}

async function complete(repair = false) {
  const cache = await caches.open(current)
  const checks = await Promise.all(
    Object.entries(files).map(async ([name, expected]) => {
      if (await verified(await cache.match(url(name)), expected)) return true
      if (!repair) return false
      try {
        await cache.put(url(name), await download(name, expected))
        return true
      } catch {
        return false
      }
    }),
  )
  return checks.every(Boolean)
}

let firstInstall = false
scope.addEventListener('install', (event) => {
  firstInstall = !scope.registration.active
  event.waitUntil(
    (async () => {
      const responses = await Promise.all(
        Object.entries(files).map(
          async ([name, expected]) => [url(name), await download(name, expected)] as const,
        ),
      )
      const cache = await caches.open(current)
      try {
        for (const [name, response] of responses) await cache.put(name, response)
        await cache.put(cacheFiles, Response.json(files))
      } catch (error) {
        if (!(await cache.match(cacheClients))) await caches.delete(current)
        throw error
      }
      // Older clients cannot signal readiness. Their existing update handler
      // defers the page reload, and their versioned assets stay addressable.
      if (!firstInstall) {
        for (const key of await caches.keys()) {
          if (!owns(key) || key === current) continue
          const old = await caches.open(key)
          const marker = await old.match(cacheClients)
          if (marker && (await marker.json()) === null && !(await old.match(cacheFiles))) {
            await scope.skipWaiting()
            break
          }
        }
      }
    })(),
  )
})

async function windows() {
  const clients = await scope.clients.matchAll({ includeUncontrolled: true, type: 'window' })
  return clients.filter((client) => {
    const path = client.url.split(/[?#]/)[0]
    return path === root || path === url('index.html')
  })
}

scope.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      const clients = new Set((await windows()).map((client) => client.id))
      for (const key of await caches.keys()) {
        if (!owns(key) || key === current) continue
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
      if (firstInstall) await scope.clients.claim()
    })(),
  ),
)

function ready(client: Client) {
  return new Promise<boolean>((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => finish(false), 2500)
    function finish(ok: boolean) {
      clearTimeout(timer)
      channel.port1.close()
      resolve(ok)
    }
    channel.port1.onmessage = ({ data }) => finish(data === true)
    client.postMessage('busbande:prepare', [channel.port2])
  })
}

async function activateWhenSafe() {
  const clients = await windows()
  if (!(await Promise.all(clients.map(ready))).every(Boolean)) return
  const safe = new Set(clients.map((client) => client.id))
  if ((await complete(true)) && (await windows()).every((client) => safe.has(client.id)))
    await scope.skipWaiting()
}

let switching: Promise<void> | undefined
scope.addEventListener('message', (event) => {
  if (!(event.source as Client)?.url?.startsWith(root)) return
  if (event.data === 'busbande:activate') {
    switching ??= activateWhenSafe().finally(() => {
      switching = undefined
    })
    event.waitUntil(switching)
  }
  if (event.data !== 'offline' || !event.ports[0]) return
  event.waitUntil(
    complete().then(
      (ok) => event.ports[0].postMessage(ok && release),
      () => event.ports[0].postMessage(false),
    ),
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
      const cacheName = version ? buildPrefix + version : current
      const name = url(key)
      const stored = await caches.match(name, { cacheName })
      let expected = files[key]
      if (version && version !== release) {
        const manifest = await caches.match(cacheFiles, { cacheName })
        if (!manifest) {
          const legacy = stored ?? (await caches.match(name, { cacheName: prefix + version }))
          return legacy ?? fetch(request)
        }
        expected = (await manifest.json())[key]
      }
      if (!expected) return fetch(request)
      if (stored && (await verified(stored, expected))) return stored
      const response = await download(key, expected)
      await (await caches.open(cacheName)).put(name, response.clone())
      return response
    })(),
  )
})
