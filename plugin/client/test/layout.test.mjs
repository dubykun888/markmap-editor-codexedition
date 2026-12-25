import assert from 'node:assert/strict';
import test from 'node:test';
import { A, B, file, mount } from './page-harness.mjs';

const source = '# Root\n\n## Alpha\n\n### Detail\n\n## Beta\n\n### More';

test('alignment defaults to compact and persists independently of the document and history', async t => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? (key.endsWith('.mode.v1') ? 'mindmap' : null),
    setItem: (key, value) => values.set(key, value),
  };
  const ui = await mount(t, file(A, source), 'mindmap', storage);
  const align = () => ui.find('map.align');
  assert.equal(align()['aria-pressed'], false);
  const original = ui.renderer.root;
  align().onClick();
  assert.equal(align()['aria-pressed'], true);
  assert.equal(ui.renderer.root, original);
  assert.equal(ui.find('MindmapPane').draft, source);
  assert.equal(ui.top().isDirty, false);
  assert.equal(ui.top().canUndo, false);
  const reopened = await mount(t, file(B, source), 'mindmap', storage);
  assert.equal(reopened.find('map.align')['aria-pressed'], true);
  reopened.find('map.align').onClick();
  const again = await mount(t, file(A, source), 'mindmap', storage);
  assert.equal(again.find('map.align')['aria-pressed'], false);
});

test('returning to the same map restores the D3 transform, opening a new file starts fresh', async t => {
  const ui = await mount(t, file(A, source), 'mindmap');
  assert.ok(ui.find('MindmapPane'));
  const transform = { x: -193, y: 280, k: 2.34 };
  ui.renderer.zoom.listener({ transform });
  ui.top().onModeChange('text');
  ui.edit(source.replace('Detail', 'Revised'));
  ui.top().onModeChange('mindmap');
  assert.match(ui.find('MindmapPane').draft, /Revised/);
  assert.equal(ui.renderer.restored, transform);
  ui.shortcut('z');
  assert.equal(ui.top().isDirty, false);
  ui.renderer.restored = undefined;
  await ui.open(B).ok(file(B, '# Other'));
  assert.equal(ui.find('MindmapPane').view.transform, undefined);
  assert.equal(ui.renderer.restored, undefined);
});

test('adding a child reveals it and preserves the fold of a sibling with shifted line numbers', async t => {
  const ui = await mount(t, file(A, source), 'mindmap');
  assert.ok(ui.find('MindmapPane'));
  for (const branch of ui.renderer.root.children) branch.payload.fold = 1;
  ui.find('Alpha').onClick();
  ui.find('map.addChild').onClick();
  assert.match(ui.find('MindmapPane').draft, /map\.newChildDefault/);
  const [alpha, beta] = ui.renderer.root.children;
  assert.ok(!alpha.payload.fold);
  assert.equal(beta.payload.fold, 1);
  ui.find('map.align').onClick();
  assert.equal(ui.find('map.align')['aria-pressed'], true);
  assert.equal(ui.renderer.root.children[1].payload.fold, 1);
});

test('new branches with duplicate titles do not inherit ambiguous folds', async t => {
  const ui = await mount(t, file(A, source), 'mindmap');
  assert.ok(ui.find('MindmapPane'));
  ui.renderer.root.children[0].payload.fold = 1;
  ui.top().onModeChange('text');
  ui.edit(source.replace('Beta', 'Alpha'));
  ui.top().onModeChange('mindmap');
  assert.ok(ui.find('MindmapPane'));
  assert.equal(ui.renderer.root.children.length, 2);
  assert.ok(ui.renderer.root.children.every(node => !node.payload.fold));
});
