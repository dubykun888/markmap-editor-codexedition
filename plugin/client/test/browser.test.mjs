import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { A, B, file, mount } from './page-harness.mjs';
import { buildTemplateContent } from '../src/templates.ts';

const code = buildSync({
  absWorkingDir: import.meta.dirname,
  entryPoints: ['../src/browser.ts'],
  bundle: true, write: false, format: 'cjs', platform: 'node',
}).outputFiles[0].text;
const module = {};
new Function('module', code)(module);
const { defaultLanguage, readLaunchUrl } = module.exports;

test('meeting and starter templates follow the selected language and preserve the file stem', () => {
  for (const template of ['meeting', 'starter']) {
    const english = buildTemplateContent(template, 'notes/Review.md', 'en');
    const chinese = buildTemplateContent(template, 'notes/Review.md', 'zh');
    assert.match(english, /^# Review\n/);
    assert.match(chinese, /^# Review\n/);
    assert.match(english, /- \[ \] [A-Za-z]+/);
    assert.match(chinese, /- \[ \] [\u4e00-\u9fa5]+/);
  }
  assert.equal(buildTemplateContent('blank', 'Blank.md', 'en'), '');
});

test('launch options decode once and accept only supported modes and languages', () => {
  const url = new URL('http://127.0.0.1:48300/token/?lang=zh&mode=markdown');
  for (const path of [A, '/笔记/100%20 #1+2.md', 'D:\\ideas\\方案 & 会议.mkd']) {
    url.searchParams.set('file', path);
    assert.deepEqual(readLaunchUrl(url), { file: path, mode: 'markdown', lang: 'zh' });
  }
  url.search = '?lang=other&mode=preview&file=';
  assert.deepEqual(readLaunchUrl(url), { file: undefined, mode: undefined, lang: undefined });
  assert.equal(defaultLanguage('en-US'), 'en');
  assert.equal(defaultLanguage('zh-CN'), 'zh');
});

test('new tabs open on Home, using only the previous mode', async t => {
  const ui = await mount(t, null, 'markdown');
  assert.ok(ui.find('WelcomeView'));
  assert.equal(ui.requests.length, 0);
  assert.equal(ui.top().mode, 'markdown');
  assert.equal(readLaunchUrl(ui.window.location).file, undefined);
});

test('a deep link opens its file and overrides the previous mode', async t => {
  const ui = await mount(t, null, 'text', undefined, { initialFile: A, initialMode: 'mindmap' });
  await ui.take('open', A).ok(file(A, '# Root'));
  assert.equal(ui.find('MindmapPane').draft, '# Root');
  assert.equal(ui.document.title, 'A.md · Markmap');
  ui.shortcut('2');
  assert.ok(ui.find('MarkdownPane'));
  assert.deepEqual(readLaunchUrl(ui.window.location), { file: A, mode: 'markdown', lang: 'en' });
  assert.equal(ui.window.location.pathname, '/session/');
});

test('the tab address follows successful opens and creates, never a failed open', async t => {
  const ui = await mount(t);
  await ui.open(B).fail('NOT_FOUND');
  assert.equal(ui.top().doc.path, A);
  assert.equal(readLaunchUrl(ui.window.location).file, A);
  await ui.open(B).ok(file(B, '# B'));
  assert.equal(ui.top().doc.path, B);
  assert.equal(readLaunchUrl(ui.window.location).file, B);
  ui.top().onNewModal();
  ui.find('NewFileModal').onCreated(file('C.md', '# C'));
  assert.equal(ui.top().doc.path, 'C.md');
  assert.equal(readLaunchUrl(ui.window.location).file, 'C.md');
});

test('leaving an unsaved file keeps its URL and unload guard until discard', async t => {
  const ui = await mount(t);
  const unload = () => ui.window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  ui.edit('pending work');
  ui.top().onGoWelcome();
  assert.ok(ui.find('UnsavedDialog'));
  assert.equal(unload(), false);
  assert.equal(ui.document.title, '• A.md · Markmap');
  assert.equal(readLaunchUrl(ui.window.location).file, A);
  ui.find('UnsavedDialog').onCancel();
  ui.top().onGoWelcome();
  ui.find('UnsavedDialog').onDiscard();
  assert.ok(ui.find('WelcomeView'));
  assert.equal(unload(), true);
  assert.equal(readLaunchUrl(ui.window.location).file, undefined);
});

test('the requested sample opens from the session root and is reloadable', async t => {
  const ui = await mount(t, null);
  ui.find('WelcomeView').onOpenSample();
  const sample = file('D:\\samples\\welcome.md', '# Welcome');
  await ui.take('list').ok({ files: [file(B, '# B'), sample] });
  await ui.take('open', sample.path).ok(sample);
  assert.equal(ui.top().doc.path, sample.path);
  assert.equal(readLaunchUrl(ui.window.location).file, sample.path);
});

test('Alt + number changes modes when browser tab shortcuts are reserved', async t => {
  const ui = await mount(t);
  ui.edit('preserve my draft');
  const alt = (code, key, ctrlKey = false) => ui.window.dispatchEvent(
    Object.assign(new Event('keydown', { cancelable: true }), { altKey: true, code, key, ctrlKey })
  );
  assert.equal(alt('Digit2', '@'), false);
  assert.equal(ui.find('MarkdownPane').draft, 'preserve my draft');
  assert.equal(alt('Digit1', '1', true), true);
  assert.equal(ui.top().mode, 'markdown');
  assert.equal(alt('Digit3', '3'), false);
  assert.equal(ui.find('MindmapPane').draft, 'preserve my draft');
});

test('a file-only workspace remains visible for opens but cannot be a new-file destination', async t => {
  const restricted = { id: 'notes', kind: 'workspace', path: 'D:\\notes', canCreate: false };
  const samples = { id: 'samples', kind: 'samples', path: 'D:\\samples' };
  const ui = await mount(t, null, 'text', undefined, {}, [restricted, samples]);
  ui.top().onOpenModal();
  assert.equal(ui.find('OpenFileModal').roots.length, 2);
  ui.find('OpenFileModal').onClose();
  ui.top().onNewModal();
  const destinations = ui.find('NewFileModal').roots;
  assert.equal(destinations.length, 1);
  assert.equal(destinations[0].path, samples.path);
  const locked = await mount(t, null, 'text', undefined, {}, [restricted]);
  assert.equal(locked.top().canCreate, false);
});

test('only Windows paths are deduplicated case-insensitively', async t => {
  const ui = await mount(t, file('/notes/A.md', '# first'));
  await ui.open('/notes/a.md').ok(file('/notes/a.md', '# second'));
  assert.equal(ui.find('PlainTextPane').draft, '# second');
  await ui.open(A).ok(file(A, '# first'));
  ui.top().onOpenModal();
  ui.find('OpenFileModal').onSelectPath('D:/notes/a.md');
  assert.equal(ui.requests.length, 0);
  assert.equal(ui.top().doc.path, A);
});
