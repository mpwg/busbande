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
      open.onblocked = () => reject(Error('Datenbank belegt'))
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
        if (!this.db) return reject(Error('Datenbank nicht geöffnet'))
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
        tx.onabort = () => reject(conflict ? Error('conflict') : (tx.error ?? Error('Speicherfehler')))
      })
    this.queue = this.queue.then(write, write)
    return this.queue
  }
}

export async function registerOffline(update: (available: boolean) => void) {
  if (!('serviceWorker' in navigator)) return
  const root = new URL('../', import.meta.url)
  const registration = await navigator.serviceWorker.register(new URL('sw.js', root), {
    scope: root.href,
  })
  const check = () => {
    const channel = new MessageChannel()
    channel.port1.onmessage = ({ data }: MessageEvent<string | false>) => {
      channel.port1.close()
      update(!!data && import.meta.url.startsWith(new URL(data + '/', root).href))
    }
    registration.active?.postMessage('offline', [channel.port2])
  }
  await navigator.serviceWorker.ready
  check()
  navigator.serviceWorker.addEventListener('controllerchange', check)
}
