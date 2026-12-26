// Small independent reader for the editor's classic single-page PDFs.
// Resolve references by byte offset, not by searching compressed binary data.
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'

function utf16(hex) {
  return Buffer.from(hex, 'hex').swap16().toString('utf16le')
}

export function readPdf(bytes) {
  const raw = bytes.toString('latin1')
  assert.match(raw, /^%PDF-1\.4/)
  const offset = Number(raw.match(/startxref\n(\d+)\n%%EOF\n$/)[1])
  const table = raw.slice(offset).split(/\r?\n/)
  assert.equal(table[0], 'xref')
  const count = Number(table[1].split(' ')[1])
  assert.equal(table[2], '0000000000 65535 f')
  const objects = []
  for (let id = 1; id < count; id++) {
    const entry = table[id + 2]
    assert.match(entry, /^\d{10} 00000 n$/)
    const start = Number(entry.slice(0, 10))
    const head = `${id} 0 obj\n`
    assert.ok(raw.startsWith(head, start))
    const end = raw.indexOf('\n', start + head.length)
    const dict = raw.slice(start + head.length, end)
    const obj = { dict }
    if (raw.startsWith('\nstream\n', end)) {
      const length = Number(dict.match(/\/Length (\d+)/)[1])
      const data = bytes.subarray(end + 8, end + 8 + length)
      assert.ok(raw.startsWith('\nendstream\nendobj', end + 8 + length))
      obj.stream = dict.includes('/FlateDecode') ? inflateSync(data) : data
    } else assert.ok(raw.startsWith('\nendobj', end))
    objects[id] = obj
  }
  assert.equal(table[count + 2], 'trailer')
  assert.equal(table[count + 3], `<< /Size ${count} /Root 1 0 R >>`)
  const dicts = objects.map(obj => obj.dict).join('\n')
  const stream = key => objects[Number(dicts.match(new RegExp('/' + key + ' (\\d+) 0 R'))[1])].stream
  assert.equal(dicts.match(/\/Type \/Page\b/g)?.length, 1)
  const dimensions = dicts.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/).slice(1).map(Number)
  assert.ok(dimensions.every(n => n > 0 && n <= 14400))
  const content = stream('Contents').toString()
  const images = objects.filter(obj => obj.dict.includes('/Subtype /Image'))
  const forms = objects.filter(obj => obj.dict.includes('/Subtype /Form'))
  const titles = []
  const visited = new Set()
  const ref = (dict, key) => Number(dict.match(new RegExp('/' + key + ' (\\d+) 0 R'))?.[1] ?? 0)
  function visit(parent) {
    if (!parent) return
    let prev = 0
    for (let id = ref(objects[parent].dict, 'First'); id; id = ref(objects[id].dict, 'Next')) {
      assert.ok(!visited.has(id), 'Cyclic PDF bookmark')
      visited.add(id)
      const { dict } = objects[id]
      assert.equal(ref(dict, 'Parent'), parent)
      assert.equal(ref(dict, 'Prev'), prev)
      titles.push(utf16(dict.match(/\/Title <feff([\da-f]+)>/)[1]))
      visit(id)
      prev = id
    }
    assert.equal(ref(objects[parent].dict, 'Last'), prev)
  }
  visit(ref(objects[1].dict, 'Outlines'))
  assert.equal(titles.length, dicts.match(/\/Title /g)?.length ?? 0)
  const result = { dimensions, dicts, content, images, forms, titles, lines: [], artLines: [], missing: [] }
  if (!dicts.includes('/ToUnicode')) return result
  const font = stream('FontFile2')
  assert.equal(font.readUInt32BE(0), 0x00010000, 'Expected an embedded TrueType font')
  let sum = 0
  for (let i = 0; i < font.length; i += 4) sum = (sum + font.readUInt32BE(i)) >>> 0
  assert.equal(sum, 0xb1b0afba)
  assert.equal(font.length, Number(dicts.match(/\/Length1 (\d+)/)[1]))
  const glyphs = stream('CIDToGIDMap')
  const cmap = stream('ToUnicode').toString()
  const unicode = new Map()
  for (const [, n, block] of cmap.matchAll(/(\d+) beginbfchar\n([\s\S]+?)endbfchar/g)) {
    const pairs = [...block.matchAll(/<([\da-f]{4})> <([\da-f]+)>/g)]
    assert.ok(pairs.length === Number(n) && pairs.length <= 100)
    for (const [, key, code] of pairs) {
      const char = utf16(code)
      unicode.set(key, char)
      if (!glyphs.readUInt16BE(parseInt(key, 16) * 2)) result.missing.push(char)
    }
  }
  assert.equal(glyphs.length, (unicode.size + 1) * 2)
  function extract(body, lines) {
    for (const [, hex] of body.matchAll(/<([\da-f]+)> Tj/g)) {
      assert.equal(hex.length % 4, 0)
      lines.push(hex.match(/.{4}/g).map(id => {
        assert.ok(unicode.has(id), 'Text is missing its Unicode mapping')
        return unicode.get(id)
      }).join(''))
    }
  }
  extract(content, result.lines)
  for (const form of forms) extract(form.stream.toString(), result.artLines)
  return result
}
