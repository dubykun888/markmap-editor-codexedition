import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { HostError, asHostError } from './errors.js'
import { checkParents, imageTarget, inspect, pathKey, supported } from './paths.js'

export const maxFileBytes = 1_500_000
export const maxImageBytes = 16 * 1024 * 1024
const maxFiles = 400
const maxDepth = 5
const excluded = new Set(['node_modules', 'dist', 'build', 'coverage', 'htmlcov', 'lcov-report'])

export async function listFiles(root) {
  const files = []
  let truncated = false

  function keepNewest() {
    files.sort((a, b) => b.mtimeMs - a.mtimeMs || a.relativePath.localeCompare(b.relativePath))
    if (files.length > maxFiles) {
      truncated = true
      files.length = maxFiles
    }
  }

  async function scan(directory, depth) {
    const entries = await fs.opendir(directory)
    for await (const entry of entries) {
      const { name } = entry
      if (name.startsWith('.') || entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        if (excluded.has(name.toLowerCase())) continue
        if (depth === maxDepth) {
          truncated = true
          continue
        }
      } else if (!entry.isFile() || !supported(name)) continue

      const file = path.join(directory, name)
      try {
        const info = await inspect(file)
        if (!info) continue
        if (entry.isDirectory() && info.isDirectory()) {
          await scan(file, depth + 1)
        } else if (entry.isFile() && info.isFile()) {
          const { size, mtimeMs } = info
          files.push({ path: file, name, relativePath: path.relative(root, file), size, mtimeMs })
          // Bound memory while examining the full tree for newer entries.
          if (files.length === 2 * maxFiles) keepNewest()
        }
      } catch (error) {
        // A vanished or inaccessible subtree does not invalidate its siblings.
        const { code } = asHostError(error)
        if (code !== 'NOT_FOUND' && code !== 'FORBIDDEN') throw error
      }
    }
  }

  if (!(await inspect(root))?.isDirectory()) throw new HostError('NOT_FOUND')
  await scan(root, 0)
  keepNewest()
  return { root, files, truncated }
}

function checkFile(info, limit = maxFileBytes) {
  if (!info.isFile()) throw new HostError('UNSUPPORTED_TYPE')
  if (info.size > limit) throw new HostError('TOO_LARGE')
}

function sameFile(a, b) {
  return b != null && a.dev === b.dev && a.ino === b.ino
}

// An editor can replace the directory entry while the old handle remains
// readable. Return undefined to retry an unstable snapshot with a new handle.
async function readBytes(file, entry, limit) {
  checkFile(entry, limit)
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  const handle = await fs.open(file, flags)
  try {
    const info = await handle.stat()
    checkFile(info, limit)
    if (!sameFile(info, entry)) return undefined
    // Bound allocation even when a concurrent writer grows the file.
    const { size, mtimeMs } = info
    const bytes = Buffer.allocUnsafe(size)
    let offset = 0
    while (offset < size) {
      const { bytesRead } = await handle.read(bytes, offset, size - offset)
      if (!bytesRead) return undefined
      offset += bytesRead
    }
    const after = await inspect(file)
    if (!sameFile(info, after) || after.size !== size || after.mtimeMs !== mtimeMs) return undefined
    return { bytes, size, mtimeMs }
  } finally {
    await handle.close()
  }
}

export async function readImage(roots, file) {
  try {
    const target = imageTarget(roots, file)
    if (!await checkParents(target)) throw new HostError('NOT_FOUND')
    const info = await inspect(target.file)
    if (!info) throw new HostError('NOT_FOUND')
    const snapshot = await readBytes(target.file, info, maxImageBytes)
    if (!snapshot) throw new HostError('IO_ERROR')
    return { mimeType: target.type, bytes: snapshot.bytes }
  } catch (error) {
    throw asHostError(error)
  }
}

