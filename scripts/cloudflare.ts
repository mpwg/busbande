// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const output = 'target/cloudflare'
const app = join(output, 'busbande')
const publicUrl = new URL('https://games.gehri.xyz/busbande/')
const releaseAsset = /^v-[a-f0-9]{14}\/[\w.-]+$/

async function download(path: string) {
  const response = await fetch(new URL(path, publicUrl), {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response
}

if (process.argv.includes('--verify')) {
  const release = (await readdir('dist')).find((name) => /^v-[a-f0-9]{14}$/.test(name))
  if (!release) throw new Error('Kein Spielbuild in dist/')
  const files = [
    ['', 'index.html'],
    ['sw.js', 'sw.js'],
    ...(await readdir(join('dist', release))).map((file) => [
      release + '/' + file,
      release + '/' + file,
    ]),
  ]
  await Promise.all(
    files.map(async ([path, local]) => {
      const response = await download(path)
      const cache = response.headers.get('cache-control') ?? ''
      if (!(path.startsWith(release) ? cache.includes('immutable') : cache.includes('no-cache'))) {
        throw new Error(`${path || '/busbande/'}: Cache-Control ${cache}`)
      }
      const contentType = response.headers.get('content-type')?.split(';')[0]
      if (path.endsWith('.wasm') && contentType !== 'application/wasm') {
        throw new Error(`${path}: Content-Type ${contentType}`)
      }
      if (path.endsWith('.webmanifest') && contentType !== 'application/manifest+json') {
        throw new Error(`${path}: Content-Type ${contentType}`)
      }
      if (!(await readFile(join('dist', local))).equals(Buffer.from(await response.arrayBuffer()))) {
        throw new Error(`${path || '/busbande/'}: Unerwarteter Build-Inhalt`)
      }
    }),
  )
  console.log(`${publicUrl.href} · ${files.length} Dateien geprüft`)
} else {
  await rm(output, { recursive: true, force: true })
  await cp('dist', app, { recursive: true })
  await cp('cloudflare/_headers', join(output, '_headers'))
  if (process.argv.includes('--retain-live-assets')) {
    const worker = await (await download('sw.js')).text()
    const manifest = worker.match(/^const files = (\{[^\n]+\});?$/m)
    if (!manifest) throw new Error('Dateiliste des veröffentlichten Service Workers fehlt')
    const files: Record<string, string> = JSON.parse(manifest[1])
    const entries = Object.entries(files).filter(([path]) => releaseAsset.test(path))
    if (!entries.length) throw new Error('Veröffentlichter Build enthält keine versionierten Dateien')
    await Promise.all(
      entries.map(async ([path, digest]) => {
        const bytes = Buffer.from(await (await download(path)).arrayBuffer())
        if (createHash('sha256').update(bytes).digest('hex') !== digest) {
          throw new Error(`${path}: Prüfsumme des veröffentlichten Builds stimmt nicht`)
        }
        await mkdir(join(app, path.split('/')[0]), { recursive: true })
        await writeFile(join(app, path), bytes)
      }),
    )
  }
}
