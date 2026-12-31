// SPDX-License-Identifier: AGPL-3.0-or-later

import { onTestFinished, test } from 'bun:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cloudflare } from '../scripts/cloudflare.ts'

const account = '1'.repeat(32)
const api = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers'
const worker = api + '/scripts/busbande'
const version = api + '/workers/busbande/versions/latest'
const liveVersion = {
  id: 'existing',
  compatibility_date: '2026-12-23',
  assets: { config: { base_path: '/', run_worker_first: false } },
}
const session = worker + '/assets-upload-session'
const upload = api + '/assets/upload?base64=true'
const publicUrl = 'https://games.gehri.xyz/busbande/'
const env = {
  CLOUDFLARE_API_TOKEN: 'test-only-api-key',
  CLOUDFLARE_ACCOUNT_ID: account,
  RELEASE_TAG: 'v1.2.3',
}
const oldPath = 'v-123456789abcde/game.js'
const wasmPath = 'v-99999999999999/game.wasm'
const webmanifest = 'v-99999999999999/game.webmanifest'
const headers =
  '# SPDX-License-Identifier: AGPL-3.0-or-later\n/busbande/\n  Cache-Control: no-cache, no-transform\n'
const wasm = Buffer.from([0, 97, 115, 109, 0, 254, 255])
const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const sw = (files: Record<string, string>) => 'const files = ' + JSON.stringify(files) + ';\n'
const current = sw({ 'index.html': sha('new'), [wasmPath]: sha(wasm), [webmanifest]: sha('{}') })
const previous = sw({ [oldPath]: sha('old') })
const ok = (result: object, status = 200) => Response.json({ success: true, result }, { status })

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'busbande-assets-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'dist', 'v-99999999999999'), { recursive: true })
  await mkdir(join(root, 'cloudflare'))
  await writeFile(join(root, 'cloudflare/_headers'), headers)
  for (const [path, data] of Object.entries({
    'index.html': 'new',
    'sw.js': current,
    [wasmPath]: wasm,
    [webmanifest]: '{}',
  })) {
    await writeFile(join(root, 'dist', path), data)
  }
  return root
}

async function prepare(root: string, oldContents = 'old') {
  await cloudflare(['--retain-live-assets'], root, {}, async (url, options) => {
    assert.equal(new Headers(options.headers).has('authorization'), false)
    if (url === publicUrl + 'sw.js') return new Response(previous)
    assert.equal(url, publicUrl + oldPath)
    return new Response(oldContents)
  })
}

test('direct API release retains previous assets, uploads only requested hashes and never changes routes', async () => {
  const root = await fixture()
  await prepare(root)
  const calls: string[] = []
  const wasmHash = sha(wasm.toString('base64') + 'wasm').slice(0, 32)
  const manifestHash = sha(Buffer.from('{}').toString('base64') + 'webmanifest').slice(0, 32)
  let buckets = 0
  await cloudflare(['--deploy'], root, env, async (url, options) => {
    calls.push(options.method + ' ' + url)
    assert.equal(options.redirect, 'error')
    const token = url === upload ? 'bucket-jwt' : env.CLOUDFLARE_API_TOKEN
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + token)
    if (url === version) return ok(liveVersion)
    if (url === session) {
      const { manifest } = JSON.parse(String(options.body))
      assert.deepEqual(
        Object.keys(manifest).sort(),
        [oldPath, wasmPath, webmanifest, 'index.html', 'sw.js'].map((x) => '/busbande/' + x).sort(),
      )
      assert.deepEqual(manifest['/busbande/' + wasmPath], { hash: wasmHash, size: wasm.length })
      assert.deepEqual(manifest['/busbande/' + webmanifest], { hash: manifestHash, size: 2 })
      return ok({ jwt: 'bucket-jwt', buckets: [[wasmHash], [manifestHash]] })
    }
    const form = await new Request(url, options).formData()
    if (url === upload) {
      const first = buckets++ === 0
      const hash = first ? wasmHash : manifestHash
      assert.deepEqual([...form.keys()], [hash])
      const part = form.get(hash)
      assert.ok(part instanceof File)
      assert.equal(part.type, first ? 'application/wasm' : 'application/manifest+json')
      assert.deepEqual(Buffer.from(await part.text(), 'base64'), first ? wasm : Buffer.from('{}'))
      return first ? ok({}, 202) : ok({ jwt: 'finished-jwt' }, 201)
    }
    assert.equal(url, worker)
    assert.deepEqual([...form.keys()], ['metadata'])
    const part = form.get('metadata')
    const metadata = JSON.parse(part instanceof Blob ? await part.text() : String(part))
    assert.deepEqual(metadata, {
      compatibility_date: '2026-12-23',
      annotations: { 'workers/tag': env.RELEASE_TAG },
      assets: {
        jwt: 'finished-jwt',
        config: { _headers: headers, html_handling: 'auto-trailing-slash', not_found_handling: 'none' },
      },
    })
    return ok({ id: 'busbande', has_assets: true })
  })
  assert.deepEqual(calls, [
    'GET ' + version,
    'POST ' + session,
    'POST ' + upload,
    'POST ' + upload,
    'PUT ' + worker,
  ])
})

