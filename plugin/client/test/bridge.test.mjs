import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import vm from 'node:vm';
import { buildSync } from 'esbuild';

const bridge = new vm.Script(buildSync({
  absWorkingDir: import.meta.dirname,
  entryPoints: ['../src/bridge.ts'],
  bundle: true, write: false, format: 'cjs',
}).outputFiles[0].text);

const host = 'https://host.test';
const launch = { session: 'token', file: '/workspace/工作.md', lang: 'zh', mode: 'mindmap' };
const messageCapability = { experimental: { 'openai/message': {} } };

function mount(embedded = true) {
  const sent = [], images = [];
  const parent = {
    postMessage(data, target) {
      assert.equal(data.jsonrpc, '2.0');
      assert.equal(target, data.method === 'ui/initialize' ? '*' : host);
      sent.push(structuredClone(data));
    },
  };
  const window = Object.assign(new EventTarget(), { parent });
  const document = {
    documentElement: { hasAttribute: name => embedded && name === 'data-mcp-app' },
    body: { querySelectorAll: () => images.filter(img => img.isConnected) },
  };
  const module = {};
  let notify;
  bridge.runInNewContext({
    module, document, window, AbortController, DOMException, URL, Blob, atob,
    setTimeout, clearTimeout,
    MutationObserver: class {
      constructor(callback) { notify = callback; }
      observe(node) { assert.equal(node, document.body); }
      disconnect() { notify = undefined; }
    },
  });
  const app = module.exports;
  function send(data, source = parent, origin = host) {
    window.dispatchEvent(Object.assign(new Event('message'), {
      source, origin, data: { jsonrpc: '2.0', ...data },
    }));
  }
  async function start(markmap = launch, hostCapabilities = {}) {
    const ready = app.connectApp();
    const init = sent.shift();
    assert.equal(init.method, 'ui/initialize');
    send({ id: init.id, result: { hostCapabilities: messageCapability } }, {});
    send({ id: init.id, result: { hostCapabilities } });
    await tick();
    const ack = sent.shift();
    assert.equal(ack.method, 'ui/notifications/initialized');
    assert.ok(!('id' in ack));
    send({ method: 'ui/notifications/tool-result', params: { _meta: { markmap } } });
    return ready;
  }
  return { app, sent, send, start, images, refresh: () => notify() };
}

test('browser mode never posts to a parent or offers draft messaging', async () => {
  const { app, sent } = mount(false);
  assert.equal(app.isApp, false);
  assert.equal(app.canQuote(), false);
  assert.equal(await app.quoteDraft('hello'), false);
  await assert.rejects(app.connectApp(), /host/);
  assert.deepEqual(sent, []);
});

test('MCP launch binds one session, pins the parent origin and preserves RPC errors', async () => {
  const { app, sent, send, start } = mount();
  const params = await start(launch, { message: { text: {} } });
  assert.deepEqual({ ...params }, { file: launch.file, mode: 'mindmap', lang: 'zh' });
  assert.equal(await app.quoteDraft('no extension'), false);
  send({ method: 'ui/notifications/tool-result', params: { _meta: { markmap: { session: 'other' } } } });
  const pending = app.appRpc('open', { path: launch.file });
  const call = sent.shift();
  assert.equal(call.method, 'tools/call');
  assert.deepEqual(call.params, {
    name: 'markmap_rpc',
    arguments: { session: 'token', method: 'open', params: { path: launch.file } },
  });
  send({ id: call.id, result: { structuredContent: { ok: true } } }, undefined, 'https://other.test');
  const failure = { ok: false, error: { code: 'NOT_FOUND' } };
  send({ id: call.id, result: { isError: true, structuredContent: failure } });
  assert.deepEqual(await pending, failure);
});

test('file entry asks the host to bind its own resource without passing a path', async () => {
  const { start, sent, send } = mount();
  const ready = start({ fileEntry: true });
  await tick();
  const bind = sent.shift();
  assert.deepEqual(bind.params, { name: 'markmap_bind', arguments: {} });
  send({ id: bind.id, result: { _meta: { markmap: launch } } });
  assert.equal((await ready).file, launch.file);
});

test('missing session rejects launch and a fresh handshake can retry', async () => {
  const { start, app } = mount();
  await assert.rejects(start({}, messageCapability), /session/);
  assert.equal(app.canQuote(), false);
  assert.equal((await start()).file, launch.file);
});

test('quote is a titled attachment in the active draft, never an immediate send', async () => {
  const { app, start, sent, send } = mount();
  await start(launch, messageCapability);
  assert.equal(app.canQuote(), true);
  const quote = app.quoteDraft('## 分支');
  const call = sent.shift();
  assert.equal(call.method, 'ui/message');
  assert.deepEqual(call.params, {
    role: 'user',
    content: [{ type: 'text', text: '## 分支', _meta: { 'openai/title': 'Markmap' } }],
    _meta: { 'openai/message': { target: 'active', send: false } },
  });
  send({ id: call.id, result: {} });
  assert.equal(await quote, true);
  const retry = app.quoteDraft('## 分支');
  send({ id: sent.shift().id, error: { code: -32601, message: 'unsupported' } });
  assert.equal(await retry, false);
  assert.deepEqual(sent, []);
});

test('abort ignores late replies and teardown releases outstanding requests', async () => {
  const { app, start, sent, send } = mount();
  await start(launch, messageCapability);
  const controller = new AbortController();
  const first = app.appRpc('open', {}, controller.signal);
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  await assert.rejects(app.appRpc('open', {}, controller.signal), { name: 'AbortError' });
  send({ id: sent.shift().id, result: { structuredContent: { ok: true } } });
  const second = app.appRpc('list', {});
  sent.shift();
  send({ method: 'ui/resource-teardown', id: 42 });
  await assert.rejects(second, /disconnected/);
  assert.deepEqual(sent, [{ id: 42, jsonrpc: '2.0', result: {} }]);
  assert.equal(app.canQuote(), false);
  await assert.rejects(app.appRpc('list', {}), /session/);
});

test('local images use session RPC and release their blob on removal', async () => {
  const { app, start, sent, send, images, refresh } = mount();
  await start();
  app.observeImages();
  const path = 'D:\\文档\\示意图 #1.svg';
  const img = {
    isConnected: true,
    src: 'markmap-local:/api/file?path=' + encodeURIComponent(path),
    getAttribute(key) { return this[key]; },
  };
  images.push(img, { ...img, src: 'https://example.com/remote.png' });
  refresh();
  refresh();
  const call = sent.shift();
  assert.deepEqual(call.params.arguments, { method: 'image', session: 'token', params: { path } });
  const result = { mimeType: 'image/svg+xml', data: btoa('<svg/>') };
  send({ id: call.id, result: { structuredContent: { ok: true, result } } });
  await tick();
  assert.match(img.src, /^blob:/);
  assert.equal(await app.localImage(img).blob.text(), '<svg/>');
  const response = await fetch(img.src);
  assert.equal(response.headers.get('content-type'), result.mimeType);
  assert.equal(await response.text(), '<svg/>');
  img.isConnected = false;
  refresh();
  assert.equal(app.localImage(img), undefined);
  await assert.rejects(fetch(img.src));
  assert.deepEqual(sent, []);
});
