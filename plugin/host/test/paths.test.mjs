import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, rmdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative, toNamespacedPath } from 'node:path'
import test from 'node:test'
import { dispatch } from '../server.js'

const windows = process.platform === 'win32'
const invalidPath = error => ['FORBIDDEN', 'INVALID_REQUEST'].includes(error.code)
const overwrite = path => ({ path, text: 'changed', expectedRevision: null, force: true })

async function fixture(t) {
  const base = await mkdtemp(join(import.meta.dirname, '.paths-'))
  t.after(async () => {
    assert.equal(dirname(base), import.meta.dirname)
    await rm(base, { recursive: true, maxRetries: 3 })
  })
  const root = join(base, 'docs')
  const outside = join(base, 'docs-backup')
  await mkdir(root)
  await mkdir(outside)
  await writeFile(join(outside, 'private.md'), 'private')
  const roots = [{ id: 'workspace:one', path: root, title: 'Docs', kind: 'workspace' }]
  const call = (method, params) => dispatch({ method, params }, roots)
  return { root, outside, call }
}

test('only registered roots can be used for list and create', async t => {
  const { root, outside, call } = await fixture(t)
  const child = join(root, 'child')
  await mkdir(child)
  for (const path of [child, outside, dirname(root)]) {
    await assert.rejects(call('list', { root: path }), { code: 'FORBIDDEN' })
    await assert.rejects(call('create', { root: path, relativePath: 'x.md', text: '' }), { code: 'FORBIDDEN' })
  }
  if (windows) assert.deepEqual((await call('list', { root: root.toUpperCase() })).files, [])
})

test('open, stat and force save reject sibling paths sharing the root prefix', async t => {
  const { outside, call } = await fixture(t)
  for (const path of [join(outside, 'private.md'), join(outside, 'missing.md')]) {
    await assert.rejects(call('open', { path }), { code: 'FORBIDDEN' })
    await assert.rejects(call('stat', { path }), { code: 'FORBIDDEN' })
    await assert.rejects(call('save', overwrite(path)), { code: 'FORBIDDEN' })
  }
  assert.equal(await readFile(join(outside, 'private.md'), 'utf8'), 'private')
  assert.deepEqual(await readdir(outside), ['private.md'])
})

test('create rejects absolute paths, traversal and unsafe components before writing', async t => {
  const { root, outside, call } = await fixture(t)
  const inputs = [
    join(root, 'absolute.md'), '../docs-backup/new.md', 'sub/../note.md', 'bad\0name.md',
  ]
  if (windows) inputs.push('..\\docs-backup\\new.md', 'NUL.md', 'a.txt:b.md', 'dir./new.md', 'dir /new.md')
  for (const relativePath of inputs) {
    await assert.rejects(call('create', { root, relativePath, text: '' }), invalidPath, relativePath)
  }
  assert.deepEqual(await readdir(outside), ['private.md'])
  assert.deepEqual(await readdir(root), [])
})

test('file operations require an absolute path and an allowed extension', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'image.md.exe')
  const relativePath = relative(process.cwd(), join(root, 'relative.md'))
  await writeFile(path, 'original')
  for (const method of ['open', 'stat', 'save']) {
    const params = value => method === 'save' ? overwrite(value) : { path: value }
    await assert.rejects(call(method, params(relativePath)), invalidPath)
    await assert.rejects(call(method, params(path)), { code: 'UNSUPPORTED_TYPE' })
  }
  await assert.rejects(call('create', { root, relativePath: 'x.js', text: '' }), { code: 'UNSUPPORTED_TYPE' })
  assert.equal(await readFile(path, 'utf8'), 'original')
})

