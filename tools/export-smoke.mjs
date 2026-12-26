// Verify actual PNG pixels and independently decode the vector PDF and its Unicode text.
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../plugin/host/index.js'
import { collectRoots } from '../plugin/host/paths.js'
import { readPdf } from '../tests/read-pdf.mjs'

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
  const { width, height, corners, text, badge } = await page.evaluate(async ({ data, dark }) => {
    const binary = Uint8Array.from(atob(data), char => char.charCodeAt(0))
    const image = await createImageBitmap(new Blob([binary], { type: 'image/png' }))
    const { width, height } = image
    const ctx = new OffscreenCanvas(width, height).getContext('2d')
    ctx.drawImage(image, 0, 0)
    image.close()
    const rgba = ctx.getImageData(0, 0, width, height).data
    const corners = [0, width - 1, width * (height - 1), width * height - 1]
      .map(p => [...rgba.slice(p * 4, p * 4 + 4)])
    // Only the Chinese root and two leaves occupy these outer columns.
    const [r, g, b] = dark ? [234, 236, 233] : [28, 42, 53]
    const text = [0, 0, 0]
    let badge = 0
    for (let p = 0; p < width * height; p++) {
      const i = p * 4, x = p % width
      if (rgba[i] === 38 && rgba[i + 1] === 75 && rgba[i + 2] === 68) badge++ // atlas-badge.svg
      if (Math.abs(rgba[i] - r) + Math.abs(rgba[i + 1] - g) + Math.abs(rgba[i + 2] - b) > 24) continue
      if (x < width / 4) text[0]++
      if (x > width * 3 / 4) text[p < width * height / 2 ? 1 : 2]++
    }
    return { width, height, corners, text, badge }
  }, { data: bytes.toString('base64'), dark })
  for (const pixel of corners) assert.deepEqual(pixel, dark ? [23, 26, 29, 255] : [247, 247, 243, 255])
  assert.ok(text.every(count => count > 40), 'Missing Chinese root or leaf text: ' + text)
  assert.ok(badge > 300, 'Missing local SVG in PNG')
  return { width, height, dark }
}

function inspectPdf(bytes, png) {
  const pdf = readPdf(bytes)
  assert.deepEqual(pdf.dimensions, [png.width * 0.375, png.height * 0.375])
  const expected = ['脑图中心中文主题', '图片', '画布右上方的中文分支', '另一个分支', '画布右下方的中文分支']
  assert.deepEqual(pdf.titles, expected)
  assert.equal(pdf.lines.join('').replace(/\s/g, ''), expected.join(''))
  assert.deepEqual(pdf.missing, [])
  const background = pdf.content.split('\n')[1].split(' ').slice(0, 3).map(n => Math.round(n * 255))
  assert.deepEqual(background, png.dark ? [23, 26, 29] : [247, 247, 243])
  assert.equal(pdf.content.match(/ c S\b/g)?.length, 4, 'All four branches must be vector curves')
  assert.match(pdf.content, /\/Im0 Do/)
  assert.equal(pdf.images.length, 0)
  assert.equal(pdf.forms.length, 1)
  assert.match(pdf.forms[0].stream.toString(), / c h f\b/)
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
  inspectPdf(await download('pdf', 'auto', true), dark)
  await button('自动对齐').click()
  await page.waitForTimeout(500)
  const columns = await inspectPng(page, await download('png', 'light'), false)
  assert.notEqual(columns.width, light.width, 'Aligned export must use the new column widths')
  inspectPdf(await download('pdf', 'light'), columns)
  await page.getByRole('tab', { name: /纯文本/ }).click()
  const long = '自动对齐后的标题也能完整复制'.repeat(5)
  await page.locator('.mm-plain-textarea').fill(
    '# 编辑中的标题\n## 即将上线 🚀\n- [x] 支持 **中文** 和 *English*\n- ' + long + '\n## 折叠主题\n### 隐藏内容')
  await page.getByRole('tab', { name: /脑图/ }).click()
  await svg.locator('g.markmap-node').filter({ hasText: '折叠主题' }).locator('circle').dispatchEvent('click')
  await svg.locator('foreignObject').filter({ hasText: '隐藏内容' }).waitFor({ state: 'detached' })
  const edited = readPdf(await download('pdf', 'dark'))
  assert.equal(edited.images.length, 0, 'A map without images should be fully vector')
  assert.deepEqual(edited.titles, ['编辑中的标题', '即将上线 🚀', '支持 中文 和 English', long, '折叠主题'])
  assert.equal(edited.lines.join('').replace(/\s/g, ''), edited.titles.join('').replace(/\s/g, ''))
  assert.ok(edited.lines.length > edited.titles.length)
  assert.match(edited.content, /2 Tr/)
  assert.doesNotMatch(edited.content, /3 Tr/)
  assert.deepEqual(edited.missing, [])
  assert.equal(await readFile(file, 'utf8'), source)
  assert.deepEqual(errors, [])
  console.log('Export smoke passed: PNG, vector PDF, selectable text, bookmarks, wraps, themes, SVG, folds and viewport.')
} finally {
  await browser?.close()
  host?.server.close()
  assert.equal(dirname(directory), repo)
  await rm(directory, { recursive: true, maxRetries: 3 })
}
