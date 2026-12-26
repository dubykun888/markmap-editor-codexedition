// Browser regression for viewport preservation, node wrapping and column alignment.
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { startServer } from '../plugin/host/index.js'
import { collectRoots } from '../plugin/host/paths.js'

const repo = resolve(import.meta.dirname, '..')
const directory = await mkdtemp(join(repo, '.test-layout-'))
const file = join(directory, 'layout.md')
const chinese = '新的一行仍应完整显示内容'.repeat(6)
const english = 'LongUnbrokenEnglishString'.repeat(6)
const original = [
  '# 布局测试',
  '## 甲',
  '### 编辑这里',
  '#### ' + chinese,
  '',
  '## 同层的另一条较长的分支',
  '### 跨越父主题的下一级内容',
  '#### ' + english,
  '## 图片 ![图标](badge.svg)',
  '### 末尾',
  '',
].join('\n')

// Compare actual rendered text positions (not the renderer's layout metadata)
// and measure link endpoints against the visible branch underlines.
async function inspectLayout(svg, aligned) {
  const { columns, wraps, errors } = await svg.evaluate((svg, labels) => {
    const columns = {}, wraps = [], errors = []
    const groups = [...svg.querySelectorAll('g.markmap-node')]
    const byPath = new Map(groups.map(group => [group.dataset.path, group]))
    const links = svg.querySelectorAll('path.markmap-link')
    if (links.length !== groups.length - 1) errors.push('Unexpected link count')
    for (const group of groups) {
      const text = group.querySelector('foreignObject > div > div')
      const depth = group.dataset.depth
      columns[depth] ??= []
      columns[depth].push(text.getBoundingClientRect().left)
      if (!labels.includes(text.textContent)) continue
      const range = document.createRange()
      range.selectNodeContents(text)
      const box = group.querySelector('foreignObject').getBoundingClientRect()
      const lines = [...range.getClientRects()]
      wraps.push(lines.length)
      if (lines.some(line => line.right > box.right + 2 || line.bottom > box.bottom + 2)) {
        errors.push('Clipped text at ' + group.dataset.path)
      }
    }
    for (const link of links) {
      const path = link.dataset.path
      const parent = byPath.get(path.slice(0, path.lastIndexOf('.')))
      const child = byPath.get(path)
      for (const [node, isParent] of [[parent, true], [child, false]]) {
        const line = node.querySelector('line')
        const endpoint = link.getPointAtLength(isParent ? 0 : link.getTotalLength())
        const local = endpoint.matrixTransform(link.getCTM()).matrixTransform(line.getCTM().inverse())
        const x = isParent ? line.x2.baseVal.value : line.x1.baseVal.value
        // Markmap extends the underline by 1–2 units beyond the Bézier endpoints.
        if (Math.abs(local.x - x) > 2.1 || Math.abs(local.y - line.y1.baseVal.value) > 0.1) {
          errors.push('Detached link at ' + path)
        }
      }
    }
    return { columns, wraps, errors }
  }, [chinese, english])
  assert.deepEqual(errors, [])
  const spreads = Object.values(columns).map(xs => Math.max(...xs) - Math.min(...xs))
  assert.equal(spreads.length, 4)
  if (aligned) {
    assert.ok(spreads.every(dx => dx < 1), 'All nodes of a depth must share a left edge: ' + spreads)
    assert.equal(wraps.length, 2)
    assert.ok(wraps.every(lines => lines > 1), 'Chinese and unbroken Latin labels must wrap')
  } else {
    assert.ok(spreads.some(dx => dx > 20), 'Unequal parent widths should produce compact offsets')
  }
}

