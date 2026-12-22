import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import test from 'node:test'
import { dispatch } from '../server.js'

const revision = text => 'sha256:' + createHash('sha256').update(text).digest('hex')
const failure = code => Object.assign(new Error('injected ' + code), { code })

async function fixture(t, operation) {
  const dir = await fs.mkdtemp(join(import.meta.dirname, '.cleanup-'))
  t.after(async () => {
    assert.equal(dirname(dir), import.meta.dirname)
    await fs.rm(dir, { recursive: true, maxRetries: 3 })
  })
  const root = await fs.realpath(dir)
  const roots = [{ path: root, title: 'Notes', kind: 'workspace', id: 'workspace:1' }]
  const relativePath = 'note.md'
  const path = join(root, relativePath)
  const text = '# committed\r\n清理'
  const replacing = operation === 'save(revision)'
  if (replacing) await fs.writeFile(path, 'original')
  const request = operation === 'create'
    ? { method: 'create', params: { root, relativePath, text } }
    : { method: 'save', params: { path, expectedRevision: replacing ? revision('original') : null, text } }
  const run = () => dispatch(request, roots)
  async function checkCommit(result) {
    assert.equal(await fs.readFile(path, 'utf8'), text)
    const { size, mtimeMs } = await fs.stat(path)
    assert.deepEqual(result, { path, name: relativePath, text, revision: revision(text), size, mtimeMs })
  }
  return { root, path, run, checkCommit }
}

// Scope the fault to files owned by the test. Restore fs before fixture removal,
// even when the injected failure escapes the service.
async function interruptCleanup(t, root, run, fault) {
  const unlink = fs.unlink
  const hook = t.mock.method(fs, 'unlink', async file => {
    if (dirname(file) === root && ['.tmp', '.bak'].includes(extname(file))) await fault(file)
    return unlink(file)
  })
  try {
    return await run()
  } finally {
    hook.mock.restore()
  }
}

function cleanupWarnings(t) {
  const warnings = []
  const emit = process.emitWarning.bind(process)
  t.mock.method(process, 'emitWarning', (message, options, ...args) => {
    if (options?.code !== 'MARKMAP_CLEANUP') return emit(message, options, ...args)
    warnings.push(message)
  })
  return warnings
}

for (const operation of ['create', 'save(null)', 'save(revision)']) {
  test(operation + ' retries transient cleanup failures after commit', async t => {
    const { root, run, checkCommit } = await fixture(t, operation)
    const attempts = new Map()
    const result = await interruptCleanup(t, root, run, file => {
      const count = (attempts.get(file) ?? 0) + 1
      attempts.set(file, count)
      if (count === 1) throw failure('EBUSY')
    })
    await checkCommit(result)
    const extensions = operation === 'save(revision)' ? ['.bak', '.tmp'] : ['.tmp']
    assert.deepEqual([...attempts.keys()].map(extname).sort(), extensions)
    for (const count of attempts.values()) assert.equal(count, 2)
    assert.deepEqual(await fs.readdir(root), ['note.md'])
  })
}

test('persistent cleanup failures leave the committed result intact', async t => {
  const { root, run, checkCommit } = await fixture(t, 'save(revision)')
  const warnings = cleanupWarnings(t)
  const attempts = new Map()
  const result = await interruptCleanup(t, root, run, file => {
    const count = (attempts.get(file) ?? 0) + 1
    attempts.set(file, count)
    // Let a runaway retry loop exit so the test can report a failure.
    if (count <= 10) throw failure('EBUSY')
  })
  await checkCommit(result)
  assert.deepEqual([...attempts.keys()].map(extname).sort(), ['.bak', '.tmp'])
  assert.equal(warnings.length, attempts.size)
  for (const [file, count] of attempts) {
    assert.ok(count > 1 && count <= 10)
    assert.ok(warnings.some(message => message.includes(basename(file))))
  }
})

test('a cleanup retry preserves a different file that took the temporary name', async t => {
  const { root, run, checkCommit } = await fixture(t, 'create')
  let swapped
  const result = await interruptCleanup(t, root, run, async file => {
    if (swapped) return
    await fs.rename(file, join(root, 'moved'))
    await fs.writeFile(file, 'other editor', { flag: 'wx' })
    swapped = file
    throw failure('EBUSY')
  })
  await checkCommit(result)
  assert.ok(swapped)
  assert.equal(await fs.readFile(swapped, 'utf8'), 'other editor')
})

test('a cleanup failure preserves the publication error and the original file', async t => {
  const { root, path, run } = await fixture(t, 'save(revision)')
  const warnings = cleanupWarnings(t)
  const link = fs.link
  let refused = false
  let cleanupFailed = false
  const hook = t.mock.method(fs, 'link', async (source, destination) => {
    if (destination === path && extname(source) === '.tmp') {
      refused = true
      throw failure('EACCES')
    }
    return link(source, destination)
  })
  try {
    await assert.rejects(interruptCleanup(t, root, run, file => {
      if (extname(file) === '.tmp') {
        cleanupFailed = true
        throw failure('EIO')
      }
    }), { code: 'FORBIDDEN' })
  } finally {
    hook.mock.restore()
  }
  assert.ok(refused && cleanupFailed)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /\.tmp/)
  assert.equal(await fs.readFile(path, 'utf8'), 'original')
  assert.deepEqual((await fs.readdir(root)).filter(name => !name.endsWith('.tmp')), [basename(path)])
})
