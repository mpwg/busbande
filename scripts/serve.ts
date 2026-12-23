// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'

const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain',
}

interface ServerOptions {
  root?: string
  tls?: { cert: Buffer; key: Buffer }
  port?: number
  hostname?: string
}

export function server({ root = 'dist', tls, port = 0, hostname = '127.0.0.1' }: ServerOptions = {}) {
  const base = resolve(root)
  return Bun.serve({
    hostname,
    port,
    tls,
    development: false,
    async fetch(req) {
      try {
        const path = decodeURIComponent(new URL(req.url).pathname)
        const file = resolve(base, '.' + (path.endsWith('/') ? path + 'index.html' : path))
        if (!file.startsWith(base + sep)) return new Response(null, { status: 404 })
        const data = await readFile(file)
        return new Response(req.method === 'HEAD' ? null : data, {
          headers: {
            'Content-Type': mime[extname(file)] || 'application/octet-stream',
            'Cache-Control': path.startsWith('/v-') ? 'public, max-age=31536000, immutable' : 'no-cache',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      } catch {
        return new Response(null, { status: 404 })
      }
    },
  })
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4173)
  const hostname = process.env.BUSBANDE_HOST ?? '127.0.0.1'
  const { TLS_CERT_FILE, TLS_KEY_FILE } = process.env
  if (Boolean(TLS_CERT_FILE) !== Boolean(TLS_KEY_FILE)) {
    throw Error('TLS braucht TLS_CERT_FILE und TLS_KEY_FILE.')
  }
  const tls =
    TLS_CERT_FILE && TLS_KEY_FILE
      ? { cert: await readFile(TLS_CERT_FILE), key: await readFile(TLS_KEY_FILE) }
      : undefined
  console.log('Busbande · ' + server({ port, hostname, tls }).url.href)
}
