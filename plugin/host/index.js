import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { readImage } from './files.js'
import { handleRequest } from './server.js'

const host = '127.0.0.1'
const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Markmap Editor · Codex</title>
  <link rel="icon" href="icon.svg" type="image/svg+xml">
  <script defer src="client.js"></script>
</head>
<body><div id="root"></div></body>
</html>`

const pagePolicy = [
  "default-src 'none'", "script-src 'self'", "style-src 'unsafe-inline'",
  "connect-src 'self'", "img-src 'self' http: https: data:", "frame-ancestors 'none'",
  "base-uri 'none'", "form-action 'none'",
].join('; ')

function respond(res, status, type, body) {
  res.writeHead(status, { 'content-type': type })
  res.end(body)
}

function reject(res, status = 404) {
  respond(res, status, 'text/plain; charset=utf-8', 'Request unavailable')
}

async function serve(req, res, prefix, roots, timer) {
  // The capability lives in the path. Never send it to other origins, even
  // when a map embeds external images or the user follows a Markdown link.
  res.setHeader('referrer-policy', 'no-referrer')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('cross-origin-resource-policy', 'same-origin')
  res.setHeader('cross-origin-opener-policy', 'same-origin')
  // Even if opened as a standalone document, a workspace SVG must be inert.
  res.setHeader('content-security-policy',
    "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")

  const authority = host + ':' + req.socket.localPort
  const origin = 'http://' + authority
  if (req.headers.host !== authority || !req.url.startsWith(prefix)) return reject(res)
  const route = req.url.slice(prefix.length).split('?', 1)[0]
  const page = req.method === 'GET' && route === ''
  const site = req.headers['sec-fetch-site']
  // A user can follow a link to the editor. Subresources and file operations
  // must come from this exact origin, even on another loopback port.
  if ((req.headers.origin !== undefined && req.headers.origin !== origin) ||
      (!page && site && site !== 'same-origin' && site !== 'none')) return reject(res, 403)

  if (page) {
    timer?.refresh()
    // Keep Origin on a same-origin POST. A page-wide no-referrer policy
    // can otherwise cause browsers to send the opaque origin "null".
    res.setHeader('referrer-policy', 'same-origin')
    res.setHeader('content-security-policy', pagePolicy)
    return respond(res, 200, 'text/html; charset=utf-8', html)
  }
  if (req.method === 'POST' && route === 'api/markmap/rpc') {
    const type = req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase()
    if (type !== 'application/json') return reject(res, 415)
    timer?.refresh()
    // Keep the socket usable for the error envelope if the body is too large.
    const response = await handleRequest({
      method: req.method,
      headers: new Headers(req.headers),
      body: req.iterator({ destroyOnReturn: false }),
    }, () => roots)
    res.writeHead(response.status, Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
    return
  }
  if (req.method !== 'GET') return reject(res, 405)
  if (route === 'client.js' || route === 'icon.svg') {
    timer?.refresh()
    const icon = route === 'icon.svg'
    const asset = new URL(icon ? '../icon.svg' : '../client/dist/client.js', import.meta.url)
    return respond(res, 200, icon ? 'image/svg+xml' : 'text/javascript; charset=utf-8', await readFile(asset))
  }
  if (route === 'api/file') {
    try {
      const { mimeType, bytes } = await readImage(roots, new URL(req.url, origin).searchParams.get('path'))
      timer?.refresh()
      return respond(res, 200, mimeType, bytes)
    } catch (error) {
      return reject(res, error.code === 'TOO_LARGE' ? 413 : 404)
    }
  }
  reject(res)
}

export async function startServer({ roots, port = 0, idleMs = 2 * 60 * 60 * 1000 }) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port')
  if (!Number.isInteger(idleMs) || idleMs < 0 || idleMs > 2_147_483_647) throw new RangeError('Invalid idleMs')
  const prefix = '/' + randomBytes(32).toString('base64url') + '/'
  let timer
  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    serve(req, res, prefix, roots, timer).catch(() => {
      if (res.headersSent) res.destroy()
      else reject(res, 500)
    })
  })
  server.listen(port, host)
  await once(server, 'listening')
  if (idleMs) {
    timer = setTimeout(() => server.close(), idleMs).unref()
    server.once('close', () => clearTimeout(timer))
  }
  return { server, url: 'http://' + host + ':' + server.address().port + prefix }
}
