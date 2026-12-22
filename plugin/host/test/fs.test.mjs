import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { basename, dirname, join, normalize } from 'node:path'
import test from 'node:test'
import { dispatch } from '../server.js'

async function fixture(t) {
  const dir = await fs.mkdtemp(join(import.meta.dirname, '.fs-'))
  t.after(async () => {
    assert.equal(dirname(dir), import.meta.dirname)
    await fs.rm(dir, { recursive: true, maxRetries: 3 })
  })
  const root = await fs.realpath(dir)
  const roots = [{ id: 'workspace:1', path: root, title: 'Test', kind: 'workspace' }]
  return { root, call: (method, params) => dispatch({ method, params }, roots) }
}

async function snapshot(path) {
  const bytes = await fs.readFile(path)
  const { size, mtimeMs } = await fs.stat(path)
  const revision = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  return { path, name: basename(path), text: bytes.toString('utf8'), revision, size, mtimeMs }
}

test('missing files stay absent on stat/open and create makes nested directories once', async t => {
  const { root, call } = await fixture(t)
  const relativePath = '笔记/章节/草图.MARKDOWN'
  const path = join(root, relativePath)
  assert.deepEqual(await call('stat', { path }), {
    path, exists: false, revision: null, size: null, mtimeMs: null,
  })
  await assert.rejects(call('open', { path }), { code: 'NOT_FOUND' })
  assert.deepEqual(await fs.readdir(root), [])

  const text = '\uFEFF# 地图🗺️\r\n\r\n- e\u0301\n- 尾行  '
  const created = await call('create', { root, relativePath, text })
  assert.deepEqual(created, await snapshot(path))
  assert.equal(created.text, text)
  assert.deepEqual(await call('open', { path }), created)
  const { revision, size, mtimeMs } = created
  assert.deepEqual(await call('stat', { path }), { path, exists: true, revision, size, mtimeMs })
  await assert.rejects(call('create', { root, relativePath, text: '' }), { code: 'ALREADY_EXISTS' })
  assert.deepEqual(await snapshot(path), created)
})

test('save publishes a new file atomically and preserves exact UTF-8 bytes', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'note.md')
  const first = await call('save', { path, text: '', expectedRevision: null })
  assert.deepEqual(first, await snapshot(path))
  const before = await fs.stat(path, { bigint: true })
  const text = '\uFEFF# 🗺\r\n\t- 一\n\r\n'
  const saved = await call('save', { path, text, expectedRevision: first.revision })
  assert.deepEqual(saved, await snapshot(path))
  assert.deepEqual(await fs.readFile(path), Buffer.from(text))
  // A truncate-in-place write leaves the original file ID unchanged.
  const after = await fs.stat(path, { bigint: true })
  if (before.ino !== 0n) assert.notEqual(after.ino, before.ino)
  assert.deepEqual(await fs.readdir(root), ['note.md'])
})

test('a failed capture releases the reserved backup name and leaves the original intact', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'note.md')
  await fs.writeFile(path, 'original')
  const original = await snapshot(path)
  const rename = t.mock.method(fs, 'rename', async () => {
    throw Object.assign(new Error('disk failure'), { code: 'EIO' })
  })
  await assert.rejects(call('save', {
    path, text: 'replacement', expectedRevision: original.revision,
  }), { code: 'IO_ERROR' })
  const [source, backup] = rename.mock.calls[0].arguments
  assert.equal(source, path)
  assert.equal(dirname(backup), root)
  assert.match(backup, /\.bak$/)
  assert.deepEqual(await snapshot(path), original)
  assert.deepEqual(await fs.readdir(root), ['note.md'])
})

test('a failed publication link restores the exact original after capture', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'note.md')
  await fs.writeFile(path, 'original')
  const original = await snapshot(path)
  const inode = (await fs.stat(path, { bigint: true })).ino
  const link = fs.link
  let staged
  t.mock.method(fs, 'link', async (source, destination) => {
    if (destination === path && source.endsWith('.tmp')) {
      staged = [dirname(source), await fs.readFile(source, 'utf8')]
      throw Object.assign(new Error('disk failure'), { code: 'EIO' })
    }
    return link(source, destination)
  })
  await assert.rejects(call('save', {
    path, text: 'replacement', expectedRevision: original.revision,
  }), { code: 'IO_ERROR' })
  assert.deepEqual(staged, [root, 'replacement'])
  assert.equal((await fs.stat(path, { bigint: true })).ino, inode)
  assert.deepEqual(await snapshot(path), original)
  assert.deepEqual(await fs.readdir(root), ['note.md'])
})

