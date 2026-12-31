// SPDX-License-Identifier: AGPL-3.0-or-later

import { createHash } from 'node:crypto'
import { extname } from 'node:path'

export type RequestFn = (url: string, options: RequestInit) => Promise<Response>

type ApiResult = {
  main_module?: string
  bindings?: unknown[]
  compatibility_date?: string
  compatibility_flags?: string[]
  assets?: { config?: { base_path?: string; run_worker_first?: boolean } }
  buckets?: string[][]
  jwt?: string
  id?: string
  has_assets?: boolean
  annotations?: Record<string, string>
  deployments?: Array<{ versions: Array<{ version_id: string; percentage: number }> }>
}

// https://developers.cloudflare.com/workers/static-assets/direct-upload/
export async function deploy(
  files: Map<string, Buffer>,
  headers: string,
  env: Record<string, string | undefined>,
  request: RequestFn,
) {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account, RELEASE_TAG: tag } = env
  if (
    !account ||
    !/^[a-f0-9]{32}$/i.test(account) ||
    !token?.trim() ||
    !tag ||
    !/^v\d+\.\d+\.\d+$/.test(tag)
  ) {
    throw new Error('Expected CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and a stable RELEASE_TAG')
  }
  const api = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers'
  const worker = '/scripts/busbande'

  async function send(
    method: string,
    path: string,
    body?: FormData | string,
    auth = token,
  ): Promise<ApiResult> {
    const response = await request(api + path, {
      method,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
      headers: {
        authorization: 'Bearer ' + auth,
        ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}),
      },
    })
    const reply = (await response.json().catch(() => null)) as {
      success?: boolean
      result?: ApiResult
    } | null
    if (!response.ok || reply?.success !== true || !reply.result) {
      throw new Error('Cloudflare ' + method + ' ' + path + ' failed (HTTP ' + response.status + ')')
    }
    return reply.result
  }

  // Never create a new worker or replace a Worker with code or bindings.
  const latest = '/workers/busbande/versions/latest'
  const current = await send('GET', latest)
  const config = current.assets?.config
  if (
    !current.id ||
    !config ||
    current.main_module ||
    current.bindings?.length ||
    current.compatibility_flags?.length ||
    !current.compatibility_date ||
    (config.base_path && config.base_path !== '/') ||
    config.run_worker_first
  ) {
    throw new Error('Expected the existing static-assets-only busbande Worker')
  }

  const manifest: Record<string, { hash: string; size: number }> = {}
  const uploads = new Map<string, Blob>()
  for (const [name, bytes] of files) {
    const content = bytes.toString('base64')
    const hash = createHash('sha256')
      .update(content + extname(name).slice(1))
      .digest('hex')
      .slice(0, 32)
    manifest[name] = { hash, size: bytes.length }
    uploads.set(hash, new Blob([content], { type: Bun.file(name).type }))
  }
  const { jwt, buckets } = await send(
    'POST',
    worker + '/assets-upload-session',
    JSON.stringify({ manifest }),
  )
  if (!jwt || !Array.isArray(buckets)) throw new Error('Invalid asset upload session')
  let completionToken = buckets.length === 0 ? jwt : undefined
  for (const bucket of buckets) {
    const form = new FormData()
    for (const hash of bucket) {
      const file = uploads.get(hash)
      if (!file) throw new Error('Unknown asset requested by Cloudflare')
      form.set(hash, file, hash)
    }
    const uploaded = await send('POST', '/assets/upload?base64=true', form, jwt)
    completionToken = uploaded.jwt
  }
  if (!completionToken) throw new Error('Missing asset completion token')
  const metadata = {
    compatibility_date: current.compatibility_date,
    annotations: { 'workers/tag': tag },
    assets: {
      jwt: completionToken,
      config: { _headers: headers, html_handling: 'auto-trailing-slash', not_found_handling: 'none' },
    },
  }
  const form = new FormData()
  form.set(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' }),
    'metadata.json',
  )
  // Only this request activates a release. Never retry an ambiguous write.
  const result = await send('PUT', worker, form).catch(() => undefined)
  if (result?.id !== 'busbande' || !result.has_assets) {
    const after = await send('GET', latest)
    const active = (await send('GET', worker + '/deployments')).deployments?.[0]?.versions
    if (
      !after.id ||
      after.id === current.id ||
      after.annotations?.['workers/tag'] !== tag ||
      active?.length !== 1 ||
      active[0].version_id !== after.id ||
      active[0].percentage !== 100
    ) {
      throw new Error('Unconfirmed busbande deployment. Inspect the active version before retrying.')
    }
  }
  console.log('Uploaded busbande ' + tag + ' with ' + files.size + ' assets')
}
