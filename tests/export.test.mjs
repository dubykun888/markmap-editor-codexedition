import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { crc32 } from 'node:zlib'
import { client } from './mcp-client.mjs'

const repo = resolve(import.meta.dirname, '..')
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

function blankPdf() {
  let body = '%PDF-1.4\n'
  const entries = ['0000000000 65535 f \n']
  for (const dict of ['/Type /Catalog /Pages 2 0 R', '/Type /Pages /Count 1 /Kids [3 0 R]',
    '/Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] /Resources << >>']) {
    entries.push(String(body.length).padStart(10, '0') + ' 00000 n \n')
    body += (entries.length - 1) + ' 0 obj\n<< ' + dict + ' >>\nendobj\n'
  }
  return Buffer.from(body + 'xref\n0 4\n' + entries.join('') +
    'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + body.length + '\n%%EOF\n')
}

async function setup(t, single = false) {
  const dir = await mkdtemp(join(repo, '.test-export-'))
  const workspace = join(await realpath(dir), 'project')
  const folder = join(workspace, 'notes')
  const data = join(dir, 'data')
  const file = join(folder, '脑图.v1.MARKDOWN')
  await mkdir(folder, { recursive: true })
  await writeFile(file, '# Map')
  const mcp = client(data)
  t.after(async () => {
    mcp.close()
    assert.equal(dirname(dir), repo)
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  await mcp.initialize()
  const tab = single
    ? await mcp.call('markmap_bind', {}, { 'openai/resource': { path: file } })
    : await mcp.call('open_markmap', { workspace, file })
  const { session } = tab._meta.markmap
  const request = async (params, method = 'export') =>
    (await mcp.call('markmap_rpc', { session, method, params })).structuredContent
  return { request, data, file, folder, workspace, input: { path: file, format: 'png', data: png } }
}

test('the PDF font RPC returns only subsets of the bundled face, including for single-file sessions', async t => {
  const { request, folder, file } = await setup(t, true)
  const { ok, result } = await request({ characters: '汉字A🚀' }, 'pdfFont')
  assert.equal(ok, true)
  assert.equal(result.glyphs.length, 4)
  assert.ok(result.glyphs.every(([id, width]) => id > 0 && width > 0))
  assert.ok(result.length > 0 && result.length < 10000)
  for (const params of [{}, { characters: 'AA' }, { characters: 'A', path: file }, { characters: 3 }]) {
    assert.equal((await request(params, 'pdfFont')).error.code, 'INVALID_REQUEST')
  }
  assert.deepEqual(await readdir(folder), ['脑图.v1.MARKDOWN'])
})

test('workspace exports derive the destination, preserve existing files and number concurrent copies', async t => {
  const { request, input, folder, file } = await setup(t)
  const occupied = join(folder, '脑图.v1.png')
  await writeFile(occupied, 'keep')
  const copies = await Promise.all([request(input), request(input)])
  assert.deepEqual(copies.map(r => r.result.path).sort(), [1, 2].map(n => join(folder, '脑图.v1 (' + n + ').png')))
  for (const copy of copies) assert.equal(await readFile(copy.result.path, 'base64'), png)
  assert.equal(await readFile(occupied, 'utf8'), 'keep')
  assert.equal(await readFile(file, 'utf8'), '# Map')

  const path = join(folder, 'outline.txt')
  await writeFile(path, '# Text')
  const pdf = blankPdf()
  const result = await request({ path, format: 'pdf', data: pdf.toString('base64') })
  assert.deepEqual(result, { ok: true, result: { path: join(folder, 'outline.pdf') } })
  assert.deepEqual(await readFile(result.result.path), pdf)
})

test('a viewer can export only its own document and cannot create a sibling', async t => {
  const { request, input, data, folder } = await setup(t, true)
  const neighbor = join(folder, 'other.md')
  await writeFile(neighbor, '# Other')
  assert.equal((await request({ ...input, path: neighbor })).error.code, 'FORBIDDEN')
  const result = await request(input)
  assert.deepEqual(result, { ok: true, result: { path: join(data, 'exports', '脑图.v1.png') } })
  assert.equal(await readFile(result.result.path, 'base64'), png)
  assert.deepEqual(await readdir(folder), ['other.md', '脑图.v1.MARKDOWN'])
})

test('noncanonical base64, damaged files, mismatched formats and extra arguments fail without writing', async t => {
  const { request, input, folder } = await setup(t)
  const corrupt = Buffer.from(png, 'base64')
  corrupt[44] ^= 1
  for (const extra of [
    { destination: 'other.png' }, { format: '../png' }, { format: 'pdf' }, { data: null },
    { data: png.slice(0, -1) }, { data: png + '\n' }, { data: 'data:image/png;base64,' + png },
    { data: corrupt.toString('base64') }, { data: corrupt.subarray(0, 16).toString('base64') },
    { format: 'pdf', data: Buffer.from('%PDF-1.4\nstartxref\n20\n%%EOF\n').toString('base64') },
  ]) assert.equal((await request({ ...input, ...extra })).error.code, 'INVALID_REQUEST')
  assert.deepEqual(await readdir(folder), ['脑图.v1.MARKDOWN'])
})

test('export requires a real supported document inside an authorized root', async t => {
  const { request, input, folder, workspace, data } = await setup(t)
  const outside = join(data, 'other.md')
  const unsupported = join(folder, 'source.js')
  await writeFile(outside, '# Outside')
  await writeFile(unsupported, '# Script')
  for (const [path, code] of [
    [outside, 'FORBIDDEN'], [workspace + '/notes/../other.md', 'FORBIDDEN'],
    ['relative.md', 'INVALID_REQUEST'], [join(folder, 'missing.md'), 'NOT_FOUND'],
    [unsupported, 'UNSUPPORTED_TYPE'],
  ]) assert.equal((await request({ ...input, path })).error.code, code)
  assert.deepEqual(await readdir(folder), ['source.js', '脑图.v1.MARKDOWN'])
})

test('neither source directories nor private export directories may be redirected', async t => {
  const type = process.platform === 'win32' ? 'junction' : 'dir'
  for (const single of [false, true]) {
    const { request, input, data, workspace } = await setup(t, single)
    const outside = join(data, 'outside')
    await mkdir(outside)
    await writeFile(join(outside, 'other.md'), '# Outside')
    const alias = single ? join(data, 'exports') : join(workspace, 'alias')
    await symlink(outside, alias, type)
    if (!single) input.path = join(alias, 'other.md')
    assert.equal((await request(input)).error.code, 'FORBIDDEN')
    assert.deepEqual(await readdir(outside), ['other.md'])
  }
})

test('16 MiB is inclusive for decoded exports only, ordinary requests stay under 2 MB', async t => {
  const { request, input } = await setup(t)
  const limit = 16 * 1024 * 1024
  // Extend a valid 1px PNG with an ancillary comment chunk just before IEND.
  const pixel = Buffer.from(png, 'base64')
  const chunk = Buffer.alloc(limit - pixel.length, 32)
  chunk.writeUInt32BE(chunk.length - 12)
  chunk.write('tEXtComment\0', 4)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  const bytes = Buffer.concat([pixel.subarray(0, -12), chunk, pixel.subarray(-12)])
  const copy = await request({ ...input, data: bytes.toString('base64') })
  assert.equal((await stat(copy.result.path)).size, limit)
  const tooLarge = Buffer.alloc(limit + 1).toString('base64')
  assert.equal((await request({ ...input, data: tooLarge })).error.code, 'TOO_LARGE')
  for (const method of ['save', 'image']) {
    assert.equal((await request({ path: input.path, text: 'a'.repeat(2_000_000) }, method)).error.code, 'TOO_LARGE')
  }
})
