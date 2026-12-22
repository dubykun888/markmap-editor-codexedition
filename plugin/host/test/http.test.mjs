import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { get } from 'node:http'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { HostError } from '../errors.js'
import { maxImageBytes, readImage } from '../files.js'
import { startServer } from '../index.js'
import { collectRoots } from '../paths.js'

async function session(t, roots = []) {
  const { server, url } = await startServer({ roots })
  t.after(() => server.close())
  return { server, url, origin: new URL(url).origin }
}

async function images(t) {
  const base = await mkdtemp(join(import.meta.dirname, '.images-'))
  t.after(async () => {
    assert.equal(dirname(base), import.meta.dirname)
    await rm(base, { recursive: true, maxRetries: 3 })
  })
  const root = join(await realpath(base), 'books')
  await mkdir(root)
  const roots = await collectRoots([{ path: root, kind: 'workspace' }])
  const { url } = await session(t, roots)
  const request = path => fetch(url + 'api/file?path=' + encodeURIComponent(path))
  return { base, root, roots, request }
}

test('a session binds only IPv4 loopback and requires its own random path on every route', async t => {
  const { url, server, origin } = await session(t)
  const other = await session(t)
  assert.equal(server.address().address, '127.0.0.1')
  assert.match(new URL(url).pathname, /^\/[\w-]{43}\/$/)
  assert.notEqual(new URL(url).pathname, new URL(other.url).pathname)
  for (const path of ['/', new URL(other.url).pathname, '/client.js', '/icon.svg', '/api/file', '/api/markmap/rpc']) {
    const response = await fetch(origin + path)
    assert.equal(response.status, 404)
    assert.ok(!(await response.text()).includes(new URL(url).pathname))
  }
  for (const path of ['host/files.js', 'client/dist/client.js', 'samples/welcome.md', 'api/markmap/rpc']) {
    assert.equal((await fetch(url + path)).status, 404)
  }
  const [forged] = await once(get(url, { headers: { host: 'example.invalid' } }), 'response')
  forged.resume()
  assert.equal(forged.statusCode, 404)
})

test('entry serves a fixed CSP-protected shell and the exact bundled client', async t => {
  const { url } = await session(t)
  const page = await fetch(url + '?file=%3Cscript%3Ebad%3C%2Fscript%3E&lang=en&mode=text')
  assert.equal(page.status, 200)
  assert.equal(page.headers.get('referrer-policy'), 'same-origin')
  assert.equal(page.headers.get('cache-control'), 'no-store')
  assert.match(page.headers.get('content-security-policy'), /script-src 'self';/)
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  const html = await page.text()
  assert.match(html, /id="root"/)
  assert.match(html, /src="client.js"/)
  assert.doesNotMatch(html, /bad/)
  const script = await fetch(url + 'client.js')
  assert.equal(script.status, 200)
  assert.match(script.headers.get('content-type'), /javascript/)
  assert.deepEqual(Buffer.from(await script.arrayBuffer()),
    await readFile(new URL('../../client/dist/client.js', import.meta.url)))
  const icon = await fetch(url + 'icon.svg')
  assert.equal(icon.headers.get('content-type'), 'image/svg+xml')
})

test('RPC denies foreign origins, non-JSON submissions, preflights and cross-site resources', async t => {
  const { url, origin } = await session(t)
  const rpc = url + 'api/markmap/rpc'
  const post = headers => fetch(rpc, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ method: 'bootstrap', params: {} }),
  })
  for (const headers of [{ origin: 'null' }, { origin: 'https://example.invalid' },
    { origin: 'http://127.0.0.1' }, { 'sec-fetch-site': 'cross-site' }]) {
    const result = await post(headers)
    assert.equal(result.status, 403)
    assert.equal(result.headers.get('access-control-allow-origin'), null)
  }
  assert.equal((await fetch(rpc, { method: 'OPTIONS' })).status, 405)
  assert.equal((await post({ 'content-type': 'text/plain' })).status, 415)
  assert.equal((await fetch(url + 'icon.svg', { headers: { 'sec-fetch-site': 'same-site' } })).status, 403)
  assert.equal((await (await post({ origin, 'content-type': 'application/json; charset=utf-8' })).json()).ok, true)
})

test('RPC applies its streaming byte limit over the HTTP adapter', async t => {
  const { url } = await session(t)
  const body = async function * () {
    for (let i = 0; i < 5; i++) yield Buffer.alloc(420_000, 32)
  }
  const response = await fetch(url + 'api/markmap/rpc', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: body(), duplex: 'half',
  })
  assert.equal((await response.json()).error.code, 'TOO_LARGE')
})

test('normalized local images preserve bytes and cannot execute as scripts or standalone SVG documents', async t => {
  const { root, roots, request } = await images(t)
  const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
  const name = '图 + 100%.SVG'
  await writeFile(join(root, name), bytes)
  const path = root + '/notes/../' + name
  assert.deepEqual(await readImage(roots, path), { mimeType: 'image/svg+xml', bytes })
  const image = await request(path)
  assert.equal(image.status, 200)
  assert.equal(image.headers.get('content-type'), 'image/svg+xml')
  assert.equal(image.headers.get('x-content-type-options'), 'nosniff')
  assert.match(image.headers.get('content-security-policy'), /^sandbox; default-src 'none';/)
  assert.equal(image.headers.get('cross-origin-resource-policy'), 'same-origin')
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), bytes)
  const file = join(root, 'photo.JPEG')
  await writeFile(file, Buffer.from([255, 216, 255, 217]))
  assert.equal((await request(file)).headers.get('content-type'), 'image/jpeg')
  await truncate(file, maxImageBytes + 1)
  assert.equal((await request(file)).status, 413)
})

test('images cannot escape roots, follow redirected directories, or read other file types', async t => {
  const { base, root, roots, request } = await images(t)
  const outside = join(base, 'books-old')
  await mkdir(outside)
  await writeFile(join(outside, 'private.png'), 'private')
  await writeFile(join(root, 'notes.md'), 'private')
  await symlink(outside, join(root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir')
  for (const path of [join(root, 'notes.md'), join(root, 'alias', 'private.png'), join(outside, 'private.png'),
    root + '/../books-old/private.png', 'relative.png', '//example.invalid/file.png', join(root, 'missing.png')]) {
    const response = await request(path)
    assert.equal(response.status, 404, path)
    assert.doesNotMatch(await response.text(), /private/)
    await assert.rejects(readImage(roots, path), HostError)
  }
})

test('an unused session closes automatically', { timeout: 3000 }, async () => {
  const { server } = await startServer({ roots: [], idleMs: 30 })
  await once(server, 'close')
  assert.equal(server.listening, false)
})
