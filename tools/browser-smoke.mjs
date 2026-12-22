// Run after npm run build. The browser and all edits use fresh, disposable data.
import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../plugin/host/index.js'
import { collectRoots } from '../plugin/host/paths.js'

const repo = resolve(import.meta.dirname, '..')
const screenshots = process.argv.includes('--screenshots')
const directory = await mkdtemp(join(repo, '.test-browser-'))
const file = join(directory, 'image-atlas.md')

async function launchBrowser() {
  const executablePath = process.env.MARKMAP_BROWSER
  if (executablePath) return chromium.launch({ executablePath })
  try {
    return await chromium.launch({ channel: 'chrome' })
  } catch {
    return chromium.launch({ channel: 'msedge' })
  }
}

async function testEditor(browser, url) {
  const viewport = { width: 1440, height: 942 }
  const page = await browser.newPage({
    viewport, deviceScaleFactor: 1.5,
    locale: 'zh-CN', colorScheme: 'light', reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  // Don't replace the user's clipboard during a test.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { async writeText(value) { window.copiedQuote = value } },
    })
  })
  const launch = new URL(url)
  launch.search = new URLSearchParams({ file, lang: 'zh', mode: 'mindmap' })
  const original = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n')
  await page.goto(launch.href)

  const status = name => page.locator('.mm-status-pill.is-' + name).waitFor()
  const title = page.locator('#mm-node-title-input')
  const source = page.locator('.mm-plain-textarea')
  const editor = page.locator('.mm-md-textarea')
  const nodes = page.locator('g.markmap-node foreignObject')
  // During a D3 transition the old nodes can coexist with the new ones.
  const waitForCount = count => page.waitForFunction(expected =>
    document.querySelectorAll('g.markmap-node foreignObject').length === expected, count)
  const select = async text => {
    await nodes.filter({ hasText: text }).click()
    await page.locator('.mm-map-stage:focus').waitFor()
    assert.equal(await title.inputValue(), text)
  }
  async function verifyImages(selector) {
    await page.waitForFunction(selector => {
      const images = [...document.querySelectorAll(selector)]
      return images.length === 3 && images.every(img => img.complete && img.naturalWidth && img.clientHeight)
    }, selector)
  }
  async function capture(name) {
    if (!screenshots) return
    await mkdir(join(repo, 'docs'), { recursive: true })
    await page.mouse.move(0, 0)
    await page.screenshot({ path: join(repo, 'docs', name + '.png'), animations: 'disabled' })
  }

  await status('saved')
  await verifyImages('.mm-markmap-svg img')
  await page.getByRole('button', { name: '适应画布' }).click()
  await select('图片作为子主题')
  await page.locator('g.markmap-node.mm-node-selected').waitFor()
  await capture('mindmap')
  await page.keyboard.press('Control+2')
  await verifyImages('.mm-prose img')
  assert.equal(await editor.inputValue(), original)
  if (screenshots) await page.setViewportSize({ width: 1380, height: 690 })
  await capture('markdown')
  if (screenshots) await page.setViewportSize(viewport)
  await page.keyboard.press('Control+1')
  assert.equal(await source.inputValue(), original)
  await page.keyboard.press('Control+3')
  await verifyImages('.mm-markmap-svg img')

  await select('写法备忘')
  await page.getByRole('button', { name: '复制引用' }).click()
  await page.waitForFunction(() => window.copiedQuote)
  const quote = await page.evaluate(() => window.copiedQuote)
  assert.ok(quote.includes(file))
  assert.ok(quote.includes(original.slice(original.indexOf('## 写法备忘')).trimEnd()))

  // Adding a child to an image paragraph keeps that image on the parent.
  await select('图片作为子主题')
  const count = await nodes.count()
  await page.keyboard.press('Tab')
  await page.locator('#mm-node-title-input:focus').waitFor()
  await status('dirty')
  assert.equal(await title.inputValue(), '新子主题')
  await page.keyboard.press('Control+z')
  await status('saved')
  await waitForCount(count)
  await page.keyboard.press('Control+y')
  await status('dirty')
  await waitForCount(count + 1)
  await verifyImages('.mm-markmap-svg img')
  await page.keyboard.press('Control+z')
  await status('saved')
  await waitForCount(count)

  await select('写法备忘')
  await page.keyboard.press('F2')
  await title.fill('图片路径说明')
  await title.press('Enter')
  await status('dirty')
  await page.keyboard.press('Control+s')
  await status('saved')
  const saved = original.replace('## 写法备忘', '## 图片路径说明')
  assert.equal((await readFile(file, 'utf8')).replaceAll('\r\n', '\n'), saved)

  const local = '# 浏览器中的草稿'
  const external = '# 其他编辑器中的修改'
  await page.getByRole('tab', { name: /纯文本/ }).click()
  await source.fill(local)
  await writeFile(file, external)
  await source.press('Control+s')
  await status('external')
  assert.equal(await source.inputValue(), local)
  assert.equal(await readFile(file, 'utf8'), external)
  await page.getByRole('button', { name: '载入磁盘版本' }).click()
  await status('saved')
  assert.equal(await source.inputValue(), external)

  await source.fill(local)
  await writeFile(file, '# 第二次外部修改')
  await source.press('Control+s')
  await page.getByRole('button', { name: '仍然覆盖保存' }).click()
  await status('saved')
  assert.equal(await readFile(file, 'utf8'), local)
  await page.reload()
  assert.equal(await source.inputValue(), local)

  // A fresh page has no implicit document. Exercise the narrow layout,
  // language switch, template creation, unsaved guard and file search.
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 660, height: 840 })
  await page.goto(url + '?lang=en&mode=text')
  const click = name => page.getByRole('button', { name, exact: true }).click()
  await click('New map')
  await page.locator('#mm-new-path').fill('notes/Meeting')
  await page.getByRole('radio', { name: /Meeting notes/ }).click()
  await click('Create & open')
  const meeting = await source.inputValue()
  assert.match(meeting, /^# Meeting\n/)
  assert.match(meeting, /- \[ \]/)
  await source.fill('# Unsaved')
  await click('Home')
  await click('Cancel')
  assert.equal(await source.inputValue(), '# Unsaved')
  await click('Home')
  await click('Discard changes')
  await click('Open file')
  await page.locator('.mm-search-input').fill('Meeting')
  await page.locator('.mm-file-row').click()
  assert.equal(await source.inputValue(), meeting)
  assert.equal(await readFile(join(directory, 'notes', 'Meeting.md'), 'utf8'), meeting)
  assert.deepEqual(errors, [])
}

let browser, host
try {
  await cp(join(repo, 'plugin', 'samples'), directory, { recursive: true })
  const roots = await collectRoots([{ path: directory, kind: 'workspace' }])
  host = await startServer({ roots })
  browser = await launchBrowser()
  await testEditor(browser, host.url)
  console.log('Browser smoke passed: images, modes, quote, history, save, conflicts, reload, create, open.')
} finally {
  host?.server.close()
  await browser?.close()
  assert.equal(dirname(directory), repo)
  await rm(directory, { recursive: true, maxRetries: 3 })
}