test('reuse the session token when every asset is already present', async () => {
  const root = await fixture()
  await prepare(root)
  let deployments = 0
  await cloudflare(['--deploy'], root, env, async (url, options) => {
    if (url === version) return ok(liveVersion)
    if (url === session) return ok({ buckets: [], jwt: 'unchanged' })
    assert.equal(url, worker)
    deployments++
    const part = (await new Request(url, options).formData()).get('metadata')
    assert.equal(
      JSON.parse(part instanceof Blob ? await part.text() : String(part)).assets.jwt,
      'unchanged',
    )
    return ok({ id: 'busbande', has_assets: true })
  })
  assert.equal(deployments, 1)
})

test('missing worker, unexpected code, unrequested data or an incomplete upload never trigger a PUT', async () => {
  for (const problem of ['missing', 'module', 'bindings', 'unknown', 'incomplete', 'invalid-response']) {
    const root = await fixture()
    await prepare(root)
    let writes = 0
    await assert.rejects(
      cloudflare(['--deploy'], root, env, async (url, options) => {
        if (options.method === 'PUT') writes++
        if (url === version) {
          if (problem === 'missing') return new Response('missing', { status: 404 })
          if (problem === 'module') return ok({ ...liveVersion, main_module: 'app.js' })
          if (problem === 'bindings') return ok({ ...liveVersion, bindings: [{ type: 'kv_namespace' }] })
          return ok(liveVersion)
        }
        if (url === session) {
          if (problem === 'invalid-response')
            return Response.json({ success: false, errors: [{ message: env.CLOUDFLARE_API_TOKEN }] })
          const hash = JSON.parse(String(options.body)).manifest['/busbande/sw.js'].hash
          return ok({ jwt: 'session', buckets: [[problem === 'unknown' ? 'invalid' : hash]] })
        }
        return ok({}, 202)
      }),
      (e: Error) => !e.message.includes(env.CLOUDFLARE_API_TOKEN),
    )
    assert.equal(writes, 0, problem)
  }
})

test('no deployment is possible from an incomplete or altered previous release', async () => {
  const root = await fixture()
  await assert.rejects(prepare(root, 'corrupt'), /checksum/i)
  let contacted = false
  const send = async () => {
    contacted = true
    return ok({})
  }
  await assert.rejects(cloudflare(['--deploy'], root, env, send))
  await prepare(root)
  await writeFile(join(root, 'target/cloudflare/busbande', oldPath), 'corrupt again')
  await assert.rejects(cloudflare(['--deploy'], root, env, send), /checksum/i)
  assert.equal(contacted, false)
})

test('public verification checks bytes, cache directives and MIME without a token', async () => {
  const root = await fixture()
  for (const problem of ['none', 'mime', 'transform', 'body']) {
    const verify = cloudflare(['--verify'], root, {}, async (url, options) => {
      assert.equal(options.redirect, 'error')
      assert.equal(new Headers(options.headers).has('authorization'), false)
      const path = url.slice(publicUrl.length)
      const immutable = path.startsWith('v-')
      const cache =
        (immutable ? 'public, max-age=31536000, immutable' : 'no-cache') +
        (problem === 'transform' ? '' : ', no-transform')
      const mime =
        path === wasmPath
          ? 'application/wasm'
          : path === webmanifest
            ? 'application/manifest+json'
            : 'text/html'
      const body =
        path === wasmPath ? wasm : path === webmanifest ? '{}' : path === 'sw.js' ? current : 'new'
      return new Response(problem === 'body' ? 'different' : body, {
        headers: { 'cache-control': cache, 'content-type': problem === 'mime' ? 'text/plain' : mime },
      })
    })
    if (problem === 'none') await verify
    else await assert.rejects(verify)
  }
})

test('reject a changed index before contacting Cloudflare', async () => {
  const root = await fixture()
  await prepare(root)
  await writeFile(join(root, 'target/cloudflare/busbande/index.html'), 'corrupted')
  await assert.rejects(
    cloudflare(['--deploy'], root, env, async () => assert.fail('unexpected API request')),
    /checksum/i,
  )
})

test('after a lost PUT response confirm the active tagged version without repeating the write', async () => {
  for (const active of ['new', 'existing']) {
    const root = await fixture()
    await prepare(root)
    let writes = 0
    const action = cloudflare(['--deploy'], root, env, async (url, options) => {
      if (url === version)
        return writes === 0
          ? ok(liveVersion)
          : ok({ ...liveVersion, id: 'new', annotations: { 'workers/tag': env.RELEASE_TAG } })
      if (url === session) return ok({ buckets: [], jwt: 'unchanged' })
      if (url === worker + '/deployments')
        return ok({ deployments: [{ versions: [{ version_id: active, percentage: 100 }] }] })
      assert.equal(options.method, 'PUT')
      writes++
      throw Error('connection lost')
    })
    if (active === 'new') await action
    else await assert.rejects(action, /unconfirmed/i)
    assert.equal(writes, 1)
  }
})