async function readSnapshot(file, entry) {
  const snapshot = await readBytes(file, entry, maxFileBytes)
  if (!snapshot) return undefined
  const { bytes, size, mtimeMs } = snapshot
  let text
  try {
    // ignoreBOM keeps a leading U+FEFF as part of the editable text.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new HostError('UNSUPPORTED_TYPE')
  }
  const revision = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  return { path: file, name: path.basename(file), text, revision, size, mtimeMs }
}

async function current(target) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!await checkParents(target)) return null
    const info = await inspect(target.file)
    if (!info) return null
    try {
      const result = await readSnapshot(target.file, info)
      if (result) return result
    } catch (error) {
      if (error.code === 'ENOENT') return null
      throw error
    }
  }
  throw new HostError('IO_ERROR')
}

export async function openFile(target) {
  const result = await inSequence(target, () => current(target))
  if (!result) throw new HostError('NOT_FOUND')
  return result
}

export async function statFile(target) {
  const result = await inSequence(target, () => current(target))
  const { revision = null, size = null, mtimeMs = null } = result ?? {}
  return { path: target.file, exists: !!result, revision, size, mtimeMs }
}

// Serialize the revision check and publication for competing RPCs on one file.
// Include reads, since an open Windows file handle can block replacement.
const operations = new Map()

async function inSequence(target, operation) {
  const key = pathKey(target.file)
  const previous = operations.get(key) ?? Promise.resolve()
  const pending = previous.then(operation, operation)
  operations.set(key, pending)
  try {
    return await pending
  } finally {
    if (operations.get(key) === pending) operations.delete(key)
  }
}

export async function writeFile(target, params, create) {
  const { text } = params
  if (typeof text !== 'string' || !text.isWellFormed()) throw new HostError('INVALID_REQUEST')
  if (Buffer.byteLength(text) > maxFileBytes) throw new HostError('TOO_LARGE')
  return inSequence(target, () => publish(target, params, create))
}

async function verifyRevision(target, { expectedRevision, force }) {
  const snapshot = await current(target)
  if (!force && (snapshot?.revision ?? null) !== expectedRevision) {
    throw new HostError('CONFLICT', { current: snapshot })
  }
}

async function conflict(target, recoveryFile) {
  const details = { current: await current(target) }
  if (recoveryFile) details.recoveryFile = path.basename(recoveryFile)
  return new HostError('CONFLICT', details)
}

// Once the new file is visible, a failed read or cleanup cannot roll it back.
// If an older handle changed the backup, report it even if the live file also
// changed before readback.
async function committed(target, params, backup, captured) {
  let saved, retained
  try {
    saved = await current(target)
  } finally {
    if (backup) retained = await retireBackup(target.file, backup, captured, params.expectedRevision)
  }
  if (retained === 'changed') throw await conflict(target, backup)
  if (saved?.text !== params.text) throw new HostError('CONFLICT', { current: saved })
  return saved
}

const retryDelays = [0, 10, 30]

// Cleanup never changes the publication result. On each retry check ownership
// again: the temporary name may now refer to somebody else's file.
async function cleanup(file, owner, canRemove) {
  if (!owner) return
  for (const wait of retryDelays) {
    if (wait) await delay(wait)
    try {
      const entry = await inspect(file)
      if (!sameFile(owner, entry)) return
      if (canRemove && !await canRemove(entry)) return 'changed'
      await fs.unlink(file)
      return
    } catch (error) {
      if (error.code === 'ENOENT') return
    }
  }
  process.emitWarning('Markmap could not remove ' + path.basename(file), { code: 'MARKMAP_CLEANUP' })
}

// A writer with an old handle can still modify the captured inode. Discard
// only the expected baseline or an extra link to the restored live file.
function retireBackup(file, backup, owner, expectedRevision) {
  return cleanup(backup, owner, async entry => {
    if (sameFile(entry, await inspect(file))) return true
    try {
      return (await readSnapshot(backup, entry))?.revision === expectedRevision
    } catch (error) {
      // A valid baseline cannot match bytes that are now oversized or invalid.
      if (error.code === 'TOO_LARGE' || error.code === 'UNSUPPORTED_TYPE') return false
      throw error
    }
  })
}