if (windows) {
  test('Win32 device namespace paths are rejected even for a registered directory', async t => {
    const { root, call } = await fixture(t)
    await writeFile(join(root, 'note.md'), 'original')
    const extended = toNamespacedPath(root)
    for (const base of [extended, extended.replace('?', '.')]) {
      const path = join(base, 'note.md')
      await assert.rejects(call('list', { root: base }), { code: 'FORBIDDEN' })
      await assert.rejects(call('open', { path }), { code: 'FORBIDDEN' })
      await assert.rejects(call('save', overwrite(path)), { code: 'FORBIDDEN' })
      await assert.rejects(call('create', { root, relativePath: path, text: '' }), invalidPath)
    }
    assert.equal(await readFile(join(root, 'note.md'), 'utf8'), 'original')
  })
}

test('a directory with a Markdown extension is not a document', async t => {
  const { root, call } = await fixture(t)
  const path = join(root, 'folder.md')
  await mkdir(path)
  const refused = error => ['UNSUPPORTED_TYPE', 'FORBIDDEN'].includes(error.code)
  await assert.rejects(call('open', { path }), refused)
  await assert.rejects(call('stat', { path }), refused)
  await assert.rejects(call('save', overwrite(path)), refused)
})

test('list and file operations never follow directory symlinks or Windows junctions', async t => {
  const { root, outside, call } = await fixture(t)
  const link = join(root, 'shortcut')
  await symlink(outside, link, windows ? 'junction' : 'dir')
  const path = join(link, 'private.md')
  assert.deepEqual((await call('list', { root })).files, [])
  await assert.rejects(call('open', { path }), { code: 'FORBIDDEN' })
  await assert.rejects(call('stat', { path }), { code: 'FORBIDDEN' })
  await assert.rejects(call('save', overwrite(path)), { code: 'FORBIDDEN' })
  await assert.rejects(call('create', {
    root, relativePath: 'shortcut/new/note.md', text: '',
  }), { code: 'FORBIDDEN' })
  assert.equal(await readFile(join(outside, 'private.md'), 'utf8'), 'private')
  assert.deepEqual(await readdir(outside), ['private.md'])
})

test('list skips aliases even when the link target is inside the root', async t => {
  const { root, call } = await fixture(t)
  const dir = join(root, 'source')
  await mkdir(dir)
  const path = join(dir, 'original.md')
  await writeFile(path, 'original')
  await symlink(dir, join(root, 'alias'), windows ? 'junction' : 'dir')
  assert.deepEqual((await call('list', { root })).files.map(file => file.path), [path])
})

test('a registered root replaced by a symlink or junction is no longer trusted', async t => {
  const { root, outside, call } = await fixture(t)
  await rmdir(root)
  await symlink(outside, root, windows ? 'junction' : 'dir')
  const path = join(root, 'private.md')
  await assert.rejects(call('list', { root }), { code: 'FORBIDDEN' })
  await assert.rejects(call('open', { path }), { code: 'FORBIDDEN' })
  await assert.rejects(call('save', overwrite(path)), { code: 'FORBIDDEN' })
  await assert.rejects(call('create', { root, relativePath: 'new.md', text: '' }), { code: 'FORBIDDEN' })
  assert.deepEqual(await readdir(outside), ['private.md'])
  assert.equal(await readFile(join(outside, 'private.md'), 'utf8'), 'private')
})

test('a symbolic link at the final path component is refused', async t => {
  const { root, outside, call } = await fixture(t)
  const path = join(root, 'shortcut.md')
  try {
    await symlink(join(outside, 'private.md'), path, 'file')
  } catch (error) {
    if (!windows || error.code !== 'EPERM') throw error
    t.diagnostic('File symlinks require Windows privileges. Exercising a leaf junction instead.')
    await symlink(outside, path, 'junction')
  }
  assert.deepEqual((await call('list', { root })).files, [])
  await assert.rejects(call('open', { path }), { code: 'FORBIDDEN' })
  await assert.rejects(call('save', overwrite(path)), { code: 'FORBIDDEN' })
  assert.equal(await readFile(join(outside, 'private.md'), 'utf8'), 'private')
})