test('create cannot clobber a file that appears while the new content is staged', async t => {
  const { root, call } = await fixture(t)
  const relativePath = 'late.md'
  const path = join(root, relativePath)
  const link = fs.link
  t.mock.method(fs, 'link', async (source, destination) => {
    await fs.writeFile(path, 'external', { flag: 'wx' })
    return link(source, destination)
  })
  await assert.rejects(call('create', { root, relativePath, text: 'mine' }), { code: 'ALREADY_EXISTS' })
  assert.equal(await fs.readFile(path, 'utf8'), 'external')
  assert.deepEqual(await fs.readdir(root), [relativePath])
})

test('a write by another editor immediately after publication does not become our saved revision', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'post-save.md')
  await fs.writeFile(path, 'original')
  const { revision } = await snapshot(path)
  const link = fs.link
  t.mock.method(fs, 'link', async (source, destination) => {
    await link(source, destination)
    if (destination === path) await fs.writeFile(path, 'external')
  })
  const error = await call('save', { path, text: 'mine', expectedRevision: revision }).catch(e => e)
  assert.equal(error.code, 'CONFLICT')
  assert.deepEqual(error.details.current, await snapshot(path))
  assert.equal(error.details.current.text, 'external')
  assert.deepEqual(await fs.readdir(root), ['post-save.md'])
})

test('stat reports a missing file if it is deleted during the read', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'gone.md')
  await fs.writeFile(path, 'original')
  const open = fs.open
  t.mock.method(fs, 'open', async (...args) => {
    const handle = await open(...args)
    try {
      await fs.unlink(path)
    } catch (error) {
      await handle.close()
      throw error
    }
    return handle
  }, { times: 1 })
  assert.deepEqual(await call('stat', { path }), {
    path, exists: false, revision: null, size: null, mtimeMs: null,
  })
})

test('an atomic replacement during the revision check produces a fresh conflict', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'note.md')
  const staged = join(root, '.external')
  await fs.writeFile(path, 'original')
  await fs.writeFile(staged, 'external')
  const { revision } = await snapshot(path)
  const open = fs.open
  t.mock.method(fs, 'open', async (...args) => {
    // Replace between the service's lstat and open. Windows may refuse to
    // replace an existing destination while the old handle is open.
    await fs.rename(staged, path)
    return open(...args)
  }, { times: 1 })
  const error = await call('save', { path, text: 'mine', expectedRevision: revision }).catch(e => e)
  assert.equal(error.code, 'CONFLICT')
  assert.deepEqual(error.details.current, await snapshot(path))
  assert.equal(error.details.current.text, 'external')
  assert.deepEqual(await fs.readdir(root), ['note.md'])
})

test('save detects external edits and deletions, reports current contents and honors force', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'note.txt')
  await fs.writeFile(path, 'old')
  const { revision } = await call('open', { path })
  await fs.writeFile(path, 'new')
  const current = await snapshot(path)
  assert.equal((await call('stat', { path })).revision, current.revision)
  for (const expectedRevision of [revision, null]) {
    await assert.rejects(call('save', { path, text: 'mine', expectedRevision }), {
      code: 'CONFLICT', details: { current },
    })
    assert.deepEqual(await snapshot(path), current)
  }
  const forced = await call('save', { path, text: 'mine', expectedRevision: revision, force: true })
  assert.equal(forced.text, 'mine')
  assert.deepEqual(forced, await snapshot(path))
  await fs.unlink(path)
  await assert.rejects(call('save', { path, text: 'lost', expectedRevision: forced.revision }), {
    code: 'CONFLICT', details: { current: null },
  })
  assert.deepEqual(await fs.readdir(root), [])
})

test('competing creates and saves from the same revision each have one winner', async t => {
  const { root, call } = await fixture(t)
  const relativePath = 'race.md'
  const path = join(root, relativePath)
  async function race(method, params, code) {
    const results = await Promise.allSettled(['a', 'b', 'c'].map(text =>
      call(method, { ...params, text: method + text }),
    ))
    const winners = results.filter(r => r.status === 'fulfilled')
    assert.equal(winners.length, 1)
    const winner = winners[0].value
    assert.deepEqual(winner, await snapshot(path))
    for (const result of results.filter(r => r.status === 'rejected')) {
      assert.equal(result.reason.code, code)
      if (code === 'CONFLICT') assert.deepEqual(result.reason.details.current, winner)
    }
    assert.deepEqual(await fs.readdir(root), [relativePath])
    return winner.revision
  }
  const expectedRevision = await race('create', { root, relativePath }, 'ALREADY_EXISTS')
  await race('save', { path, expectedRevision }, 'CONFLICT')
})

