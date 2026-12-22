import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { startServer } from '../index.js'
import { collectRoots } from '../paths.js'
import { handleRequest } from '../server.js'

const endpoint = 'https://localhost/api/markmap/rpc'
const post = (body, headers) => new Request(endpoint, { method: 'POST', headers, body })
const rpc = (method, params) => post(JSON.stringify({ method, params }), { 'content-type': 'application/json' })

async function session(t, roots) {
  const { server, url } = await startServer({ roots, idleMs: 0 })
  t.after(() => server.close())
  return (method, params) => fetch(url + 'api/markmap/rpc', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: new URL(url).origin },
    body: JSON.stringify({ method, params }),
  }).then(response => decode(response))
}

async function decode(response, status = 200) {
  assert.equal(response.status, status)
  assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const body = await response.json()
  if (body.ok === false) {
    assert.deepEqual(Object.keys(body).sort(), ['error', 'ok'])
    assert.deepEqual(Object.keys(body.error).sort(), ['code', 'details', 'message'])
    assert.equal(typeof body.error.message, 'string')
    assert.ok(body.error.message)
  } else {
    assert.equal(body.ok, true)
    assert.deepEqual(Object.keys(body).sort(), ['ok', 'result'])
  }
  return body
}

async function fixture(t) {
  const base = await mkdtemp(join(import.meta.dirname, '.rpc-'))
  t.after(async () => {
    assert.equal(dirname(base), import.meta.dirname)
    await rm(base, { recursive: true, maxRetries: 3 })
  })
  return realpath(base)
}

test('bootstrap returns only supplied roots with the service limits', async t => {
  const root = await fixture(t)
  const roots = await collectRoots([{ path: root, kind: 'workspace' }])
  const call = await session(t, roots)
  const { result } = await call('bootstrap', {})
  assert.deepEqual(result.limits, { maxFileBytes: 1_500_000, maxBodyBytes: 2_000_000 })
  assert.deepEqual(result.roots, roots)
})

test('bootstrap deduplicates directories, retains stable IDs and refreshes access per request', async t => {
  const base = await fixture(t)
  const a = join(base, 'A')
  const b = join(base, 'B')
  const cwd = join(base, 'work')
  const file = join(a, 'a.md')
  for (const dir of [a, b, cwd]) await mkdir(dir)
  await writeFile(file, 'original')
  let candidates = [
    { path: a, title: 'First' },
    { path: process.platform === 'win32' ? a.toUpperCase() : a + '/', title: 'Duplicate' },
    { path: join(base, 'missing') }, { path: file }, { path: 'relative' },
    { path: cwd, title: '工作目录' },
  ]
  const getRoots = () => collectRoots(candidates.map(r => ({ ...r, kind: 'workspace' })))
  const call = async (method, params) => decode(await handleRequest(rpc(method, params), getRoots))
  const roots = async () => (await call('bootstrap', {})).result.roots.filter(r => r.kind === 'workspace')
  const first = await roots()
  assert.deepEqual(first.map(r => [r.title, r.path]), [['First', a], ['工作目录', cwd]])
  assert.match(first[0].id, /^workspace:.+/)
  assert.equal((await call('open', { path: file })).result.text, 'original')
  assert.equal((await call('list', { root: b })).error.code, 'FORBIDDEN')
  candidates = [{ path: b, title: 'Second' }, { path: a, title: 'Renamed' }]
  assert.deepEqual((await call('list', { root: b })).result, { root: b, files: [], truncated: false })
  assert.equal((await roots())[1].id, first[0].id)
  candidates = []
  assert.equal((await call('open', { path: file })).error.code, 'FORBIDDEN')
})

test('collecting roots never authorizes a redirected workspace ancestor', async t => {
  const base = await fixture(t)
  const parent = join(base, 'projects')
  const root = join(parent, 'workspace')
  const outside = join(base, 'outside')
  const redirected = join(outside, 'workspace')
  await mkdir(root, { recursive: true })
  await mkdir(redirected, { recursive: true })
  const fetch = request => handleRequest(request, () => collectRoots([{ path: root, kind: 'workspace' }]))
  const workspaces = async () => {
    const { result } = await decode(await fetch(rpc('bootstrap', {})))
    return result.roots.filter(r => r.kind === 'workspace').map(r => r.path)
  }
  assert.deepEqual(await workspaces(), [root])
  await rename(parent, join(base, 'previous'))
  await symlink(outside, parent, process.platform === 'win32' ? 'junction' : 'dir')
  assert.deepEqual(await workspaces(), [])
  const { error } = await decode(await fetch(rpc('list', { root: redirected })))
  assert.equal(error.code, 'FORBIDDEN')
})

