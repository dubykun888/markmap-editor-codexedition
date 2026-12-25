// Verify real downloads from the bundled editor, including the pixels embedded in PDF.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { startServer } from '../plugin/host/index.js'
import { collectRoots } from '../plugin/host/paths.js'

const repo = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(repo, '.test-export-'))
const file = join(directory, '中文导出样本.md')
const source = [
  '# 脑图中心中文主题',
  '## 图片 ![指南针](badge.svg)',
  '### 画布右上方的中文分支',
  '## 另一个分支',
  '### 画布右下方的中文分支',
  '',
].join('\n')

async function inspectPng(page, bytes, dark) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  const { width, height, hash, corners, text, badge } = await page.evaluate(async ({ data, dark }) => {
    const binary = Uint8Array.from(atob(data), char => char.charCodeAt(0))
    const image = await createImageBitmap(new Blob([binary], { type: 'image/png' }))
    const { width, height } = image
    const ctx = new OffscreenCanvas(width, height).getContext('2d')
    ctx.drawImage(image, 0, 0)
    image.close()
    const rgba = ctx.getImageData(0, 0, width, height).data
    const rgb = new Uint8Array(width * height * 3)
    const corners = [0, width - 1, width * (height - 1), width * height - 1]
      .map(p => [...rgba.slice(p * 4, p * 4 + 4)])
    // Only the Chinese root and two leaves occupy these outer columns.
    const [r, g, b] = dark ? [234, 236, 233] : [28, 42, 53]
    const text = [0, 0, 0]
    let badge = 0
    for (let p = 0; p < width * height; p++) {
      const i = p * 4, x = p % width
      rgb[p * 3] = rgba[i]
      rgb[p * 3 + 1] = rgba[i + 1]
      rgb[p * 3 + 2] = rgba[i + 2]
      if (rgba[i] === 38 && rgba[i + 1] === 75 && rgba[i + 2] === 68) badge++ // atlas-badge.svg
      if (Math.abs(rgba[i] - r) + Math.abs(rgba[i + 1] - g) + Math.abs(rgba[i + 2] - b) > 24) continue
      if (x < width / 4) text[0]++
      if (x > width * 3 / 4) text[p < width * height / 2 ? 1 : 2]++
    }
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', rgb))]
    return { width, height, hash, corners, text, badge }
  }, { data: bytes.toString('base64'), dark })
  for (const pixel of corners) assert.deepEqual(pixel, dark ? [23, 26, 29, 255] : [247, 247, 243, 255])
  assert.ok(text.every(count => count > 40), 'Missing Chinese root or leaf text: ' + text)
  assert.ok(badge > 300, 'Missing local SVG in PNG')
  return { width, height, hash: Buffer.from(hash) }
}

function inspectPdf(bytes, png) {
  assert.ok(bytes.length > 4096, 'Truncated PDF')
  const pdf = bytes.toString('latin1')
  assert.match(pdf, /^%PDF-1\.4/)
  const [, xref] = pdf.match(/startxref\s+(\d+)\s+%%EOF\s*$/)
  assert.ok(pdf.startsWith('xref\n', Number(xref)), 'Invalid PDF cross-reference offset')
  assert.equal(pdf.match(/\/Type\s*\/Page\b/g)?.length, 1)
  const [, w, h] = pdf.match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/)
  assert.ok([w, h].every(n => Number(n) > 0 && Number(n) <= 14400), 'Invalid PDF page dimensions')
  assert.ok(Math.abs(w / h - png.width / png.height) < 0.001, 'PDF page distorts the map')
  assert.ok(pdf.includes(w + ' 0 0 ' + h + ' 0 0 cm\n/Map Do'), 'Map must fill the PDF page without clipping')
  const image = pdf.match(/\/Subtype \/Image \/Width (\d+) \/Height (\d+)([^\n]*?)\/Length (\d+) >>\nstream\n/)
  assert.ok(image, 'Missing PDF image stream')
  assert.deepEqual([Number(image[1]), Number(image[2])], [png.width, png.height])
  const start = image.index + image[0].length
  const data = bytes.subarray(start, start + Number(image[4]))
  const rgb = image[3].includes('/FlateDecode') ? inflateSync(data) : data
  assert.equal(rgb.length, png.width * png.height * 3)
  assert.deepEqual(createHash('sha256').update(rgb).digest(), png.hash, 'PDF pixels differ from the full PNG')
}

let host, browser
try {
  await copyFile(join(repo, 'plugin/samples/assets/atlas-badge.svg'), join(directory, 'badge.svg'))
  await writeFile(file, source)
  host = await startServer({ roots: await collectRoots([{ path: directory, kind: 'workspace' }]) })
  const executablePath = process.env.MARKMAP_BROWSER
  browser = executablePath ? await chromium.launch({ executablePath })
    : await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch({ channel: 'msedge' }))
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const launch = new URL(host.url)
  launch.search = new URLSearchParams({ file, lang: 'zh', mode: 'mindmap' })
  await page.goto(launch.href)
  const svg = page.locator('.mm-markmap-svg')
  const transform = () => svg.locator(':scope > g').getAttribute('transform')
  const button = name => page.getByRole('button', { name, exact: true })
  await svg.locator('img').evaluate(img => img.decode())
  await page.waitForTimeout(600)

  async function download(format, theme, defaults = false) {
    const before = await transform()
    await button('导出').click()
    const dialog = page.getByRole('dialog')
    const formats = dialog.locator('#mm-export-format')
    const themes = dialog.locator('#mm-export-theme')
    if (defaults) {
      assert.equal(await formats.inputValue(), format)
      assert.equal(await themes.inputValue(), theme)
    } else {
      await formats.selectOption(format)
      await themes.selectOption(theme)
    }
    const [result] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: '确认导出' }).click(),
    ])
    assert.equal(result.suggestedFilename(), basename(file, '.md') + '.' + format)
    const bytes = await readFile(await result.path())
    await dialog.waitFor({ state: 'hidden' })
    assert.deepEqual(await transform(), before, 'Export changed zoom or pan')
    return bytes
  }

  const light = await inspectPng(page, await download('png', 'auto', true), false)
  const initial = await transform()
  await button('放大').click()
  await page.waitForTimeout(450)
  assert.notEqual(await transform(), initial, 'Zoom did not change the viewport')
  const { x, y, width, height } = await svg.boundingBox()
  await page.mouse.move(x + 40, y + height - 90)
  await page.mouse.down()
  await page.mouse.move(x + width - 40, y + height - 90, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(150)
  const leaf = svg.locator('foreignObject').filter({ hasText: '画布右上方' })
  assert.ok((await leaf.boundingBox()).x > x + width, 'Test must move a branch outside the viewport')
  const dark = await inspectPng(page, await download('png', 'dark'), true)
  assert.deepEqual([dark.width, dark.height], [light.width, light.height])
  inspectPdf(await download('pdf', 'light'), light)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(450)
  inspectPdf(await download('pdf', 'auto'), dark)
  await button('自动对齐').click()
  await page.waitForTimeout(500)
  const columns = await inspectPng(page, await download('png', 'light'), false)
  assert.notEqual(columns.width, light.width, 'Aligned export must use the new column widths')
  inspectPdf(await download('pdf', 'light'), columns)
  assert.equal(await readFile(file, 'utf8'), source)
  assert.deepEqual(errors, [])
  console.log('Export smoke passed: PNG, PDF, themes, Chinese text, local SVG, offscreen branches, viewport.')
} finally {
  await browser?.close()
  host?.server.close()
  assert.equal(dirname(directory), repo)
  await rm(directory, { recursive: true, maxRetries: 3 })
}