let host, browser
try {
  await copyFile(join(repo, 'plugin/samples/assets/atlas-badge.svg'), join(directory, 'badge.svg'))
  await writeFile(file, original)
  const roots = await collectRoots([{ path: directory, kind: 'workspace' }])
  host = await startServer({ roots })
  const executablePath = process.env.MARKMAP_BROWSER
  browser = executablePath ? await chromium.launch({ executablePath })
    : await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch({ channel: 'msedge' }))
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))

  // Simulate a late image response after the user has already positioned the map.
  const imageReady = Promise.withResolvers()
  await page.route('**/api/file?*', async route => {
    await imageReady.promise
    await route.continue()
  })
  const launch = new URL(host.url)
  launch.search = new URLSearchParams({ file, lang: 'zh', mode: 'mindmap' })
  await page.goto(launch.href, { waitUntil: 'domcontentloaded' })
  const svg = page.locator('.mm-markmap-svg')
  const canvas = page.locator('.mm-markmap-svg > g')
  const title = page.locator('#mm-node-title-input')
  const align = page.getByRole('button', { name: '自动对齐', exact: true })
  const node = label => svg.locator('foreignObject').filter({ hasText: label })
  await node('编辑这里').waitFor()
  await page.waitForFunction(() => document.querySelector('.mm-markmap-svg > g')?.hasAttribute('transform'))
  const transform = () => canvas.evaluate(group => {
    const { a, e, f } = group.getCTM()
    return { scale: a, x: e, y: f }
  })
  await page.waitForTimeout(400)
  const initial = await transform()
  await page.getByRole('button', { name: '放大', exact: true }).click()
  await page.waitForTimeout(450)
  const zoomed = await transform()
  assert.ok(zoomed.scale > initial.scale, 'Zoom button did not enlarge the map')
  const box = await svg.boundingBox()
  const x = box.x + 40, y = box.y + box.height - 90
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 60, y - 44, { steps: 6 })
  await page.mouse.up()
  // D3 applies the last coalesced drag event on the next frame.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const pinned = await transform()
  assert.ok(pinned.x > zoomed.x + 20 && pinned.y < zoomed.y - 15, 'Drag did not pan the map')
  async function unchanged(action) {
    // Let Markmap remeasure, then allow the old delayed image fit (240ms)
    // and canvas ResizeObserver callbacks to fire before checking the result.
    await page.waitForTimeout(550)
    assert.deepEqual(await transform(), pinned, action + ' changed the user viewport')
  }
  imageReady.resolve()
  await svg.locator('img').evaluate(img => img.decode())
  await unchanged('late image')
  assert.equal(await align.getAttribute('aria-pressed'), 'false')
  await inspectLayout(svg, false)
  await align.click()
  await unchanged('alignment')
  assert.equal(await align.getAttribute('aria-pressed'), 'true')
  await inspectLayout(svg, true)

  // A new child re-opens the inspector, changing the available canvas width.
  await page.locator('.mm-map-controls button[aria-expanded="true"]').click()
  await unchanged('close inspector')
  await node('编辑这里').click()
  await page.locator('.mm-map-stage:focus').waitFor()
  await page.keyboard.press('Tab')
  await page.locator('#mm-node-title-input:focus').waitFor()
  await node('新子主题').waitFor()
  await unchanged('add child')
  const newLabel = '新的长标题'.repeat(9)
  await title.fill(newLabel)
  await title.press('Enter')
  await node(newLabel).waitFor()
  await unchanged('rename')
  await inspectLayout(svg, true)
  const other = svg.locator('g.markmap-node').filter({ hasText: '同层的另一条较长的分支' })
  await other.locator('circle').click()
  await node(english).waitFor({ state: 'detached' })
  await page.locator('.mm-map-stage').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await unchanged('move up')
  const yPosition = async label => (await node(label).boundingBox()).y
  assert.ok(await yPosition(newLabel) < await yPosition(chinese))
  await page.keyboard.press('Alt+ArrowDown')
  await unchanged('move down')
  assert.ok(await yPosition(newLabel) > await yPosition(chinese))
  await page.keyboard.press('Delete')
  await node(newLabel).waitFor({ state: 'detached' })
  await unchanged('delete')
  await page.keyboard.press('Control+z')
  await node(newLabel).waitFor()
  await unchanged('undo')
  await page.keyboard.press('Control+y')
  await node(newLabel).waitFor({ state: 'detached' })
  await unchanged('redo')
  assert.equal(await node(english).count(), 0, 'An edit reopened an unrelated folded branch')
  await other.locator('circle').click()
  await node(english).waitFor()
  await align.click()
  await unchanged('return to compact layout')
  await inspectLayout(svg, false)
  await page.getByRole('tab', { name: /纯文本/ }).click()
  const source = page.locator('.mm-plain-textarea')
  assert.equal(await source.inputValue(), original)
  await source.fill(original.replace('编辑这里', '源码中的改动'))
  await page.getByRole('tab', { name: /脑图/ }).click()
  await node('源码中的改动').waitFor()
  await unchanged('return from text mode')

  // Continue without leaving the input. The two related operations undo
  // together, and the new placeholder is already selected for replacement.
  await node('源码中的改动').dblclick()
  const editing = page.locator('#mm-node-title-input:focus')
  await editing.fill('第一条需求')
  await editing.press('Control+Enter')
  await node('新同级主题').waitFor()
  await unchanged('continuous sibling entry')
  assert.ok(await editing.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length))
  await page.keyboard.insertText('第二条需求')
  await editing.press('Control+Shift+Enter')
  await node('新子主题').waitFor()
  await node('第二条需求').waitFor()
  await unchanged('continuous child entry')
  await page.keyboard.press('Control+z')
  await node('新同级主题').waitFor()
  await page.keyboard.press('Control+z')
  await node('源码中的改动').waitFor()
  await unchanged('undo continuous entry')

  // Search inside a folded branch, panned beyond the right edge. Revealing
  // the match must leave another collapsed branch alone and keep the zoom.
  const circle = label => svg.locator('g.markmap-node').filter({ hasText: label }).locator('circle')
  await circle('图片').dispatchEvent('click')
  await node('末尾').waitFor({ state: 'detached' })
  await other.locator('circle').dispatchEvent('click')
  await node(english).waitFor({ state: 'detached' })
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + box.width - 100, y, { steps: 10 })
  await page.mouse.up()
  await page.keyboard.press('Control+f')
  const search = page.locator('#mm-map-query:focus')
  await search.fill('longunbroken')
  await node(english).waitFor()
  await page.waitForTimeout(600)
  const visible = await node(english).boundingBox()
  assert.ok(visible.x >= box.x && visible.x + visible.width < box.x + box.width)
  assert.equal((await transform()).scale, pinned.scale, 'Search reset zoom')
  assert.equal(await node('末尾').count(), 0)
  assert.equal(await page.locator('.mm-find-count').textContent(), '1 / 1')
  assert.equal(await svg.locator('.mm-node-match.mm-node-selected').count(), 1)
  await search.fill('分支')
  await page.waitForTimeout(550)
  await search.press('Enter')
  assert.equal(await page.locator('.mm-find-count').textContent(), '1 / 1')
  await search.fill('主题')
  await page.waitForTimeout(500)
  await search.press('Shift+Enter')
  assert.equal(await title.inputValue(), '跨越父主题的下一级内容')
  await search.press('F2')
  await editing.waitFor()
  assert.ok(await editing.evaluate(el => el.selectionEnd === el.value.length && el.selectionStart === 0))
  await editing.press('Escape')
  await page.locator('.mm-map-stage:focus').waitFor()
  assert.equal(await svg.locator('.mm-node-match').count(), 0)
  await page.locator('.mm-outline-item').filter({ hasText: '末尾' }).click()
  await node('末尾').waitFor()
  await page.waitForTimeout(400)
  assert.equal((await transform()).scale, pinned.scale, 'Outline reset zoom')

  // In narrow panels the quote button used to push the canvas down a row.
  for (const width of [375, 560, 620]) {
    await page.setViewportSize({ width, height: 900 })
    const top = (await svg.boundingBox()).y
    await page.locator('.mm-outline-item').filter({ hasText: '源码中的改动' }).click()
    await page.locator('.mm-quote-chat-btn').waitFor()
    assert.equal((await svg.boundingBox()).y, top, 'Toolbar moved canvas at width ' + width)
    await page.locator('.mm-map-stage:focus').waitFor()
    await page.keyboard.press('Escape')
    await page.locator('.mm-quote-chat-btn').waitFor({ state: 'detached' })
  }
  await page.getByRole('button', { name: '适应画布', exact: true }).click()
  await page.waitForTimeout(450)
  assert.notDeepEqual(await transform(), pinned, 'Explicit fit should still work')
  await page.setViewportSize({ width: 1480, height: 880 })
  await page.getByRole('tab', { name: /纯文本/ }).click()
  const tasks = '# 本周计划\n- [ ] 验证修改\n- [x] 保留原来的勾选\n'
  await source.fill(tasks)
  await page.getByRole('tab', { name: /脑图/ }).click()
  const task = node('验证修改').locator('svg.mm-task-icon')
  await task.waitFor()
  await page.getByRole('button', { name: '适应画布', exact: true }).click()
  await page.waitForTimeout(480)
  const before = await transform()
  await task.click()
  await page.locator('.mm-map-stage:focus').waitFor()
  await node('验证修改').locator('svg[aria-checked="true"]').waitFor()
  assert.equal(await title.inputValue(), '验证修改')
  await page.keyboard.press('Space')
  await node('验证修改').locator('svg[aria-checked="false"]').waitFor()
  assert.deepEqual(await transform(), before, 'Checkbox changed viewport')
  await page.getByRole('tab', { name: /纯文本/ }).click()
  assert.equal(await source.inputValue(), tasks)
  assert.deepEqual(errors, [])
  console.log('Layout smoke passed: viewport, images, wrapping, keyboard edits, folds, search, history, narrow panels and tasks.')
} finally {
  await browser?.close()
  host?.server.close()
  assert.equal(dirname(directory), repo)
  await rm(directory, { recursive: true, maxRetries: 3 })
}
