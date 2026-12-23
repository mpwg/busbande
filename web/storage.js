// SPDX-License-Identifier: AGPL-3.0-or-later

// A write is complete only after the transaction commits. The previous good
// snapshot stays available for explicit recovery and future schema migrations.
export class LocalGame {
  db
  revision = 0
  queue = Promise.resolve()

  async open() {
    this.db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('busbande', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('session')
      open.onerror = () => reject(open.error)
      open.onblocked = () => reject(Error('Datenbank belegt'))
      open.onsuccess = () => resolve(open.result)
    })
    this.db.onversionchange = () => this.db.close()
    const read = (key) =>
      new Promise((resolve, reject) => {
        const req = this.db.transaction('session').objectStore('session').get(key)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    const record = await read('current')
    this.revision = record?.revision ?? 0
    return { snapshot: record?.snapshot, previous: record?.previous }
  }

  save(snapshot, recovering = false) {
    // Each pending value is a full snapshot including settings and scoring.
    const write = () =>
      new Promise((resolve, reject) => {
        const tx = this.db.transaction('session', 'readwrite', { durability: 'strict' })
        const store = tx.objectStore('session')
        const get = store.get('current')
        let conflict = false
        get.onsuccess = () => {
          if ((get.result?.revision ?? 0) !== this.revision) {
            conflict = true
            return tx.abort()
          }
          store.put(
            {
              snapshot,
              revision: this.revision + 1,
              previous: recovering ? get.result?.previous : get.result?.snapshot,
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

export async function registerOffline(update) {
  if (!('serviceWorker' in navigator)) return
  const root = new URL('../', import.meta.url)
  const registration = await navigator.serviceWorker.register(new URL('sw.js', root), {
    scope: root.href,
  })
  const check = () => {
    const channel = new MessageChannel()
    channel.port1.onmessage = ({ data }) => {
      channel.port1.close()
      update(data && import.meta.url.startsWith(new URL(data + '/', root).href))
    }
    registration.active?.postMessage('offline', [channel.port2])
  }
  await navigator.serviceWorker.ready
  check()
  navigator.serviceWorker.addEventListener('controllerchange', check)
}
