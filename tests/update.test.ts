// SPDX-License-Identifier: AGPL-3.0-or-later

import { onTestFinished, test } from 'bun:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, webkit, type Page, type Route } from 'playwright'
import { server } from '../scripts/serve.ts'
import type { GameSave } from './game-types.js'

async function site(mount = '', engine = chromium) {
  const base = await mkdtemp(join(tmpdir(), 'busbande-'))
  onTestFinished(() => rm(base, { recursive: true, force: true }))
  const root = join(base, mount)
  await cp('dist', root, { recursive: true })
  const release = (await readdir(root)).find((name) => name.startsWith('v-'))
  assert.ok(release, 'Expected a built release')
  const host = server({ root: base })
  onTestFinished(() => host.stop(true))
  const url = new URL(mount, host.url).href
  const browser = await engine.launch()
  onTestFinished(() => browser.close())
  const context = await browser.newContext({
    locale: 'de-AT',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  context.setDefaultTimeout(10000)
  async function open() {
    const page = await context.newPage()
    await page.goto(url)
    await page.waitForSelector('.bus')
    return page
  }
  return { root, release, host, context, open, url }
}

// Recreate the release manifest from the built files.
const nextVersion = 'Version 99.0.0-test'
async function deploy(root: string, release: string) {
  const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
  const updated = 'v-' + digest(release + '-update').slice(0, 14)
  const dir = join(root, updated)
  await cp(join(root, release), dir, { recursive: true })
  const main = join(dir, 'main.js')
  await writeFile(
    main,
    (await readFile(main, 'utf8')).replace(/(id="game-version">)[^<]+/, '$1' + nextVersion),
  )
  const html = (await readFile(join(root, 'index.html'), 'utf8'))
    .replaceAll(release, updated)
    .replace(/(id="play-version">)[^<]+/, '$1' + nextVersion)
  const files: Record<string, string> = {}
  for (const name of await readdir(dir))
    files[updated + '/' + name] = digest(await readFile(join(dir, name)))
  files['index.html'] = digest(html)
  const worker = await readFile(join(root, 'sw.js'), 'utf8')
  await writeFile(join(root, 'index.html'), html)
  await writeFile(
    join(root, 'sw.js'),
    worker
      .replaceAll(release, updated)
      .replace(/^const files = .+$/m, 'const files = ' + JSON.stringify(files)),
  )
  return updated
}

async function ready(page: Page, release: string) {
  const main = await page.locator('script[type=module]').getAttribute('src')
  assert.ok(main?.endsWith('/' + release + '/main.js'), main ?? 'Missing browser entry point')
  await page.tap('#options')
  await page.waitForFunction(() => document.querySelector('#offline')?.textContent?.startsWith('Alle'))
  const label = page.locator('#game-version')
  assert.ok(await label.isVisible())
  const version = await label.innerText()
  const source = await page.getByRole('link', { name: /Quellcode/ }).getAttribute('href')
  const revision = source?.split('/').at(-1)
  assert.match(revision ?? '', /^(main|[0-9a-f]{40})$/)
  await page.tap('#close')
  const playVersion = page.locator('#play-version')
  assert.ok(await playVersion.isVisible())
  assert.equal(await playVersion.innerText(), version.replace(/\+g[0-9a-f]{12}/, ''))
  const commit = page.locator('#play-commit')
  if (revision && revision !== 'main') {
    assert.ok(await commit.isVisible())
    assert.equal(await commit.innerText(), 'Commit ' + revision.slice(0, 12))
    assert.equal(
      await commit.getAttribute('href'),
      'https://github.com/mpwg/busbande/commit/' + revision,
    )
  } else {
    assert.equal(await commit.count(), 0)
  }
  const repository = page.getByRole('link', { name: 'Repository' })
  assert.ok(await repository.isVisible())
  assert.equal(await repository.getAttribute('href'), 'https://github.com/mpwg/busbande')
  return version
}

async function round(page: Page) {
  return page.evaluate(async () => {
    const main = document.querySelector<HTMLScriptElement>('script[type=module]')!.src
    const { LocalGame }: typeof import('../web/storage.js') = await import(
      new URL('storage.js', main).href
    )
    const store = new LocalGame()
    const { snapshot } = await store.open()
    if (!store.db || !snapshot) throw Error('Expected a stored round')
    store.db.close()
    const labels = Array.from(
      document.querySelectorAll<HTMLElement>('.bus,.bay,#queue [aria-label]'),
      (el) => [el.dataset.bus, el.ariaLabel],
    )
    return { snapshot: JSON.parse(snapshot) as GameSave, labels }
  })
}

test('installation and offline launch stay within /busbande/ on a shared origin', async () => {
  const { open, release, context, host, url } = await site('busbande/')
  const outside: string[] = []
  context.on('request', (req) => {
    if (req.url().startsWith('http') && !req.url().startsWith(url)) outside.push(req.url())
  })
  const page = await open()
  await ready(page, release)

  // Use Chromium's computed identity. An explicit relative id resolves against
  // the origin of start_url, unlike scope and start_url themselves.
  const cdp = await context.newCDPSession(page)
  const { manifest, errors } = await cdp.send('Page.getAppManifest')
  assert.deepEqual(errors, [])
  assert.equal(manifest.id, url)
  assert.equal(manifest.startUrl, url)
  assert.equal(manifest.scope, url)
  assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors, [])
  const registration = await page.evaluate(async () => {
    const sw = navigator.serviceWorker
    return {
      scope: (await sw.ready).scope,
      script: sw.controller?.scriptURL,
      sibling: Boolean(await sw.getRegistration('/another-game/')),
    }
  })
  assert.deepEqual(registration, { scope: url, script: url + 'sw.js', sibling: false })
  const saved = await round(page)
  await page.close()
  await host.stop(true)
  await context.setOffline(true)
  const restored = await open()
  await ready(restored, release)
  assert.deepEqual(await round(restored), saved)
  assert.deepEqual(outside, [])
})

for (const { engine, complete } of [
  { engine: chromium, complete: true },
  { engine: webkit, complete: true },
  { engine: chromium, complete: false },
]) {
  const name = complete
    ? 'complete update is available with the old tab still open'
    : 'corrupt update preserves the offline release'
  test(engine.name() + ' · ' + name, async () => {
    const { open, root, release, context, host } = await site('busbande/', engine)
    const page = await open()
    const version = await ready(page, release)
    assert.match(version, /^Version \d+\.\d+\.\d+(?:-dev(?:\+g[0-9a-f]{12}(?:\.dirty)?)?)?$/)
    const bus = page.locator('.bus[aria-label*="Ausfahrt frei"]').first()
    const id = await bus.getAttribute('data-bus')
    await bus.tap()
    await page.waitForSelector('[data-bus="' + id + '"]', { state: 'detached' })
    const saved = await round(page)
    assert.deepEqual(saved.snapshot.round.moves, [Number(id)])

    const updated = await deploy(root, release)
    // HTTP 200, but truncated after the checksums were generated.
    if (!complete) await writeFile(join(root, updated, 'mask.png'), Buffer.alloc(1))
    await rm(join(root, release), { recursive: true })
    const next = await page.evaluateHandle(async () => {
      const registration = await navigator.serviceWorker.ready
      const started = new Promise<ServiceWorker | null>((resolve) =>
        registration.addEventListener('updatefound', () => resolve(registration.installing), {
          once: true,
        }),
      )
      await registration.update()
      return started
    })
    await page.waitForFunction((worker) => worker && worker.state !== 'installing', next)
    if (complete) await page.waitForFunction((worker) => worker?.state === 'activated', next)
    else assert.equal(await next.evaluate((worker) => worker?.state), 'redundant')
    assert.ok((await page.locator('script[type=module]').getAttribute('src'))?.includes(release))
    assert.deepEqual(await round(page), saved)

    await host.stop(true)
    await context.setOffline(true)
    // The old document must still be able to start a new puzzle worker offline.
    const oldWorker = await page.evaluate(async (dir) => {
      const response = await fetch('./' + dir + '/tasks.js?old-tab', { cache: 'no-store' })
      if (!response.ok) throw Error('Could not load the old puzzle worker: ' + response.status)
      return response.text()
    }, release)
    assert.match(oldWorker, /from '.\/worker\.js'/)
    const restored = await open()
    assert.equal(await ready(restored, complete ? updated : release), complete ? nextVersion : version)
    assert.deepEqual(await round(restored), saved)
    if (complete) {
      await page.close()
      await restored.close()
      const cold = await open()
      assert.deepEqual(await round(cold), saved)
      await cold.tap('#skip')
      await cold.tap('#confirmSkip')
      await cold.waitForFunction(() => document.querySelector('#round')?.textContent === 'Runde 2')
    }
  })
}

test('webkit · returning to the foreground installs and opens a verified update', async () => {
  const { open, root, release } = await site('busbande/', webkit)
  const page = await open()
  await ready(page, release)
  const saved = await round(page)
  const updated = await deploy(root, release)
  await rm(join(root, release), { recursive: true })
  // Headless WebKit has no iOS app switcher. Deliver the foreground event to
  // the real document and let the application do the update and reload.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForFunction(
    (version) => document.querySelector('#play-version')?.textContent === version,
    nextVersion,
  )
  await page.waitForSelector('.bus')
  assert.equal(await ready(page, updated), nextVersion)
  assert.deepEqual(await round(page), saved)
})

