import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { A, B, file, mount } from './page-harness.mjs';

test('UI-10 a rendered Setext sibling blocks branch deletion before confirmation', async t => {
  const source = '# Root\n\n## A\n### child\n\nB\n---\n\n## End';
  const ui = await mount(t, file(A, source), 'mindmap');
  ui.find('A').onClick();
  ui.find('map.delete').onClick();
  assert.equal(ui.find('DeleteNodeDialog'), undefined);
  assert.equal(ui.find('MindmapPane').draft, source);
  assert.equal(ui.top().canUndo, false);
  // Unrelated branches are still editable.
  ui.find('End').onClick();
  ui.find('map.delete').onClick();
  assert.ok(ui.find('MindmapPane').draft.includes('B\n---'));
  assert.ok(!ui.find('MindmapPane').draft.includes('## End'));
});

test('UI-10 a list wrapper sharing a line with its first item is not an extra topic', async t => {
  const ui = await mount(t, file(A, '- A\n  - X\n  - Y\n- Z'), 'mindmap');
  ui.find('A').onClick();
  ui.find('map.delete').onClick();
  ui.find('DeleteNodeDialog').onConfirm();
  assert.equal(ui.find('MindmapPane').draft, '- Z');
});

test('UI-05 late copies survive unmount, reload and individual dismissal without storing text', async t => {
  const values = new Map([['codex.markmap.mode.v1', 'text']]);
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  const ui = await mount(t, file(A, 'private draft'), 'text', storage);
  ui.shortcut('s');
  const first = ui.take('save', A);
  await ui.open(B).ok(file(B, 'another draft'));
  await first.fail('CONFLICT', { current: file(A, 'private conflict'), recoveryFile: '.first.bak' });
  assert.equal(ui.find('conflict.forceSave'), undefined);
  assert.equal(ui.find('RecoveryNotice'), undefined);
  await ui.poll().ok({ path: B, exists: true, revision: 'changed' });
  await ui.take('open', B).ok(file(B, 'updated'));
  ui.shortcut('s');
  const second = ui.take('save', B);
  ui.top().onGoWelcome();
  ui.unmount();
  await second.fail('IO_ERROR', { recoveryFile: '.second.bak' });
  assert.doesNotMatch(JSON.stringify([...values]), /private|another draft|updated/);

  const home = await mount(t, null, 'text', storage);
  assert.equal(home.find('RecoveryNotice').copies.length, 2);
  assert.equal(home.find('RecoveryFile').entry.source, B);
  await home.find('recovery.copy').onClick();
  assert.deepEqual(home.clipboard, ['D:\\notes\\.second.bak']);
  home.find('action.close').onClick();
  home.unmount();
  const reopened = await mount(t, null, 'text', storage);
  assert.equal(reopened.find('RecoveryNotice').copies.length, 1);
  assert.equal(reopened.find('RecoveryFile').entry.source, A);
  assert.equal(reopened.find('recovery.path').children, 'D:\\notes\\.first.bak');
  reopened.find('action.close').onClick();
  assert.equal(reopened.find('RecoveryNotice'), undefined);
  assert.ok(!values.has('codex.markmap.recoveries.v1'));
});

test('UI-11 a bad selector offers source editing and undo restores the map', async t => {
  const source = '---\nmarkmap:\n  htmlParser:\n    selector: h1,h2\n---\n# Root\n## Topic';
  const ui = await mount(t, file(A, source));
  const broken = source.replace('h1,h2', 'h1,h2,');
  ui.edit(broken);
  ui.shortcut('3');
  ui.find('map.editSource').onClick();
  assert.equal(ui.find('PlainTextPane').draft, broken);
  ui.shortcut('3');
  assert.equal(ui.top().canUndo, true);
  ui.top().onUndo();
  assert.equal(ui.find('MindmapPane').draft, source);
  assert.equal(ui.find('map.editSource'), undefined);
  assert.equal(ui.renderer.root.children[0].content, 'Topic');
  assert.equal(ui.top().canRedo, true);
});

function rename(ui, value) {
  const title = ui.find('mm-node-title-input');
  title.onChange({ target: { value } });
  title.onBlur();
  ui.top();
}

test('UI-11 rejected rendering releases the old canvas and selection, keeping the draft', async t => {
  const ui = await mount(t, file(A, '# Root'), 'mindmap');
  ui.find('Root').onClick();
  let destroys = 0;
  ui.renderer.destroy = () => { destroys++; };
  ui.renderer.setData = async () => { throw new Error('paint failed'); };
  rename(ui, 'Updated');
  await setImmediate();
  assert.ok(ui.find('map.editSource'));
  assert.equal(destroys, 1);
  assert.equal(ui.find('mm-node-title-input'), undefined);
  assert.equal(ui.find('map.delete'), undefined);
  assert.equal(ui.top().canUndo, true);
  ui.shortcut('1');
  assert.equal(ui.find('PlainTextPane').draft, '# Updated');
});

test('UI-11 a late failure cannot erase a newer successful render', async t => {
  const ui = await mount(t, file(A, '# Root'), 'mindmap');
  ui.find('Root').onClick();
  const original = ui.renderer.setData;
  const paint = Promise.withResolvers();
  ui.renderer.setData = () => paint.promise;
  rename(ui, 'First');
  ui.renderer.setData = original;
  rename(ui, 'Second');
  paint.reject(new Error('old render'));
  await setImmediate();
  assert.equal(ui.find('map.editSource'), undefined);
  assert.equal(ui.renderer.root.content, 'Second');
  assert.equal(ui.find('mm-node-title-input').value, 'Second');
});

test('UI-11 a paint failure during a rename preserves the pending input and mode switch', async t => {
  const ui = await mount(t, file(A, '# Root'), 'mindmap');
  ui.find('Root').onClick();
  const paint = Promise.withResolvers();
  ui.renderer.setData = () => paint.promise;
  rename(ui, 'First');
  ui.find('mm-node-title-input').onChange({ target: { value: 'Second' } });
  paint.reject(new Error('paint failed'));
  await setImmediate();
  assert.equal(ui.find('mm-node-title-input').value, 'Second');
  assert.equal(ui.find('map.delete'), undefined);
  ui.shortcut('1');
  assert.equal(ui.find('PlainTextPane').draft, '# Second');
  ui.top().onUndo();
  assert.equal(ui.find('PlainTextPane').draft, '# First');
});
