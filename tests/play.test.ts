// SPDX-License-Identifier: AGPL-3.0-or-later

import { onTestFinished, test } from 'bun:test'
import assert from 'node:assert/strict'
import { chromium, webkit, type BrowserType, type BrowserContextOptions, type Page } from 'playwright'
import { server } from '../scripts/serve.ts'
import type { Candidate, GameSave, State } from './game-types.js'
import type { Snapshot } from '../web/game-types.js'

async function open(engine: BrowserType, extra: BrowserContextOptions = {}) {
  const host = server()
  onTestFinished(() => host.stop(true))
  const url = host.url.href
  const browser = await engine.launch()
  onTestFinished(() => browser.close())
  const context = await browser.newContext({
    locale: 'de-AT',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
    ...extra,
  })
  const errors: string[] = []
  context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)))
  onTestFinished(() => assert.deepEqual(errors, []))
  const page = await context.newPage()
  page.setDefaultTimeout(7500)
  await page.goto(url)
  await page.waitForSelector('.bus')
  return { page, context, url }
}

async function current(page: Page): Promise<GameSave> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open('busbande')
      req.onsuccess = () => resolve(req.result)
    })
    const record = await new Promise<{ snapshot: string }>((resolve) => {
      const req = db.transaction('session').objectStore('session').get('current')
      req.onsuccess = () => resolve(req.result)
    })
    db.close()
    return JSON.parse(record.snapshot)
  })
}

// Install a repeatable, intentionally tiny puzzle in the test browser only.
// The release code contains no cheats or special URL switches.
async function fixture(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open('busbande')
      req.onsuccess = () => resolve(req.result)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('session', 'readwrite')
      const store = tx.objectStore('session')
      const get = store.get('current')
      get.onsuccess = () => {
        const record = get.result,
          snapshot: GameSave = JSON.parse(record.snapshot)
        const bus = { capacity: 3, pair: null, gate: null, light: null, key: null }
        const state: State = {
          width: 6,
          height: 6,
          slots: 1,
          phase: false,
          hidden: [],
          parked: [],
          queue: [2, 2, 2, 0, 0, 0],
          buses: [
            { ...bus, id: 1, x: 1, y: 2, dir: 'left', color: 2 },
            { ...bus, id: 2, x: 3, y: 4, dir: 'right', color: 0 },
          ],
        }
        snapshot.round.puzzle.state = state
        snapshot.round.state = state
        store.put({ ...record, snapshot: JSON.stringify(snapshot) }, 'current')
      }
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    db.close()
  })
  await page.reload()
  await page.waitForSelector('.bus')
}
const blue = '[data-bus="1"]',
  red = '[data-bus="2"]'
for (const engine of [chromium, webkit]) {
  test(engine.name() + ' · real UI, accessibility, offline losses, hint, win, skip', async () => {
    const { page, context } = await open(engine)
    console.info('Graphics ' + (await page.locator('#surface').getAttribute('data-backend')))
    const initial = await current(page)
    const blocked = page.locator('.bus[aria-label*="Im Weg"]').first()
    await blocked.tap()
    assert.ok(await page.locator('.obstacle').count())
    assert.deepEqual(await current(page), initial)
    await page.tap('#people')
    assert.equal(await page.locator('.order li').count(), initial.round.state.queue.length)
    await page.click('#close')
    await page.tap('#options')
    await page.locator('#symbols').uncheck()
    await page.locator('#sound').uncheck()
    await page.selectOption('#reduce', 'true')
    await page.waitForFunction(() => document.querySelector('#offline')?.textContent?.startsWith('Alle'))
    await page.click('#close')
    await fixture(page)
    assert.equal((await current(page)).settings.symbols, false)
    await context.setOffline(true)
    await page.reload()
    await page.waitForSelector(blue)
    for (let i = 1; i <= 2; i++) {
      await page.tap(red)
      await page.waitForSelector('#retry')
      assert.equal((await current(page)).round.losses, i)
      if (i === 1) await page.click('#retry')
    }
    await page.reload()
    await page.tap('#retryHint')
    await page.waitForSelector(blue + '.hinted')
    await page.focus(blue)
    await page.keyboard.press('Enter')
    await page.waitForSelector(blue, { state: 'detached' })
    assert.equal((await current(page)).round.state.queue.length, 3)
    await page.reload()
    await page.tap(red)
    await page.waitForSelector('#next')
    await page.reload()
    await page.waitForSelector('#next')
    assert.equal((await current(page)).wins, 1)
    await page.tap('#next')
    await page.waitForFunction(() => document.querySelector('#round')?.textContent === 'Runde 2')
    await page.tap('#skip')
    await page.tap('#confirmSkip')
    await page.waitForFunction(() => document.querySelector('#round')?.textContent === 'Runde 3')
    assert.equal((await current(page)).wins, 1)
  })
}

