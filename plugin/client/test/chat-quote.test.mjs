import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { A, file, mount } from './page-harness.mjs';

const quoteModule = { exports: {} };
const quoteCode = buildSync({
  absWorkingDir: import.meta.dirname,
  entryPoints: ['../src/chatQuote.ts'],
  bundle: true, write: false, format: 'cjs', platform: 'node',
}).outputFiles[0].text;
new Function('module', 'exports', quoteCode)(quoteModule, quoteModule.exports);
const { buildNodeChatQuote, MAX_CHAT_QUOTE_CHARS } = quoteModule.exports;

const t = (key, params = {}) => `${key}:${JSON.stringify(params)}`;

test('chat quote carries the selected branch source, line range and document path', () => {
  const draft = '# Root\n\n## 计划与验证\n\n- 子项一\n  - 子项二\n- 子项三\n\n## 下一节\n\n- 不应引用';
  const node = { line: 2, endLine: 6, label: '计划与验证', rawLabel: '计划与验证' };
  const text = buildNodeChatQuote(draft, node, 'D:\\work\\note.md', t);
  assert.match(text, /chat\.quoteHeader/);
  assert.match(text, /计划与验证/);
  assert.match(text, /note\.md/);
  assert.match(text, /"start":3,"end":7/);
  assert.match(text, /chat\.quoteSource/);
  assert.match(text, /D:\\\\work\\\\note\.md/);
  assert.ok(text.includes('## 计划与验证'));
  assert.ok(text.includes('- 子项一\n  - 子项二\n- 子项三'));
  assert.equal(text.includes('下一节'), false);
  assert.equal(text.includes('chat.quoteTruncated'), false);
});

test('chat quote clips very large branches and says the file still has the full source', () => {
  const draft = '# Huge\n\n' + 'x'.repeat(MAX_CHAT_QUOTE_CHARS + 100);
  const text = buildNodeChatQuote(draft, { line: 0, endLine: 2, label: 'Huge', rawLabel: 'Huge' }, 'C:\\notes\\huge.md', t);
  assert.match(text, /chat\.quoteTruncated/);
  assert.equal(text.includes('x'.repeat(MAX_CHAT_QUOTE_CHARS + 1)), false);
});

test('the browser copies only the selected branch without changing the draft', async t => {
  const source = '# Root\n\n## A\n\n- one\n  - two\n\n## B';
  const ui = await mount(t, file(A, source, 'r0'), 'mindmap');
  assert.equal(ui.find('chat.copyButtonTitle'), undefined, 'no quote button before a node is selected');
  ui.find('A').onClick();
  const button = ui.find('chat.copyButtonTitle');
  assert.ok(button?.onClick, 'the selected topic exposes the quote action in the map HUD');
  await button.onClick();
  const sent = ui.clipboard;
  assert.equal(sent.length, 1);
  assert.ok(sent[0].includes('## A'));
  assert.ok(sent[0].includes('- one\n  - two'));
  assert.equal(sent[0].includes('## B'), false);
  assert.match(sent[0], /chat\.quoteHeader/);
  assert.equal(ui.find('MindmapPane').draft, source);
  assert.equal(ui.top().isDirty, false);
});

test('a denied clipboard write falls back to a manually selectable quote', async t => {
  const ui = await mount(t, file(A, '# Root\n## Branch\n- Child'), 'mindmap');
  ui.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
  ui.find('Branch').onClick();
  await ui.find('chat.copyButtonTitle').onClick();
  assert.match(ui.find('QuoteDialog').text, /## Branch\n- Child/);
  ui.shortcut('s');
  assert.equal(ui.requests.length, 0);
  ui.find('QuoteDialog').onClose();
  assert.equal(ui.find('QuoteDialog'), undefined);
  assert.equal(ui.top().isDirty, false);
});