test('the complete edit flow returns JSON results and actionable conflict details over Fetch', async t => {
  const root = await fixture(t)
  const call = await session(t, await collectRoots([{ path: root, kind: 'workspace' }]))
  const { result: original } = await call('create', { root, relativePath: 'new/map.md', text: '# 你好\r\n' })
  const { path, revision } = original
  assert.deepEqual(await call('open', { path }), { ok: true, result: original })
  assert.equal((await call('stat', { path })).result.revision, revision)
  assert.equal((await call('list', { root })).result.files[0].path, path)
  const saved = await call('save', { path, text: '# next', expectedRevision: revision })
  const stale = await call('save', { path, text: '# stale', expectedRevision: revision })
  assert.equal(stale.error.code, 'CONFLICT')
  assert.deepEqual(stale.error.details, { current: saved.result })
  const forced = await call('save', { path, text: '# latest', expectedRevision: revision, force: true })
  assert.equal(forced.result.text, '# latest')
  assert.equal((await call('open', { path })).result.text, '# latest')
})

test('invalid envelopes, parameter types and unknown RPC methods cannot perform operations', async t => {
  const root = await fixture(t)
  const path = join(root, 'target.md')
  const fetch = request => handleRequest(request, () => collectRoots([{ path: root, kind: 'workspace' }]))
  const save = { path, text: 'draft', expectedRevision: null }
  for (const payload of [
    null, [], 'open', {}, { method: 123, params: {} }, { method: 'open' },
    { method: 'bootstrap', params: null }, { method: 'bootstrap', params: [], roots: [] },
    { method: 'list', params: { root: {} } }, { method: 'stat', params: { path: 123 } },
    { method: 'open', params: { path, roots: [root] } },
    { method: 'save', params: { path, text: 'draft', force: true } },
    { method: 'save', params: { ...save, expectedRevision: 1 } },
    { method: 'save', params: { ...save, force: 'false' } },
    { method: 'save', params: { ...save, text: '\uD800' } },
    { method: 'create', params: { root, relativePath: 'target.md', text: {} } },
  ]) {
    const { error } = await decode(await fetch(post(JSON.stringify(payload))))
    assert.equal(error.code, 'INVALID_REQUEST')
    assert.deepEqual(error.details, {})
  }
  for (const method of ['delete', 'constructor', '__proto__']) {
    assert.equal((await decode(await fetch(rpc(method, {})))).error.code, 'METHOD_NOT_FOUND')
  }
  assert.equal((await decode(await fetch(rpc('stat', { path })))).result.exists, false)
})

test('invalid JSON and malformed UTF-8 return a sanitized error envelope', async () => {
  for (const body of ['{"params":', Buffer.from([0x22, 0x80, 0x22])]) {
    const { error } = await decode(await handleRequest(post(body), () => []), 400)
    assert.equal(error.code, 'INVALID_REQUEST')
    assert.deepEqual(error.details, {})
  }
})

test('the 2,000,000-byte request cap counts actual bytes even with a misleading header', async () => {
  const valid = JSON.stringify({ method: 'bootstrap', params: {} }).padEnd(2_000_000)
  const ok = await decode(await handleRequest(post(valid), () => []))
  assert.equal(ok.ok, true)
  for (const request of [
    post(valid + ' '),
    post('图'.repeat(666_667), { 'content-length': '1' }),
    post('{}', { 'content-length': '2000001' }),
  ]) {
    const { error } = await decode(await handleRequest(request, () => []))
    assert.equal(error.code, 'TOO_LARGE')
  }
})

test('unexpected Host failures never expose native messages or stack traces', async () => {
  const getRoots = () => { throw new SyntaxError('secret') }
  const { error } = await decode(await handleRequest(rpc('bootstrap', {}), getRoots))
  assert.equal(error.code, 'IO_ERROR')
  assert.deepEqual(error.details, {})
  assert.doesNotMatch(error.message, /secret|\n|Error:/)
})