test('storage failure, retry and stale second tab', async () => {
  const { page, context, url } = await open(chromium)
  await fixture(page)
  const other = await context.newPage()
  await other.goto(url)
  await other.waitForSelector(red)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      IDBObjectStore.prototype.put = put
      const request = put.call(this, value, key)
      this.transaction.abort()
      return request
    }
  })
  await page.tap(blue)
  await page.waitForSelector('dialog[open]')
  assert.match(await page.locator('#heading').innerText(), /Speichern fehlgeschlagen/)
  assert.equal((await current(page)).round.moves.length, 0)
  await page.click('.primary')
  await page.waitForFunction(() => !document.querySelector('dialog')?.open)
  await other.tap(red)
  await other.waitForSelector('dialog[open]')
  assert.match(await other.locator('#heading').innerText(), /Neuerer Spielstand/)
  assert.deepEqual((await current(other)).round.moves, [1])
})

test('a bus tapped during another bus animation is played once', async () => {
  const { page } = await open(chromium, { reducedMotion: 'no-preference' })
  await fixture(page)
  const next = await page.locator(red).boundingBox()
  assert.ok(next)
  await page.tap(blue)
  await page.waitForSelector('#restart:disabled')
  const tapNext = () => page.touchscreen.tap(next.x + next.width / 2, next.y + next.height / 2)
  await tapNext()
  await tapNext()
  assert.ok(await page.locator('#restart').isDisabled())
  await page.waitForSelector('#next')
  assert.deepEqual((await current(page)).round.moves, [1, 2])
})

test('interrupted animation and graphics recovery', async () => {
  const { page } = await open(chromium, { reducedMotion: 'no-preference' })
  await fixture(page)
  await page.evaluate(() => {
    const canvas = document.querySelector('canvas')
    if (canvas?.dataset.backend === 'webgl2') {
      canvas.id = 'surface'
      canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()
    }
  })
  await page.tap(blue)
  await page.waitForSelector('#restart:disabled')
  await page.reload()
  await page.waitForSelector(red)
  const saved = await current(page)
  assert.ok(saved.round.moves.length <= 1)
  assert.equal(saved.round.state.queue.length, saved.round.moves.length ? 3 : 6)
  assert.equal(saved.round.state.parked.length, 0)
  assert.equal(await page.locator('.bus').count(), 2 - saved.round.moves.length)
})

test('incompatible save is preserved until explicit restoration of its backup', async () => {
  const { page } = await open(chromium)
  await fixture(page)
  const start = await current(page)
  await page.tap(blue)
  await page.waitForSelector(blue, { state: 'detached' })
  await page.evaluate(async () => {
    const main = document.querySelector('script')!.src
    const { LocalGame }: typeof import('../web/storage.js') = await import(
      new URL('storage.js', main).href
    )
    const local = new LocalGame()
    const { snapshot, previous } = await local.open()
    if (!local.db || !snapshot) throw Error('Expected a stored round')
    const tx = local.db.transaction('session', 'readwrite')
    tx.objectStore('session').put(
      {
        revision: local.revision,
        snapshot: JSON.stringify({ ...JSON.parse(snapshot), format: 999 }),
        previous,
      },
      'current',
    )
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    local.db.close()
  })
  await page.reload()
  await page.waitForSelector('dialog[open]')
  assert.equal((await current(page)).format, 999)
  await page.getByText('Vorherigen Stand wiederherstellen').click()
  await page.waitForSelector(blue)
  assert.deepEqual(await current(page), start)
})

