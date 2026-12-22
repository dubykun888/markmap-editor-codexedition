import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join, resolve, dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { client } from './mcp-client.mjs'

const repo = resolve(import.meta.dirname, '..')
const plugin = process.env.TEST_PLUGIN_ROOT || join(repo, 'plugin')

async function setup(t) {
  const dir = await mkdtemp(join(repo, '.test-plugin-'))
  t.after(async () => {
    assert.equal(dirname(dir), repo)
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  const workspace = join(await realpath(dir), '项目 notes')
  const data = join(dir, 'user')
  await mkdir(workspace)
  const file = join(workspace, '第 1 章 & 2.md')
  await writeFile(file, '# Task\r\n\r\n- [ ] First\r\n')
  const server = client(data, [{ uri: pathToFileURL(workspace).href }])
  t.after(server.close)
  const info = await server.initialize()
  return { ...server, data, workspace, file, info }
}

test('Codex marketplace, plugin and packaged license agree', async () => {
  const json = async location => JSON.parse(await readFile(location, 'utf8'))
  const [entry] = (await json(join(repo, '.agents/plugins/marketplace.json'))).plugins
  const manifest = await json(join(plugin, 'plugin.json'))
  assert.equal(entry.name, manifest.name)
  assert.equal(manifest.license, 'LicenseRef-MITNC-1.0')
  assert.equal(manifest.version, (await json(join(repo, 'package.json'))).version)
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
    assert.deepEqual(await readFile(join(plugin, file)), await readFile(join(repo, file)))
  }
  assert.equal((await json(join(plugin, 'mcp.json'))).mcpServers.markmap.command, 'node')
  assert.match(await readFile(join(plugin, 'skills/markmap-editor/SKILL.md'), 'utf8'), /open_markmap/)
})

test('MCP discovers side panel and Markdown handler with a self-contained UI resource', async t => {
  const { request, info } = await setup(t)
  assert.equal(info.serverInfo.name, 'markmap-editor')
  const { tools } = await request('tools/list')
  const [open, file, bind, rpc] = tools
  assert.equal(open._meta['openai/ui'].entrypoints[0].type, 'thread')
  assert.deepEqual(file._meta['openai/ui'].entrypoints[0].extensions, ['.md', '.markdown', '.mdown', '.mkd'])
  for (const tool of [bind, rpc]) assert.deepEqual(tool._meta.ui.visibility, ['app'])
  const { resources: [resource] } = await request('resources/list')
  assert.equal(resource.uri, open._meta.ui.resourceUri)
  const { contents: [app] } = await request('resources/read', { uri: resource.uri })
  assert.equal(app.mimeType, 'text/html;profile=mcp-app')
  assert.match(app.text, /data-mcp-app/)
  assert.equal(app.text.match(/<\/script>/gi).length, 1)
  await assert.rejects(request('resources/read', { uri: 'file:///forbidden' }), /not found/)
})

function api(call, tab) {
  const session = tab._meta.markmap.session
  assert.equal(typeof session, 'string')
  assert.ok(!JSON.stringify(tab.content).includes(session))
  return async (method, params = {}) => (await call('markmap_rpc', { session, method, params })).structuredContent
}

test('MCP workspace: browserless read, create, optimistic save, external conflict and scope checks', async t => {
  const { call, workspace, file, data } = await setup(t)
  const tab = await call('open_markmap', { file, lang: 'zh', mode: 'markdown' })
  assert.equal(tab._meta.markmap.file, file)
  const rpc = api(call, tab)
  const boot = (await rpc('bootstrap')).result
  assert.equal(boot.roots[0].path, workspace)
  const original = (await rpc('open', { path: file })).result
  assert.match(original.text, /\r\n/)
  const edit = { path: file, expectedRevision: original.revision, text: '# Edited' }
  assert.equal((await rpc('save', edit)).ok, true)
  assert.equal(await readFile(file, 'utf8'), edit.text)
  assert.equal((await rpc('save', edit)).error.code, 'CONFLICT')
  const newDoc = { root: workspace, relativePath: 'sub/new.markdown', text: '# Map' }
  assert.equal((await rpc('create', newDoc)).ok, true)
  assert.equal((await rpc('create', newDoc)).error.code, 'ALREADY_EXISTS')
  assert.equal((await rpc('open', { path: join(data, 'secret.md') })).error.code, 'FORBIDDEN')
  const unknown = await call('markmap_rpc', { session: 'wrong', method: 'bootstrap', params: {} })
  assert.equal(unknown.structuredContent.error.code, 'FORBIDDEN')
  assert.equal((await call('open_markmap', { workspace, file: '../secret.md' })).isError, true)
})

test('MCP file viewer trusts only host path metadata and never grants neighboring documents', async t => {
  const { call, workspace, file } = await setup(t)
  const neighbor = join(workspace, 'other.md')
  await writeFile(neighbor, '# Other')
  const first = await call('markmap_file', { file: { name: neighbor, resourceUri: 'host-resource://sample' } })
  assert.deepEqual(first._meta.markmap, { fileEntry: true })
  assert.equal((await call('markmap_bind', { path: neighbor })).isError, true)
  const bound = await call('markmap_bind', {}, { 'openai/resource': { path: file } })
  const rpc = api(call, bound)
  assert.equal((await rpc('bootstrap')).result.roots[0].canCreate, false)
  assert.equal((await rpc('open', { path: file })).ok, true)
  assert.deepEqual((await rpc('list', { root: workspace })).result.files.map(f => f.path), [file])
  assert.equal((await rpc('open', { path: neighbor })).error.code, 'FORBIDDEN')
  assert.equal((await rpc('create', { root: workspace, relativePath: 'new.md', text: '' })).error.code, 'FORBIDDEN')
  assert.equal((await rpc('save', { path: neighbor, force: true, expectedRevision: null, text: '' })).error.code, 'FORBIDDEN')
  assert.equal(await readFile(neighbor, 'utf8'), '# Other')
})

test('editable samples survive new sessions and include local images', async t => {
  const { call, data } = await setup(t)
  const tab = await call('open_markmap', { sample: 'image-atlas' })
  const rpc = api(call, tab)
  const file = tab._meta.markmap.file
  assert.equal(file, join(data, 'samples/image-atlas.md'))
  const image = (await rpc('image', { path: join(dirname(file), 'assets/atlas-badge.svg') })).result
  assert.equal(image.mimeType, 'image/svg+xml')
  assert.match(Buffer.from(image.data, 'base64').toString(), /<svg/)
  await writeFile(file, '# My edits')
  await call('open_markmap', { sample: 'image-atlas' })
  assert.equal(await readFile(file, 'utf8'), '# My edits')
})

test('CLI fallback produces a working, encoded deep link without invoking a browser', async t => {
  const { data, workspace, file } = await setup(t)
  const child = spawn(process.execPath, [join(plugin, 'scripts/markmap.mjs'),
    '--root', workspace, '--file', file, '--lang', 'zh', '--mode', 'mindmap', '--port', '0'], {
    cwd: plugin, windowsHide: true, env: { ...process.env, PLUGIN_DATA: data }, stdio: ['ignore', 'pipe', 'inherit']
  })
  t.after(() => child.kill())
  const lines = createInterface({ input: child.stdout })
  const { value } = await lines[Symbol.asyncIterator]().next()
  const url = new URL(value)
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.searchParams.get('file'), file)
  assert.equal(url.searchParams.get('mode'), 'mindmap')
  assert.equal((await fetch(url)).status, 200)
})
