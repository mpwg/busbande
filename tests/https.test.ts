// SPDX-License-Identifier: AGPL-3.0-or-later

import { onTestFinished, test } from 'bun:test'
import { createHash, X509Certificate } from 'node:crypto'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { server } from '../scripts/serve.ts'

// A temporary self-signed certificate tests HTTPS delivery on loopback only.
// No credentials, persistent trust settings or externally reachable listener.
test('HTTPS · manifest scope, cache headers, MIME and offline cold launch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'busbande-https-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const cert = join(dir, 'cert.pem'),
    key = join(dir, 'key.pem')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  )
  const host = server({ tls: { key: await readFile(key), cert: await readFile(cert) } })
  onTestFinished(() => host.stop(true))
  const url = host.url.href
  // Trust only this disposable test key in the child browser, including its service worker.
  const spki = new X509Certificate(await readFile(cert)).publicKey.export({
    type: 'spki',
    format: 'der',
  })
  const pin = createHash('sha256').update(spki).digest('base64')
  const browser = await chromium.launch({ args: ['--ignore-certificate-errors-spki-list=' + pin] })
  onTestFinished(() => browser.close())
  const ctx = await browser.newContext({
    locale: 'de-AT',
    ignoreHTTPSErrors: true,
    viewport: { width: 393, height: 852 },
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(7500)
  page.on('console', (m) => {
    if (m.type() === 'error') console.info(m.text())
  })
  const main = await page.goto(url)
  assert.ok(main)
  assert.equal(main.headers()['cache-control'], 'no-cache')
  await page.waitForSelector('.bus')
  const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute('href')
  assert.ok(manifestUrl)
  const manifest = await ctx.request.get(new URL(manifestUrl, url).href)
  assert.ok(manifest.ok())
  const { display, scope, icons, start_url } = (await manifest.json()) as {
    display: string
    scope: string
    icons: { src: string }[]
    start_url: string
  }
  assert.equal(display, 'standalone')
  assert.equal(new URL(scope, manifest.url()).href, url)
  assert.equal(new URL(start_url, manifest.url()).href, url)
  for (const entry of icons) {
    const response = await ctx.request.get(new URL(entry.src, manifest.url()).href)
    assert.equal(response.headers()['content-type'], 'image/png')
  }
  for (const module of ['worker', 'web', 'render']) {
    const response = await ctx.request.head(new URL(module + '_bg.wasm', manifest.url()).href)
    assert.equal(response.headers()['content-type'], 'application/wasm')
    assert.match(response.headers()['cache-control'], /immutable/)
  }
  await page.click('#options')
  await page.waitForFunction(() => document.querySelector('#offline')?.textContent?.startsWith('Alle'))
  const buses = await page.locator('.bus').evaluateAll((all) => all.map((b) => b.ariaLabel))
  await page.close()
  await host.stop(true)
  await ctx.setOffline(true)
  const cold = await ctx.newPage()
  await cold.goto(url)
  await cold.waitForSelector('.bus', { timeout: 7500 })
  assert.deepEqual(await cold.locator('.bus').evaluateAll((all) => all.map((b) => b.ariaLabel)), buses)
})