test('Safari installation notice and graphics fallback with a real context loss', async () => {
  const { page } = await open(chromium, {
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 Version/27.0 Mobile/15E148 Safari/604.1',
  })
  await page.getByText('Im Browser spielen').click()
  await page.reload()
  await page.waitForSelector('.bus')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  const before = await current(page)
  const lost = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#surface')
    if (canvas?.dataset.backend !== 'webgl2') return false
    const ext = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')
    if (!ext) return false
    canvas.dataset.original = 'true'
    ext.loseContext()
    return true
  })
  if (lost) {
    await page.waitForSelector('#surface[data-backend]:not([data-original])')
    assert.deepEqual(await current(page), before)
  } else console.info('GL loss injection not available on the selected graphics backend')
})

test('all six mechanics on a small board, private queue and keyboard completion', async () => {
  const { page } = await open(webkit, { viewport: { width: 360, height: 690 } })
  // Select an ordinary generated board, then drive the actual HTML controls
  // with the independent solver rather than calling select() on the UI game.
  const path = await page.evaluate(async () => {
    const main = document.querySelector('script')!.src
    const load = (name: string) => import(new URL(name + '.js', main).href)
    const {
      default: init,
      generate,
      advice,
    }: typeof import('../target/site-types/worker.js') = await load('worker')
    const { LocalGame }: typeof import('../web/storage.js') = await load('storage')
    const { Game }: typeof import('../target/site-types/web.js') = await load('web')
    await init()
    const store = new LocalGame()
    const { snapshot } = await store.open()
    if (!store.db || !snapshot) throw Error('Expected a stored round')
    const model: GameSave = JSON.parse(snapshot)
    for (let seed = 1; seed < 100; seed++) {
      const puzzle: Candidate = JSON.parse(generate(seed, 8, false, '[]', false))
      const { buses, hidden } = puzzle.state
      if (
        !hidden.length ||
        !buses.some((b) => b.capacity === 6) ||
        (['gate', 'key', 'pair', 'light'] as const).some((field) => !buses.some((b) => b[field] != null))
      )
        continue
      model.skill.tier = 8
      model.round.puzzle = puzzle
      model.round.intro = false
      model.round.state = puzzle.state
      model.recent = [puzzle.fingerprint]
      const raw = JSON.stringify(model)
      const g = new Game(raw)
      await store.save(raw)
      store.db.close()
      const path = []
      for (let i = 0; i < buses.length; i++) {
        const snap: Snapshot = JSON.parse(g.project())
        if (snap.view.outcome === 'won') break
        const id = Number(advice(JSON.stringify(JSON.parse(g.save()).round.state)))
        path.push({ id, queue: snap.view.queue })
        g.select(snap.number, snap.turn, id)
      }
      g.free()
      return path
    }
    throw Error('Expected at least one combined board')
  })
  await page.reload()
  await page.waitForSelector('.bus')
  await page.tap('#people')
  const labels = await page
    .locator('.order li')
    .evaluateAll((nodes) => nodes.map((el) => el.ariaLabel ?? ''))
  assert.equal(labels.filter((text) => text.endsWith('verdeckt')).length, 2)
  await page.tap('#close')
  for (const { id, queue } of path) {
    const target = page.locator('[data-bus="' + id + '"]')
    const actual = await page
      .locator('#queue .person')
      .evaluateAll((nodes) => nodes.map((el) => el.ariaLabel ?? ''))
    assert.equal(actual.length, queue.length)
    for (const [i, c] of queue.entries()) if (c === null) assert.equal(actual[i], i + 1 + '. verdeckt')
    await target.focus()
    await page.keyboard.press('Enter')
    await target.waitFor({ state: 'detached' })
  }
  await page.waitForSelector('#next')
  assert.equal((await current(page)).wins, 1)
})
