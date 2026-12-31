// SPDX-License-Identifier: AGPL-3.0-or-later

import { onTestFinished, test } from 'bun:test'
import assert from 'node:assert/strict'
import { chromium, type Page } from 'playwright'

const a = 'v-11111111111111'
const b = 'v-22222222222222'

// Serve the production worker and registration code without a compiled Rust game.
// Individual files can disappear or be replaced while installed windows stay open.
async function fixture() {
  const ts = new Bun.Transpiler({ loader: 'ts' })
  const worker = ts.transformSync(await Bun.file('web/sw.ts').text())
  const storage = ts.transformSync(await Bun.file('web/storage.ts').text())
  const files = new Map<string, string>()
  function publish(build: string) {
    files.clear()
    files.set(
      'index.html',
      `<body>
      <script type="module">
        import { registerOffline } from './${build}/storage.js'
        const view = document.body.dataset
        view.build = '${build}'
        registerOffline(
          (available, newer) => {
            view.available = String(available)
            view.newer = String(newer)
          },
          () => {},
          async () => {
            view.checked = 'yes'
            return !view.busy
          }
        ).catch(() => view.failed = 'yes')
      </script>`,
    )
    files.set(build + '/storage.js', storage)
    files.set(build + '/game.txt', 'puzzle ' + build)
    const hashes = Object.fromEntries(
      [...files].map(([key, data]) => [key, new Bun.CryptoHasher('sha256').update(data).digest('hex')]),
    )
    files.set(
      'sw.js',
      worker.replace('__FILES__', JSON.stringify(hashes)).replaceAll('__RELEASE__', build),
    )
  }
  publish(a)
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === '/') return new Response('Index')
      if (!path.startsWith('/busbande/')) return new Response('Another game')
      const file = path.slice('/busbande/'.length) || 'index.html'
      const data = files.get(file)
      if (!data) return new Response(null, { status: 404 })
      const type = file.endsWith('.html')
        ? 'text/html'
        : file.endsWith('.js')
          ? 'text/javascript'
          : 'text/plain'
      return new Response(data, { headers: { 'content-type': type, 'cache-control': 'no-store' } })
    },
  })
  onTestFinished(() => server.stop(true))
  const browser = await chromium.launch()
  onTestFinished(() => browser.close())
  const context = await browser.newContext()
  const url = new URL('busbande/', server.url).href
  async function open(ready = true) {
    const page = await context.newPage()
    page.setDefaultTimeout(4500)
    await page.goto(url)
    if (ready) await page.waitForSelector('body[data-available=true]', { state: 'attached' })
    return page
  }
  return { files, publish, open, context, url }
}

function status(page: Page) {
  return page.evaluate(
    () =>
      new Promise<string | false>((resolve) => {
        const channel = new MessageChannel()
        channel.port1.onmessage = (event) => resolve(event.data)
        navigator.serviceWorker.controller!.postMessage('offline', [channel.port2])
      }),
  )
}

test('cached bytes must match the release before the worker confirms offline readiness', async () => {
  const { open, url, context } = await fixture()
  const page = await open()
  assert.equal(await page.getAttribute('body', 'data-checked'), null)
  assert.equal(await status(page), a)
  await context.setOffline(true)
  await page.evaluate(
    async ({ url, a }) => {
      const cache = await caches.open('busbande:' + url + ':build:' + a)
      await cache.put('./' + a + '/game.txt', new Response('wrong build'))
    },
    { url, a },
  )
  assert.equal(await status(page), false)
  const wrong = await page.evaluate(
    async (a) =>
      fetch('./' + a + '/game.txt')
        .then((r) => r.text())
        .catch(() => null),
    a,
  )
  assert.notEqual(wrong, 'wrong build')
  await context.setOffline(false)
  const repaired = await page.evaluate(async (a) => (await fetch('./' + a + '/game.txt')).text(), a)
  assert.equal(repaired, 'puzzle ' + a)
  assert.equal(await status(page), a)
})

test('cache misses cannot mix the active release with newly deployed HTML', async () => {
  const { open, url, files } = await fixture()
  const page = await open()
  await page.evaluate(
    async ({ url, a }) => {
      const cache = await caches.open('busbande:' + url + ':build:' + a)
      await cache.delete('./index.html')
    },
    { url, a },
  )
  files.set('index.html', 'different build')
  const served = await page.evaluate(() =>
    fetch('./')
      .then((r) => (r.ok ? r.text() : null))
      .catch(() => null),
  )
  assert.equal(served, null)
})

