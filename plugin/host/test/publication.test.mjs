import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import test from 'node:test'
import { handleRequest } from '../server.js'

async function snapshot(path) {
  const bytes = await fs.readFile(path)
  const { size, mtimeMs } = await fs.stat(path)
  const revision = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  return { path, name: basename(path), text: bytes.toString('utf8'), revision, size, mtimeMs }
}

// Pause only at the requested syscall. Both editors use the native filesystem.
function before(t, method, matches, intervene) {
  const original = fs[method]
  let reached = false
  const hook = t.mock.method(fs, method, async (source, destination) => {
    if (!reached && matches(source, destination)) {
      reached = true
      await intervene(original, source, destination)
    }
    return original(source, destination)
  })
  t.after(() => {
    hook.mock.restore()
    assert.ok(reached, 'Expected publication step was never reached: ' + method)
  })
}

async function fixture(t) {
  const dir = await fs.mkdtemp(join(import.meta.dirname, '.publication-'))
  t.after(async () => {
    assert.equal(dirname(dir), import.meta.dirname)
    await fs.rm(dir, { recursive: true, maxRetries: 3 })
  })
  const root = await fs.realpath(dir)
  const path = join(root, 'race.md')
  await fs.writeFile(path, 'base')
  const expectedRevision = (await snapshot(path)).revision
  const capture = (src, dest) => src === path && dirname(dest) === root && dest.endsWith('.bak')

  async function save() {
    const params = { path, expectedRevision, text: 'mine' }
    const response = await handleRequest(new Request('https://localhost/api/markmap/rpc', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'save', params }),
    }), () => [{ path: root }])
    assert.equal(response.status, 200)
    return response.json()
  }

  async function replaceBeforeCapture() {
    const other = join(root, 'other-editor.tmp')
    await fs.writeFile(other, 'external')
    before(t, 'rename', capture, rename => rename(other, path))
  }

  async function expectConflict(expectedText) {
    const { ok, error } = await save()
    assert.equal(ok, false)
    assert.equal(error.code, 'CONFLICT')
    const { details } = error
    if (expectedText === null) {
      assert.equal(details.current, null)
      await assert.rejects(fs.stat(path), { code: 'ENOENT' })
    } else {
      const disk = await snapshot(path)
      assert.equal(disk.text, expectedText)
      assert.deepEqual(details.current, disk)
    }
    return details
  }
  return { root, path, capture, replaceBeforeCapture, expectConflict, save }
}

test('save restores an external replacement made just before capturing the old version', async t => {
  const { root, replaceBeforeCapture, expectConflict } = await fixture(t)
  await replaceBeforeCapture()
  await expectConflict('external')
  assert.deepEqual(await fs.readdir(root), ['race.md'])
})

test('save respects deletion just before capturing the old version', async t => {
  const { root, path, capture, expectConflict } = await fixture(t)
  before(t, 'rename', capture, () => fs.unlink(path))
  await expectConflict(null)
  assert.deepEqual(await fs.readdir(root), [])
})

test('save leaves an external target created just before the publication link intact', async t => {
  const { root, path, expectConflict } = await fixture(t)
  before(t, 'link', (src, dest) => dest === path && src.endsWith('.tmp'),
    () => fs.writeFile(path, 'external', { flag: 'wx' }))
  await expectConflict('external')
  assert.deepEqual(await fs.readdir(root), ['race.md'])
})

test('Fetch reports an injected publication failure after restoring the captured version', async t => {
  const { root, path, save } = await fixture(t)
  const original = await snapshot(path)
  let staged
  before(t, 'link', (src, dest) => dest === path && src.endsWith('.tmp'), async (_, src) => {
    staged = [dirname(src), await fs.readFile(src, 'utf8')]
    throw Object.assign(new Error('QA_SECRET'), { code: 'EIO' })
  })
  const { ok, error } = await save()
  assert.deepEqual(staged, [root, 'mine'])
  assert.equal(ok, false)
  assert.equal(error.code, 'IO_ERROR')
  assert.doesNotMatch(error.message, /QA_SECRET/)
  assert.deepEqual(error.details, {})
  assert.deepEqual(await snapshot(path), original)
  assert.deepEqual(await fs.readdir(root), ['race.md'])
})

test('when another editor wins the restore race, both external versions remain recoverable', async t => {
  const { root, path, replaceBeforeCapture, expectConflict } = await fixture(t)
  await replaceBeforeCapture()
  before(t, 'link', (src, dest) => dest === path && src.endsWith('.bak'),
    () => fs.writeFile(path, 'second edit', { flag: 'wx' }))
  const { recoveryFile } = await expectConflict('second edit')
  const extra = (await fs.readdir(root)).filter(name => name !== 'race.md')
  assert.deepEqual(extra, [recoveryFile])
  assert.match(recoveryFile, /\.bak$/)
  assert.equal(await fs.readFile(join(root, recoveryFile), 'utf8'), 'external')
})