test('concurrent polling and opening see the committed save across the capture and publication', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'poll.md')
  await fs.writeFile(path, 'original')
  const { revision } = await snapshot(path)
  const [saved, stat, opened] = await Promise.all([
    call('save', { path, text: 'updated', expectedRevision: revision }),
    call('stat', { path }),
    call('open', { path }),
  ])
  assert.equal(stat.revision, saved.revision)
  assert.deepEqual(opened, saved)
  assert.equal(opened.text, 'updated')
})

test('the inclusive 1,500,000-byte limit applies to UTF-8 on disk and on writes', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'large.mkd')
  const text = '图'.repeat(500_000)
  const created = await call('create', { root, relativePath: 'large.mkd', text })
  assert.equal(created.size, 1_500_000)
  assert.equal((await call('open', { path })).text, text)
  await assert.rejects(call('create', { root, relativePath: 'other.txt', text: text + 'x' }), {
    code: 'TOO_LARGE',
  })
  await assert.rejects(call('save', {
    path, text: text + 'x', expectedRevision: created.revision, force: true,
  }), { code: 'TOO_LARGE' })
  assert.deepEqual(await fs.readdir(root), ['large.mkd'])
  assert.equal(await fs.readFile(path, 'utf8'), text)
  await fs.appendFile(path, 'x')
  await assert.rejects(call('open', { path }), { code: 'TOO_LARGE' })
})

test('open rejects invalid UTF-8 instead of silently substituting characters', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'invalid.md')
  await fs.writeFile(path, Buffer.from([0x23, 0x20, 0xc3, 0x28]))
  await assert.rejects(call('open', { path }), { code: 'UNSUPPORTED_TYPE' })
})

test('list filters hidden and generated content, bounds recursion and sorts newest first', async t => {
  const { root, call } = await fixture(t)
  const expected = []
  for (const [i, relativePath] of [
    'a.MD', 'b.markdown', 'notes/C.MdOwN', 'd.mkd', '1/2/3/4/5/e.Txt',
  ].entries()) {
    const path = join(root, relativePath)
    await fs.mkdir(dirname(path), { recursive: true })
    await fs.writeFile(path, '文字')
    const seconds = 1_700_000_000 + i * 10
    await fs.utimes(path, seconds, seconds)
    const { size, mtimeMs } = await fs.stat(path)
    expected.unshift({ path, name: basename(path), relativePath: normalize(relativePath), size, mtimeMs })
  }
  for (const dir of [
    '.hidden', 'node_modules', '.git', 'dist', 'build', '.dsh', '.npm-cache', 'coverage', '1/2/3/4/5/6',
  ]) {
    await fs.mkdir(join(root, dir), { recursive: true })
    await fs.writeFile(join(root, dir, 'skip.md'), '')
  }
  await fs.writeFile(join(root, '.secret.md'), '')
  await fs.writeFile(join(root, 'image.png'), '')
  const result = await call('list', { root })
  assert.equal(result.root, root)
  const files = result.files.map(file => ({ ...file, relativePath: normalize(file.relativePath) }))
  assert.deepEqual(files, expected)
})

test('list returns the newest 400 files across the whole scan and signals overflow', async t => {
  const { root, call } = await fixture(t)
  for (let i = 0; i < 400; i += 20) {
    await Promise.all(Array.from({ length: 20 }, (_, j) => fs.writeFile(join(root, (i + j) + '.md'), '')))
  }
  const full = await call('list', { root })
  assert.equal(full.truncated, false)
  assert.equal(full.files.length, 400)
  await fs.writeFile(join(root, 'extra.md'), '')
  const { files, truncated } = await call('list', { root })
  assert.equal(truncated, true)
  assert.equal(files.length, 400)
  assert.equal(new Set(files.map(file => file.path)).size, 400)
  const included = new Set(files.map(file => file.name))
  const omitted = (await fs.readdir(root)).find(name => !included.has(name))
  const future = new Date(Date.now() + 86_400_000)
  await fs.utimes(join(root, omitted), future, future)
  const latest = await call('list', { root })
  assert.equal(latest.files[0].name, omitted)
  assert.equal(latest.files.length, 400)
  assert.equal(latest.truncated, true)

  // Exceed one in-memory batch, with the next 400 entries all newer.
  const sub = join(root, 'another')
  await fs.mkdir(sub)
  for (let i = 0; i < 400; i += 20) {
    await Promise.all(Array.from({ length: 20 }, async (_, j) => {
      const file = join(sub, (i + j) + '.txt')
      await fs.writeFile(file, '')
      const seconds = Math.ceil(future.getTime() / 1000) + i + j + 1
      await fs.utimes(file, seconds, seconds)
    }))
  }
  const batch = await call('list', { root })
  assert.equal(batch.truncated, true)
  assert.deepEqual(batch.files.map(f => f.path), Array.from({ length: 400 }, (_, i) => join(sub, (399 - i) + '.txt')))
})
