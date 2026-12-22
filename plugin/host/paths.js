import { createHash } from 'node:crypto'
import { lstat, mkdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import { HostError } from './errors.js'

const windows = process.platform === 'win32'
const extensions = new Set(['.md', '.markdown', '.mdown', '.mkd', '.txt'])
const imageTypes = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'], ['.webp', 'image/webp'], ['.avif', 'image/avif'],
  ['.bmp', 'image/bmp'], ['.ico', 'image/x-icon'], ['.svg', 'image/svg+xml'],
])
const device = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)/i

export const pathKey = value => windows ? value.toLowerCase() : value
export const supported = value => extensions.has(path.extname(value).toLowerCase())

function validateParts(parts) {
  for (const part of parts) {
    if (part === '..') throw new HostError('FORBIDDEN')
    if (windows && (/[<>:"|?*\x00-\x1f]|[. ]$/.test(part) || device.test(part))) {
      throw new HostError('FORBIDDEN')
    }
  }
}

function validateString(value) {
  if (typeof value !== 'string' || !value || value.includes('\0') || !value.isWellFormed() ||
      (windows && value.length > 32767)) {
    throw new HostError('INVALID_REQUEST')
  }
}

function absolute(value) {
  validateString(value)
  if (!path.isAbsolute(value)) throw new HostError('INVALID_REQUEST')
  if (windows) {
    // Require a drive or UNC share. Never accept a current-drive or device path.
    if (!/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/.?][^\\/]*[\\/][^\\/]+)/i.test(value)) {
      throw new HostError('FORBIDDEN')
    }
    value = value.replaceAll('/', '\\')
  }
  validateParts(value.slice(path.parse(value).root.length).split(path.sep))
  return path.resolve(value)
}

// Only the Host supplies candidates. A caller cannot expand this list via RPC.
export async function collectRoots(candidates) {
  const roots = new Map()
  for (const candidate of candidates) {
    let directory
    try {
      const location = absolute(candidate.path)
      if (!(await lstat(location)).isDirectory()) continue
      directory = await realpath(location)
      if (pathKey(directory) !== pathKey(location)) continue
    } catch {
      // An unavailable workspace should not hide the remaining roots.
      continue
    }
    const key = pathKey(directory)
    if (roots.has(key)) continue
    const { kind, title } = candidate
    const id = kind === 'workspace'
      ? 'workspace:' + createHash('sha256').update(key).digest('hex').slice(0, 20)
      : kind
    roots.set(key, { id, title: title || path.basename(directory) || directory, path: directory, kind })
  }
  return [...roots.values()]
}

export function exactRoot(roots, value) {
  const key = pathKey(absolute(value))
  const root = roots.find(item => pathKey(item.path) === key)
  if (!root) throw new HostError('FORBIDDEN')
  return root.path
}

function documentTarget({ root, file }) {
  if (!supported(file)) throw new HostError('UNSUPPORTED_TYPE')
  return { root, file }
}

export function createTarget(roots, root, relativePath) {
  const base = exactRoot(roots, root)
  validateString(relativePath)
  if (path.win32.parse(relativePath).root || /[\\/]$/.test(relativePath)) {
    throw new HostError('FORBIDDEN')
  }
  const parts = relativePath.split(/[\\/]/)
  validateParts(parts)
  return documentTarget({ root: base, file: path.join(base, parts.join(path.sep)) })
}

function resourceTarget(roots, value) {
  const file = absolute(value)
  if (value.endsWith(path.sep) || value.endsWith('/')) throw new HostError('INVALID_REQUEST')
  for (const { path: root } of roots) {
    const relative = path.relative(root, file)
    if (relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
      return { root, file: path.join(root, relative) }
    }
  }
  throw new HostError('FORBIDDEN')
}

export function fileTarget(roots, value) {
  return documentTarget(resourceTarget(roots, value))
}

// A Markdown image may refer to ../assets. Collapse those segments lexically,
// then apply the same root and filesystem checks as for documents. Never allow
// an image extension on a write route or open a network share from an image.
export function imageTarget(roots, value) {
  validateString(value)
  if (/^[/\\]{2}/.test(value)) throw new HostError('FORBIDDEN')
  const target = resourceTarget(roots, path.normalize(value))
  const type = imageTypes.get(path.extname(target.file).toLowerCase())
  if (!type) throw new HostError('UNSUPPORTED_TYPE')
  return { ...target, type }
}

// lstat detects symlinks and Windows junctions. Also reject redirected real
// paths, including a changed ancestor, before descending or using the entry.
export async function inspect(location) {
  try {
    const info = await lstat(location)
    if (info.isSymbolicLink() || pathKey(await realpath(location)) !== pathKey(location)) {
      throw new HostError('FORBIDDEN')
    }
    return info
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

// Never use recursive mkdir: every newly encountered component needs checking.
export async function checkParents({ root, file }, create = false) {
  let directory = root
  if (!(await inspect(root))?.isDirectory()) throw new HostError('NOT_FOUND')
  for (const name of path.relative(root, file).split(path.sep).slice(0, -1)) {
    directory = path.join(directory, name)
    let entry = await inspect(directory)
    if (!entry && create) {
      try {
        await mkdir(directory)
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
      entry = await inspect(directory)
    }
    if (!entry) return false
    if (!entry.isDirectory()) throw new HostError('UNSUPPORTED_TYPE')
  }
  return true
}
