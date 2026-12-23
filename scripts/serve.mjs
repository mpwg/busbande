import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'

const mime = {
  '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
  '.json':'application/json', '.webmanifest':'application/manifest+json',
  '.png':'image/png', '.css':'text/css', '.svg':'image/svg+xml',
  '.woff2':'font/woff2', '.wasm':'application/wasm', '.txt':'text/plain'
}
export function server(root = resolve('dist')) {
  return createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
      const file = resolve(root, '.' + (path.endsWith('/') ? path + 'index.html' : path))
      if (!file.startsWith(root + sep)) throw Error()
      const data = await readFile(file)
      res.writeHead(200, {
        'Content-Type': mime[extname(file)] || 'application/octet-stream',
        'Cache-Control': path.startsWith('/v-') ? 'public, max-age=31536000, immutable' : 'no-cache',
        'X-Content-Type-Options':'nosniff'
      }).end(req.method === 'HEAD' ? null : data)
    } catch { res.writeHead(404).end() }
  })
}
if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4173)
  server().listen(port, '127.0.0.1', () => console.log('Busbande · http://127.0.0.1:' + port))
}