// Never rename a backup over a competing editor's newly created file.
async function restore(file, backup, owner) {
  for (const wait of retryDelays) {
    if (wait) await delay(wait)
    try {
      const entry = await inspect(backup)
      if (!entry?.isFile() || (owner && !sameFile(owner, entry))) break
      await fs.link(backup, file)
      return 'restored'
    } catch (error) {
      if (error.code === 'EEXIST') return 'occupied'
    }
  }
  // Hard links worked at reservation time but may now fail (e.g. quota).
  // Prefer an exclusive byte copy to leaving the original pathname absent.
  try {
    const entry = await inspect(backup)
    if (entry?.isFile() && entry.size <= maxFileBytes && (!owner || sameFile(owner, entry))) {
      await fs.copyFile(backup, file, constants.COPYFILE_EXCL)
      return 'restored'
    }
  } catch (error) {
    if (error.code === 'EEXIST') return 'occupied'
  }
  // The backup may be the only remaining copy. Never clean it up here.
  throw new HostError('IO_ERROR', { recoveryFile: path.basename(backup) })
}

async function replaceExisting(target, params, temp, staged) {
  const { file } = target
  const backup = path.join(path.dirname(file), '.markmap-' + randomUUID() + '.bak')
  // Reserve a unique sibling and check hard-link support before moving the
  // original. The only rename destination is our own reservation.
  await fs.link(temp, backup)
  try {
    await fs.rename(file, backup)
  } catch (error) {
    await cleanup(backup, staged)
    if (error.code === 'ENOENT') throw await conflict(target)
    throw error
  }

  // The pathname is now vacant. Hash the version we actually displaced,
  // then publish exclusively. A pre-rename revision check alone cannot do this.
  let captured
  try {
    captured = await inspect(backup)
    if (!captured || (await readSnapshot(backup, captured))?.revision !== params.expectedRevision) {
      throw new HostError('CONFLICT')
    }
    if (!sameFile(staged, await inspect(temp))) throw new HostError('FORBIDDEN')
    await fs.link(temp, file)
  } catch (error) {
    const occupied = error.code === 'EEXIST' || await restore(file, backup, captured) === 'occupied'
    const retained = await retireBackup(file, backup, captured, params.expectedRevision)
    if (occupied || error.code === 'CONFLICT') {
      throw await conflict(target, retained === 'changed' ? backup : undefined)
    }
    throw error
  }

  return committed(target, params, backup, captured)
}

async function publish(target, params, create) {
  const { file } = target
  const ready = await checkParents(target, create)
  const entry = ready ? await inspect(file) : null
  if (create && entry) throw new HostError('ALREADY_EXISTS')
  if (!create) await verifyRevision(target, params)
  if (!ready) throw new HostError('NOT_FOUND')

  const temp = path.join(path.dirname(file), '.markmap-' + randomUUID() + '.tmp')
  const handle = await fs.open(temp, 'wx', entry ? entry.mode & 0o777 : 0o600)
  let staged
  try {
    try {
      staged = await handle.stat()
      if (!sameFile(staged, await inspect(temp))) throw new HostError('FORBIDDEN')
      await handle.writeFile(params.text, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    if (!sameFile(staged, await inspect(temp))) throw new HostError('FORBIDDEN')
    if (params.force) {
      await verifyRevision(target, params)
      await fs.rename(temp, file)
    } else if (create || params.expectedRevision === null) {
      try {
        await fs.link(temp, file)
      } catch (error) {
        if (error.code === 'EEXIST' && !create) throw await conflict(target)
        throw error
      }
    } else {
      if (!await checkParents(target)) throw await conflict(target)
      const live = await inspect(file)
      if (!live) throw await conflict(target)
      checkFile(live)
      return await replaceExisting(target, params, temp, staged)
    }
    return await committed(target, params)
  } finally {
    await cleanup(temp, staged)
  }
}
