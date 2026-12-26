import { readFile } from 'node:fs/promises'
import { deflateSync } from 'node:zlib'
import { create } from './vendor/fontkit.js'
import { HostError } from './errors.js'

// Only a fixed, bundled OFL font is ever opened. The editor sends a deduplicated
// character list, never a font path, a system font name or font bytes.
let font

// Fontkit returns a minimal subset with the Apple 'true' signature, unaligned
// tables and checksum fields set to zero. Finish its sfnt directory for strict
// PDF readers, including the checksum over the whole embedded font.
function finishSubset(bytes) {
  const src = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = src.readUInt16BE(4)
  const header = 12 + count * 16
  const tables = []
  let size = header
  for (let i = 12; i < header; i += 16) {
    const tag = src.toString('ascii', i, i + 4)
    const start = src.readUInt32BE(i + 8)
    const length = src.readUInt32BE(i + 12)
    tables.push({ tag, start, length, offset: size })
    size += (length + 3) & ~3
  }
  const out = Buffer.alloc(size)
  src.copy(out, 0, 0, header)
  out.writeUInt32BE(0x00010000)
  function checksum(start, length) {
    let sum = 0
    for (let i = start; i < start + length; i += 4) sum = (sum + out.readUInt32BE(i)) >>> 0
    return sum
  }
  let adjustment
  tables.sort((a, b) => a.tag < b.tag ? -1 : 1)
  tables.forEach(({ tag, start, length, offset }, index) => {
    const i = 12 + 16 * index
    src.copy(out, offset, start, start + length)
    if (tag === 'head') {
      adjustment = offset + 8
      out.writeUInt32BE(0, adjustment)
    }
    out.write(tag, i, 4, 'ascii')
    out.writeUInt32BE(checksum(offset, length), i + 4)
    out.writeUInt32BE(offset, i + 8)
    out.writeUInt32BE(length, i + 12)
  })
  out.writeUInt32BE((0xb1b0afba - checksum(0, size)) >>> 0, adjustment)
  return out
}

export async function pdfFont(characters) {
  if (typeof characters !== 'string' || !characters || !characters.isWellFormed()) {
    throw new HostError('INVALID_REQUEST')
  }
  if (characters.length > 131070) throw new HostError('TOO_LARGE')
  const chars = Array.from(characters)
  if (chars.length > 65535) throw new HostError('TOO_LARGE')
  if (new Set(chars).size !== chars.length) throw new HostError('INVALID_REQUEST')
  if (!font) font = create(await readFile(new URL('../fonts/map-sans.woff', import.meta.url)))
  const subset = font.createSubset()
  const glyphs = chars.map(ch => {
    const glyph = font.glyphForCodePoint(ch.codePointAt(0))
    // Fontkit assigns new glyph IDs per subset. Never use a Unicode value
    // or the original glyph ID to index the embedded TrueType program.
    return [subset.includeGlyph(glyph), glyph.advanceWidth]
  })
  const program = finishSubset(subset.encode())
  return { glyphs, length: program.length, data: deflateSync(program).toString('base64') }
}
