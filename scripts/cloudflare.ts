// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from 'node:crypto'
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { deploy, type RequestFn } from './cloudflare-deploy.ts'

const publicUrl = new URL('https://games.gehri.xyz/busbande/')
const releaseAsset = /^v-[a-f0-9]{14}\/[\w-][\w.-]*$/

async function download(path: string, request: RequestFn) {
  const response = await request(new URL(path, publicUrl).href, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return response
}

function assets(worker: string, includeEntry = false) {
  const manifest = worker.match(/^const files = (\{[^\n]+\});?$/m)
  if (!manifest) throw new Error('Missing service worker file list')
  const files: Record<string, string> = JSON.parse(manifest[1])
  const entries = Object.entries(files).filter(([path]) => path !== 'index.html')
  if (
    !entries.length ||
    entries.some(([path, digest]) => !releaseAsset.test(path) || !/^[a-f0-9]{64}$/.test(digest))
  ) {
    throw new Error('Invalid release asset list')
  }
  if (includeEntry) {
    const digest = files['index.html']
    if (!/^[a-f0-9]{64}$/.test(digest)) throw new Error('Missing index.html checksum')
    entries.push(['index.html', digest])
  }
  return entries
}

function verifyBytes(path: string, bytes: Buffer, digest: string) {
  if (createHash('sha256').update(bytes).digest('hex') !== digest) {
    throw new Error(`${path}: release checksum mismatch`)
  }
}

async function verify(dist: string, request: RequestFn) {
  const release = (await readdir(dist)).find((name) => /^v-[a-f0-9]{14}$/.test(name))
  if (!release) throw new Error('Missing game build in dist/')
  const files = [
    ['', 'index.html'],
    ['sw.js', 'sw.js'],
    ...(await readdir(join(dist, release))).map((file) => [release + '/' + file, release + '/' + file]),
  ]
  await Promise.all(
    files.map(async ([path, local]) => {
      const response = await download(path, request)
      const cache = response.headers.get('cache-control') ?? ''
      const directives = cache.toLowerCase().split(/,\s*/)
      if (
        !directives.includes('no-transform') ||
        !directives.includes(path.startsWith(release) ? 'immutable' : 'no-cache')
      ) {
        throw new Error(`${path || '/busbande/'}: Cache-Control ${cache}`)
      }
      const contentType = response.headers.get('content-type')?.split(';')[0]
      if (path.endsWith('.wasm') && contentType !== 'application/wasm') {
        throw new Error(`${path}: Content-Type ${contentType}`)
      }
      if (path.endsWith('.webmanifest') && contentType !== 'application/manifest+json') {
        throw new Error(`${path}: Content-Type ${contentType}`)
      }
      if (!(await readFile(join(dist, local))).equals(Buffer.from(await response.arrayBuffer()))) {
        throw new Error(`${path || '/busbande/'}: release bytes differ`)
      }
    }),
  )
  console.log(`${publicUrl.href} · verified ${files.length} files`)
}

export async function cloudflare(
  args: string[],
  root: string,
  env: Record<string, string | undefined>,
  request: RequestFn,
) {
  const output = join(root, 'target/cloudflare')
  const app = join(output, 'busbande')
  const dist = join(root, 'dist')
  const previous = join(output, 'previous-sw.js')
  if (
    args.length > 1 ||
    (args.length && !['--verify', '--retain-live-assets', '--deploy'].includes(args[0]))
  ) {
    throw new Error('Expected --verify, --retain-live-assets or --deploy')
  }
  if (args[0] === '--verify') return verify(dist, request)
  if (args[0] === '--deploy') {
    // The previous manifest is written only after every download succeeded.
    // Including only manifest entries keeps it and _headers out of public paths.
    const files = new Map<string, Buffer>()
    const current = await readFile(join(app, 'sw.js'), 'utf8')
    const retained = await readFile(previous, 'utf8')
    for (const [path, digest] of [...assets(retained), ...assets(current, true)]) {
      const bytes = await readFile(join(app, path))
      verifyBytes(path, bytes, digest)
      files.set('/busbande/' + path, bytes)
    }
    files.set('/busbande/sw.js', Buffer.from(current))
    return deploy(files, await readFile(join(output, '_headers'), 'utf8'), env, request)
  }
  await rm(output, { recursive: true, force: true })
  await cp(dist, app, { recursive: true })
  await cp(join(root, 'cloudflare/_headers'), join(output, '_headers'))
  if (args[0] === '--retain-live-assets') {
    const worker = await (await download('sw.js', request)).text()
    await Promise.all(
      assets(worker).map(async ([path, digest]) => {
        const bytes = Buffer.from(await (await download(path, request)).arrayBuffer())
        verifyBytes(path, bytes, digest)
        await mkdir(join(app, path.split('/')[0]), { recursive: true })
        await writeFile(join(app, path), bytes)
      }),
    )
    await writeFile(previous, worker)
  }
}

if (import.meta.main) await cloudflare(process.argv.slice(2), '.', process.env, fetch)
