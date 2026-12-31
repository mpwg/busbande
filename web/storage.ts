// SPDX-License-Identifier: AGPL-3.0-or-later

interface SavedGame {
  snapshot: string
  previous?: string
  revision: number
}

// A write is complete only after the transaction commits. The previous good
// snapshot stays available for explicit recovery and future schema migrations.
export class LocalGame {
  db?: IDBDatabase
  revision = 0
  queue = Promise.resolve()

  async open() {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('busbande', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('session')
      open.onerror = () => reject(open.error)
      open.onblocked = () => reject(Error('Database blocked'))
      open.onsuccess = () => resolve(open.result)
    })
    this.db = db
    db.onversionchange = () => db.close()
    const read = (key: string) =>
      new Promise<SavedGame | undefined>((resolve, reject) => {
        const req = db.transaction('session').objectStore('session').get(key)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    const record = await read('current')
    this.revision = record?.revision ?? 0
    return { snapshot: record?.snapshot, previous: record?.previous }
  }

  save(snapshot: string, recovering = false) {
    // Each pending value is a full snapshot including settings and scoring.
    const write = () =>
      new Promise<void>((resolve, reject) => {
        if (!this.db) return reject(Error('Database not open'))
        const tx = this.db.transaction('session', 'readwrite', { durability: 'strict' })
        const store = tx.objectStore('session')
        const get = store.get('current')
        let conflict = false
        get.onsuccess = () => {
          const current: SavedGame | undefined = get.result
          if ((current?.revision ?? 0) !== this.revision) {
            conflict = true
            return tx.abort()
          }
          store.put(
            {
              snapshot,
              revision: this.revision + 1,
              previous: recovering ? current?.previous : current?.snapshot,
            },
            'current',
          )
        }
        tx.oncomplete = () => {
          this.revision++
          resolve()
        }
        tx.onabort = () => reject(conflict ? Error('conflict') : (tx.error ?? Error('Storage error')))
      })
    this.queue = this.queue.then(write, write)
    return this.queue
  }
}

export async function registerOffline(
  status: (available: boolean, updateReady: boolean) => void,
  onReturn: () => void,
  canSwitch: () => Promise<boolean> = async () => true,
) {
  if (!('serviceWorker' in navigator)) return
  const workers = navigator.serviceWorker
  const root = new URL('../', import.meta.url)
  const script = new URL('sw.js', root)
  let registration: ServiceWorkerRegistration | undefined
  let checking = false
  let retry: number | undefined

  workers.addEventListener('message', (event) => {
    if (event.data !== 'busbande:prepare' || (event.source as ServiceWorker)?.scriptURL !== script.href)
      return
    void Promise.resolve()
      .then(canSwitch)
      .catch(() => false)
      .then((ok) => event.ports[0]?.postMessage(ok))
  })

  function check() {
    const worker = workers.controller ?? registration?.active
    if (!worker || worker.scriptURL !== script.href) return
    const channel = new MessageChannel()
    const timeout = window.setTimeout(() => channel.port1.close(), 10000)
    channel.port1.onmessage = ({ data }: MessageEvent<string | false>) => {
      clearTimeout(timeout)
      channel.port1.close()
      if (worker !== (workers.controller ?? registration?.active)) return
      const available = !!data && import.meta.url.startsWith(new URL(data + '/', root).href)
      status(available, !!data && !available && worker === workers.controller)
    }
    worker.postMessage('offline', [channel.port2])
  }

  function activate() {
    window.clearTimeout(retry)
    if (!registration?.active || !registration.waiting) return
    registration.waiting.postMessage('busbande:activate')
    retry = window.setTimeout(activate, 1200)
  }

  function watch() {
    registration?.installing?.addEventListener('statechange', activate)
    activate()
  }

  async function update() {
    if (checking) return
    checking = true
    try {
      const current = await workers.getRegistration(root.href)
      const existing = current?.scope === root.href ? current : undefined
      const next =
        existing ?? (await workers.register(script, { scope: root.href, updateViaCache: 'none' }))
      if (registration !== next) {
        registration = next
        registration.addEventListener('updatefound', watch)
      }
      check()
      watch()
      if (existing?.active && !existing.installing && !existing.waiting) await existing.update()
    } catch {
      // Offline launches retain their current build. Retry on return or reconnection.
      if (!registration?.active) status(false, false)
    } finally {
      checking = false
    }
  }

  const resume = () => {
    if (document.hidden) return
    onReturn()
    void update()
  }
  workers.addEventListener('controllerchange', check)
  window.addEventListener('online', update)
  document.addEventListener('visibilitychange', resume)
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) resume()
  })
  window.setInterval(
    () => {
      if (!document.hidden) void update()
    },
    30 * 60 * 1000,
  )
  await update()
}