test('webkit · a normal reload checks for updates with another tab open', async () => {
  const { open, root, release } = await site('busbande/', webkit)
  const other = await open()
  await ready(other, release)
  const saved = await round(other)
  const page = await open()
  const updated = await deploy(root, release)
  await rm(join(root, release), { recursive: true })
  await page.reload()
  await page.waitForFunction(
    (version) => document.querySelector('#play-version')?.textContent === version,
    nextVersion,
  )
  await page.waitForSelector('.bus')
  assert.equal(await ready(page, updated), nextVersion)
  assert.deepEqual(await round(page), saved)
})

test('interrupted first install announces offline availability only after a retry', async () => {
  const { open, context, release } = await site()
  const pending = Promise.withResolvers<Route>()
  await context.route('**/mask.png', (route) => pending.resolve(route), { times: 1 })
  const page = await open()
  await page.tap('#options')
  const route = await pending.promise
  const installing = await page.evaluateHandle(
    async () => (await navigator.serviceWorker.getRegistration())?.installing,
  )
  assert.match(await page.locator('#offline').innerText(), /noch nicht bestätigt/)
  await route.abort('connectionreset')
  await page.waitForFunction((worker) => worker?.state === 'redundant', installing)
  assert.equal(await page.evaluate(() => navigator.serviceWorker.getRegistration()), undefined)
  assert.equal(await page.evaluate(() => navigator.serviceWorker.controller), null)
  assert.match(await page.locator('#offline').innerText(), /noch nicht bestätigt/)
  await page.reload()
  await page.waitForSelector('.bus')
  await ready(page, release)
})

test('pending update resumes after a failed save is retried', async () => {
  const { open, root, release } = await site('busbande/')
  const page = await open()
  await ready(page, release)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      IDBObjectStore.prototype.put = put
      const request = put.call(this, value, key)
      this.transaction.abort()
      return request
    }
  })
  const bus = page.locator('.bus[aria-label*="Ausfahrt frei"]').first()
  const id = Number(await bus.getAttribute('data-bus'))
  await bus.tap()
  await page.getByText('Speichern fehlgeschlagen', { exact: true }).waitFor()
  await deploy(root, release)
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    await registration.update()
  })
  await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.ready).waiting))
  // Give the waiting worker a complete activation attempt. It must keep the old page alive.
  await page.waitForTimeout(1600)
  assert.equal(await page.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting), true)
  assert.equal((await round(page)).snapshot.round.moves.length, 0)
  await page.click('dialog .primary')
  await page.waitForFunction(
    (version) => document.querySelector('#play-version')?.textContent === version,
    nextVersion,
  )
  await page.waitForSelector('.bus')
  assert.deepEqual((await round(page)).snapshot.round.moves, [id])
})