test('activation only retires exact Busbande release caches', async () => {
  const { open, publish, url } = await fixture()
  const page = await open()
  const foreign = [
    'busbande:' + url + ':settings',
    'busbande:' + url + '2:build:' + a,
    'mauzdoku:' + url + '#test',
  ]
  await page.evaluate(async (names) => {
    for (const name of names) await (await caches.open(name)).put('/other/', new Response('keep'))
  }, foreign)
  publish(b)
  await page.evaluate(async () => (await navigator.serviceWorker.ready).update().then(() => {}))
  await page.waitForSelector('body[data-newer=true]', { state: 'attached' })
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  for (const name of foreign) {
    const keys = await page.evaluate(
      async (name) => (await (await caches.open(name)).keys()).map((key) => new URL(key.url).pathname),
      name,
    )
    assert.deepEqual(keys, ['/other/'])
  }
  const others = await page.evaluate(async () =>
    Promise.all(['/', '/busbande2/'].map(async (path) => (await fetch(path)).text())),
  )
  assert.deepEqual(others, ['Index', 'Another game'])
})

test('reconnection retries failed registration without reloading the document', async () => {
  const { open, files, publish } = await fixture()
  files.delete('sw.js')
  const page = await open(false)
  await page.waitForLoadState('networkidle')
  publish(a)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.waitForSelector('body[data-available=true]', { state: 'attached' })
  assert.equal(await status(page), a)
})

test('reconnection stages an update until every open tab is safe to switch', async () => {
  const { open, publish, context } = await fixture()
  const page = await open()
  const other = await open()
  await other.evaluate(() => (document.body.dataset.busy = 'saving'))
  await context.setOffline(true)
  publish(b)
  await context.setOffline(false)
  await other.waitForSelector('body[data-checked=yes]', { state: 'attached' })
  assert.equal(await status(page), a)
  await other.evaluate(() => delete document.body.dataset.busy)
  await page.waitForSelector('body[data-newer=true]', { state: 'attached' })
  assert.equal(await status(page), b)
  await context.setOffline(true)
  const old = await other.evaluate(async (a) => (await fetch('./' + a + '/game.txt')).text(), a)
  assert.equal(old, 'puzzle ' + a)
  const cold = await open()
  assert.equal(await cold.getAttribute('body', 'data-build'), b)
})

test('a failed asset download leaves no candidate cache and the next check retries', async () => {
  const { open, publish, files, url } = await fixture()
  const page = await open()
  publish(b)
  files.delete(b + '/game.txt')
  const result = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready
    const state = new Promise<string>((resolve) => {
      reg.addEventListener(
        'updatefound',
        () => {
          const candidate = reg.installing!
          candidate.addEventListener('statechange', () => resolve(candidate.state), { once: true })
        },
        { once: true },
      )
    })
    await reg.update()
    return state
  })
  assert.equal(result, 'redundant')
  assert.equal(
    await page.evaluate(async (key) => caches.has(key), 'busbande:' + url + ':build:' + b),
    false,
  )
  assert.equal(await status(page), a)
  publish(b)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.waitForSelector('body[data-newer=true]', { state: 'attached' })
  assert.equal(await status(page), b)
})

test('repair a waiting release if its assets are evicted before the last save finishes', async () => {
  const { open, url, publish } = await fixture()
  const page = await open()
  await page.evaluate(() => {
    delete document.body.dataset.checked
    document.body.dataset.busy = 'saving'
  })
  publish(b)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.waitForSelector('body[data-checked=yes]', { state: 'attached' })
  assert.equal(
    await page.evaluate(
      async ({ url, b }) => {
        const cache = await caches.open('busbande:' + url + ':build:' + b)
        return cache.delete('./' + b + '/game.txt')
      },
      { url, b },
    ),
    true,
  )
  await page.evaluate(() => delete document.body.dataset.busy)
  await page.waitForSelector('body[data-newer=true]', { state: 'attached' })
  assert.equal(await status(page), b)
})

test('long-running foreground windows discover releases without a navigation', async () => {
  const { open, publish, context } = await fixture()
  await context.clock.install()
  const page = await open()
  publish(b)
  await context.clock.fastForward('00:31:00')
  await page.waitForSelector('body[data-newer=true]', { state: 'attached' })
  assert.equal(await status(page), b)
})
