import assert from 'node:assert/strict';
import test from 'node:test';
import { A, file, mount } from './page-harness.mjs';

const mixed = '# Root\n\n## Start\n\n## A\n\nB\n---\n\n### Keep\n\n## End';

for (const action of ['promote', 'demote', 'addChild', 'addSibling', 'moveDown', 'moveUp']) {
  // Moving End up crosses the ambiguous branch on the other side of the swap.
  const target = action === 'moveUp' ? 'End' : 'A';
  test('UI-12 ' + action + ' on ' + target + ' preserves the separate Setext branch', async t => {
    const ui = await mount(t, file(A, mixed, 'r0'), 'mindmap');
    ui.find(target).onClick();
    assert.equal(ui.renderer.root.children[2].children[0].content, 'Keep');
    ui.find('map.' + action).onClick();
    assert.equal(ui.find('MindmapPane').draft, mixed);
    assert.equal(ui.find('mm-node-title-input').value, target);
    assert.equal(ui.top().isDirty, false);
    assert.equal(ui.top().canUndo, false);
    ui.shortcut('s');
    const save = ui.take('save', A);
    assert.equal(save.params.text, mixed);
    await save.ok(file(A, mixed, 'r0'));
  });
}

test('UI-12 moving ordinary list items preserves nested children and supports undo', async t => {
  const source = '- A\n  - Nested\n- B';
  const ui = await mount(t, file(A, source), 'mindmap');
  ui.find('B').onClick();
  ui.find('map.moveUp').onClick();
  assert.equal(ui.find('MindmapPane').draft, '- B\n- A\n  - Nested');
  ui.top().onUndo();
  assert.equal(ui.find('MindmapPane').draft, source);
});
