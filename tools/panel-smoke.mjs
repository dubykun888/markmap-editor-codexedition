// A small MCP Apps host for exercising the shipped, sandboxed iframe with
// an actual stdio plugin process. No chat messages leave this test.
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { client } from '../tests/mcp-client.mjs'
import { readPdf } from '../tests/read-pdf.mjs'

const repo = resolve(import.meta.dirname, '..')
const dir = await mkdtemp(join(repo, '.test-panel-'))
const file = join(dir, 'image-atlas.md')
const mcp = client(join(dir, 'data'))
const messages = []
const errors = []
let browser
try {
  await cp(join(repo, 'plugin/samples'), dir, { recursive: true })
  await mcp.initialize()
  const { tools } = await mcp.request('tools/list')
  const tool = tools.find(item => item.name === 'markmap_file')
  const { contents: [app] } = await mcp.request('resources/read', { uri: tool._meta.ui.resourceUri })
  const launch = await mcp.call(tool.name, { file: { name: 'image-atlas.md', resourceUri: 'host-resource://example' } })
  const executablePath = process.env.MARKMAP_BROWSER
  browser = executablePath ? await chromium.launch({ executablePath })
    : await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch({ channel: 'msedge' }))
  const page = await browser.newPage({
    locale: 'zh-CN', colorScheme: 'dark', viewport: { width: 820, height: 940 }, reducedMotion: 'reduce'
  })
  page.setDefaultTimeout(8500)
  page.on('pageerror', error => errors.push(error.message))
  // Give the parent a real origin before creating the opaque sandbox.
  await page.route('http://localhost/', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><title>Markmap host test</title><body></body>'
  }))
  await page.goto('http://localhost/')
  await page.exposeFunction('respond', async ({ method, params }) => {
    if (method === 'ui/initialize') return {
      protocolVersion: '2026-01-26', hostInfo: { name: 'Markmap test', version: '1' },
      hostContext: { theme: 'light' }, hostCapabilities: { experimental: { 'openai/message': {}, 'openai/resource': {} } }
    }
    if (method === 'tools/call') {
      return mcp.call(params.name, params.arguments, { 'openai/resource': { path: file } })
    }
    if (method === 'ui/message') {
      messages.push(params)
      return {}
    }
    throw new Error('Unexpected request: ' + method)
  })
  await page.exposeFunction('draftReady', () => messages.length > 0)
  await page.evaluate(({ html, launch }) => {
    const frame = document.createElement('iframe')
    frame.sandbox = 'allow-scripts'
    frame.style.cssText = 'inset:0; position:absolute; width:100%; height:100%; border:0'
    window.addEventListener('message', async ({ source, data }) => {
      if (source !== frame.contentWindow || data?.jsonrpc !== '2.0') return
      if (data.method === 'ui/notifications/initialized') {
        source.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: launch }, '*')
      } else if (data.id !== undefined) {
        const result = await window.respond(data)
        source.postMessage({ jsonrpc: '2.0', id: data.id, result }, '*')
      }
    })
    frame.srcdoc = html
    document.body.appendChild(frame)
  }, { html: app.text, launch })
  const frame = page.frameLocator('iframe')
  const images = frame.locator('.mm-markmap-svg img')
  await frame.locator('.mm-markmap-svg img[src^="blob:"]').nth(2).waitFor()
  assert.ok(await images.evaluateAll(list => Promise.all(list.map(async img => {
    await img.decode()
    return img.src.startsWith('blob:') && img.naturalWidth > 0
  })).then(results => results.every(Boolean))))
  // The host's preference takes precedence over the dark OS. No allow-downloads
  // permission is needed to save an export through the app-only transport.
  // The file viewer has no explicit language parameter. An opaque frame
  // may inherit a different navigator.language from its parent on Windows.
  const lang = await frame.locator('html').getAttribute('lang')
  assert.ok(lang === 'zh' || lang === 'en')
  const exportFile = async (format, theme = 'auto') => {
    await frame.getByRole('button', { name: lang === 'zh' ? '导出' : 'Export', exact: true }).click()
    const dialog = frame.getByRole('dialog')
    assert.equal(await dialog.locator('#mm-export-theme').inputValue(), 'auto')
    await dialog.locator('#mm-export-format').selectOption(format)
    await dialog.locator('#mm-export-theme').selectOption(theme)
    await dialog.getByRole('button', { name: lang === 'zh' ? '确认导出' : 'Confirm export', exact: true }).click()
    const result = dialog.locator('textarea[readonly], [role=alert]')
    await result.waitFor()
    assert.equal(await result.getAttribute('role'), null, await result.textContent())
    const saved = await result.inputValue()
    assert.equal(dirname(saved), join(dir, 'data', 'exports'))
    assert.ok(saved.endsWith('.' + format))
    assert.equal(await dialog.locator('[role=status]').count(), 0, 'Local images should be embedded')
    await dialog.locator('.mm-dialog-footer .mm-btn-primary').click()
    return readFile(saved)
  }
  const background = bytes => page.evaluate(async data => {
    const response = new Blob([Uint8Array.from(atob(data), char => char.charCodeAt(0))], { type: 'image/png' })
    const image = await createImageBitmap(response)
    const ctx = new OffscreenCanvas(1, 1).getContext('2d')
    ctx.drawImage(image, 0, 0)
    return [...ctx.getImageData(0, 0, 1, 1).data]
  }, bytes.toString('base64'))
  const light = await exportFile('png')
  assert.deepEqual(await background(light), [247, 247, 243, 255])
  await page.evaluate(() => document.querySelector('iframe').contentWindow.postMessage({
    jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme: 'dark' }
  }, '*'))
  await frame.locator('html[data-mm-theme="dark"]').waitFor()
  const dark = await exportFile('png')
  assert.deepEqual(await background(dark), [23, 26, 29, 255])
  const pdf = readPdf(await exportFile('pdf', 'light'))
  assert.deepEqual(pdf.missing, [])
  assert.match(pdf.lines.join(''), /图片，也能成为主题/)
  assert.ok(pdf.titles.includes('写法备忘'))
  assert.match(pdf.content, / c S\b/)
  assert.equal(pdf.images.length, 0, 'The local illustrations should remain vector')
  assert.equal(pdf.forms.length, 2, 'Multiple references should reuse one vector form')
  assert.ok(pdf.artLines.includes('想法') && pdf.artLines.includes('行动'))
  assert.equal(await frame.locator('html').getAttribute('data-mm-theme'), 'dark')
  const select = () => frame.locator('g.markmap-node foreignObject').filter({ hasText: '写法备忘' }).click()
  await select()
  await frame.locator('.mm-quote-chat-btn').click()
  await frame.locator('.mm-quote-chat-btn').waitFor()
  await page.waitForFunction(() => window.draftReady())
  assert.equal(messages.length, 1)
  assert.deepEqual(messages[0]._meta['openai/message'], { target: 'active', send: false })
  assert.ok(messages[0].content[0].text.includes(file))
  assert.match(messages[0].content[0].text, /## 写法备忘[\s\S]+HTTP/)
  await select()
  await page.keyboard.press('F2')
  const title = frame.locator('#mm-node-title-input')
  await title.fill('图片与路径')
  await title.press('Enter')
  await frame.locator('.mm-status-pill.is-dirty').waitFor()
  await page.keyboard.press('Control+s')
  await frame.locator('.mm-status-pill.is-saved').waitFor()
  assert.match(await readFile(file, 'utf8'), /## 图片与路径/)
  assert.deepEqual(errors, [])
  console.log('MCP Apps smoke passed: file binding, local images, host themes, PNG/PDF, draft-only quote, rename and save.')
} finally {
  await browser?.close()
  mcp.close()
  assert.equal(dirname(dir), repo)
  await rm(dir, { recursive: true, maxRetries: 3 })
}
