import { open, unlink } from 'node:fs/promises'
import path from 'node:path'
import { crc32 } from 'node:zlib'
import { HostError } from '../host/errors.js'
import { statFile } from '../host/files.js'
import { checkParents, fileTarget, inspect } from '../host/paths.js'
import { pluginDataDirectory } from './workspace.mjs'

const maxBytes = 16 * 1024 * 1024
const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

// Check the canvas PNG's chunk boundaries and checksums without inflating
// untrusted compressed pixels.
function isPng(bytes) {
  if (bytes.length < 45 || !bytes.subarray(0, 16).equals(pngHeader) ||
      !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20)) return false
  let hasImage = false
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(pos)
    const type = bytes.toString('latin1', pos + 4, pos + 8)
    const end = pos + 8 + size
    if (end + 4 > bytes.length || crc32(bytes.subarray(pos + 4, end)) !== bytes.readUInt32BE(end)) return false
    if (type === 'IDAT' && size) hasImage = true
    if (type === 'IEND') return hasImage && !size && end + 4 === bytes.length
    pos = end + 4
  }
  return false
}

function isPdf(bytes) {
  if (!/^%PDF-1\.[0-7][\r\n]/.test(bytes.toString('latin1', 0, 9))) return false
  const trailer = bytes.toString('latin1', Math.max(0, bytes.length - 1024))
  const match = /\bstartxref\s+(\d{1,10})\s+%%EOF\s*$/.exec(trailer)
  if (!match || !/\btrailer\s*<<[^>]*\/Root\s+\d+\s+\d+\s+R\b/.test(trailer)) return false
  const offset = Number(match[1])
  return /^xref\s+0\s+\d+\s+\d{10}\s+\d{5}\s+f\b/.test(bytes.toString('latin1', offset, offset + 64))
}

async function saveCopy(directory, stem, format, bytes) {
  for (let n = 0; ; n++) {
    const file = path.join(directory, stem + (n ? ' (' + n + ')' : '') + '.' + format)
    if (!(await inspect(directory))?.isDirectory()) throw new HostError('NOT_FOUND')
    let handle
    try {
      handle = await open(file, 'wx', 0o600)
    } catch (error) {
      if (error.code === 'EEXIST') continue
      throw error
    }
    try {
      const owner = await handle.stat()
      const stillOwned = async () => {
        const info = await inspect(file)
        return info?.dev === owner.dev && info.ino === owner.ino
      }
      if (!await stillOwned()) throw new HostError('FORBIDDEN')
      try {
        await handle.writeFile(bytes)
      } catch (error) {
        if (await stillOwned()) await unlink(file)
        throw error
      }
      if (!await stillOwned()) throw new HostError('FORBIDDEN')
      return { path: file }
    } finally {
      await handle.close()
    }
  }
}

export async function exportMap(roots, params) {
  const { path: source, format, data } = params ?? {}
  if (typeof source !== 'string' || source.length > 32767 || !['png', 'pdf'].includes(format) ||
      typeof data !== 'string' || Object.keys(params).length !== 3) throw new HostError('INVALID_REQUEST')
  if (data.length > Math.ceil(maxBytes / 3) * 4) throw new HostError('TOO_LARGE')
  const target = fileTarget(roots, source)
  if (!(await statFile(target)).exists) throw new HostError('NOT_FOUND')
  const bytes = Buffer.from(data, 'base64')
  if (bytes.length > maxBytes) throw new HostError('TOO_LARGE')
  // Node's decoder accepts invalid padding, whitespace and URL-safe aliases.
  if (bytes.toString('base64') !== data || !(format === 'png' ? isPng(bytes) : isPdf(bytes))) {
    throw new HostError('INVALID_REQUEST')
  }

  const { dir, name } = path.parse(target.file)
  const root = roots.find(item => item.path === target.root)
  if (root.canCreate !== false) return saveCopy(dir, name, format, bytes)
  // The desktop viewer grants only the selected document, not its siblings.
  const dataRoot = pluginDataDirectory()
  const exports = path.join(dataRoot, 'exports')
  await checkParents({ root: dataRoot, file: path.join(exports, name + '.' + format) }, true)
  return saveCopy(exports, name, format, bytes)
}