test('an edit through the original handle after backup verification remains recoverable', async t => {
  const { root, path, expectConflict } = await fixture(t)
  const handle = await fs.open(path, 'r+')
  try {
    before(t, 'link', (src, dest) => dest === path && src.endsWith('.tmp'), async () => {
      await handle.writeFile('external')
      await handle.sync()
    })
    const { recoveryFile } = await expectConflict('mine')
    assert.match(recoveryFile, /\.bak$/)
    assert.equal(await fs.readFile(join(root, recoveryFile), 'utf8'), 'external')
  } finally {
    await handle.close()
  }
})

test('concurrent writes to the old handle and new path preserve both versions, even invalid UTF-8', async t => {
  const { root, path, expectConflict } = await fixture(t)
  const bytes = Buffer.from([0xff, 0xfe, 0x12, 0x34])
  const handle = await fs.open(path, 'r+')
  try {
    const link = fs.link
    t.mock.method(fs, 'link', async (source, destination) => {
      await link(source, destination)
      if (destination === path && source.endsWith('.tmp')) {
        await handle.writeFile(bytes)
        await handle.sync()
        await fs.writeFile(path, 'third')
      }
    })
    const { recoveryFile } = await expectConflict('third')
    assert.match(recoveryFile, /\.bak$/)
    assert.deepEqual(await fs.readFile(join(root, recoveryFile)), bytes)
  } finally {
    await handle.close()
  }
})

test('a volume without hard links fails before moving the original', async t => {
  const { root, path, save } = await fixture(t)
  const original = await snapshot(path)
  const rename = t.mock.method(fs, 'rename')
  t.mock.method(fs, 'link', async () => {
    throw Object.assign(new Error(), { code: 'ENOTSUP' })
  })
  const { error } = await save()
  assert.equal(error.code, 'IO_ERROR')
  assert.equal(rename.mock.callCount(), 0)
  assert.deepEqual(await snapshot(path), original)
  assert.deepEqual(await fs.readdir(root), ['race.md'])
})

test('a failed read of the captured version restores its original bytes and identity', async t => {
  const { root, path, save } = await fixture(t)
  const inode = (await fs.stat(path, { bigint: true })).ino
  const original = await snapshot(path)
  const open = fs.open
  let hit = false
  t.mock.method(fs, 'open', async (file, ...options) => {
    if (file.endsWith('.bak')) {
      hit = true
      throw Object.assign(new Error(), { code: 'EIO' })
    }
    return open(file, ...options)
  })
  const { error } = await save()
  assert.equal(hit, true)
  assert.equal(error.code, 'IO_ERROR')
  assert.deepEqual(await snapshot(path), original)
  assert.equal((await fs.stat(path, { bigint: true })).ino, inode)
  assert.deepEqual(await fs.readdir(root), ['race.md'])
})

function failLinksTo(t, path) {
  const link = fs.link
  t.mock.method(fs, 'link', async (source, destination) => {
    if (destination === path) throw Object.assign(new Error(), { code: 'EIO' })
    return link(source, destination)
  })
}

test('if publication and restoration links fail, an exclusive copy recovers the original', async t => {
  const { root, path, save } = await fixture(t)
  failLinksTo(t, path)
  const copy = t.mock.method(fs, 'copyFile')
  const { error } = await save()
  assert.equal(error.code, 'IO_ERROR')
  assert.equal(copy.mock.callCount(), 1)
  assert.equal(await fs.readFile(path, 'utf8'), 'base')
  assert.deepEqual(await fs.readdir(root), ['race.md'])
})

test('the exclusive recovery copy respects another editor winning the race', async t => {
  const { root, path, expectConflict } = await fixture(t)
  failLinksTo(t, path)
  const copy = fs.copyFile
  let attempted = false
  t.mock.method(fs, 'copyFile', async (...args) => {
    attempted = true
    await fs.writeFile(path, 'external', { flag: 'wx' })
    return copy(...args)
  })
  await expectConflict('external')
  assert.ok(attempted)
  assert.deepEqual(await fs.readdir(root), ['race.md'])
})

test('unrecoverable filesystem errors preserve the only copy and report its sibling name', async t => {
  const { root, path, save, replaceBeforeCapture } = await fixture(t)
  await replaceBeforeCapture()
  failLinksTo(t, path)
  t.mock.method(fs, 'copyFile', async () => {
    throw Object.assign(new Error(), { code: 'ENOSPC' })
  })
  const { error } = await save()
  assert.equal(error.code, 'IO_ERROR')
  const { recoveryFile } = error.details
  assert.match(recoveryFile, /^\.markmap-[\da-f-]+\.bak$/)
  assert.deepEqual(await fs.readdir(root), [recoveryFile])
  assert.equal(await fs.readFile(join(root, recoveryFile), 'utf8'), 'external')
})
