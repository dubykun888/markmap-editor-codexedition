import assert from 'node:assert/strict';
import test from 'node:test';
import { A, B, file, mount } from './page-harness.mjs';

test('UI-01 edits during open survive, prompt again and remain undoable on cancel', async t => {
  const ui = await mount(t);
  const open = ui.open(B);
  ui.edit('new draft');
  await open.ok(file(B, '# B'));
  assert.equal(ui.top().doc.path, A);
  assert.equal(ui.find('PlainTextPane').draft, 'new draft');
  ui.find('UnsavedDialog').onCancel();
  ui.top().onUndo();
  assert.equal(ui.find('PlainTextPane').draft, '# A');
});

test('UI-01 typing then undo during open preserves redo history until confirmation', async t => {
  const ui = await mount(t);
  const open = ui.open(B);
  ui.edit('temporary');
  ui.top().onUndo();
  await open.ok(file(B, '# B'));
  assert.ok(ui.find('UnsavedDialog'));
  ui.find('UnsavedDialog').onCancel();
  ui.top().onRedo();
  assert.equal(ui.find('PlainTextPane').draft, 'temporary');
});

test('UI-01 a renewed discard reads the target again and protects later edits', async t => {
  const ui = await mount(t);
  const open = ui.open(B);
  ui.edit('first');
  await open.ok(file(B, 'stale B'));
  ui.find('UnsavedDialog').onDiscard();
  const retry = ui.take('open', B);
  ui.edit('second');
  await retry.ok(file(B, 'new B'));
  assert.equal(ui.find('PlainTextPane').draft, 'second');
  ui.find('UnsavedDialog').onDiscard();
  await ui.take('open', B).ok(file(B, 'latest B'));
  assert.equal(ui.find('PlainTextPane').draft, 'latest B');
});

test('UI-01 automatic stat detects edits before issuing a reload', async t => {
  const ui = await mount(t);
  const stat = ui.poll();
  ui.edit('local update');
  await stat.ok({ path: A, exists: true, revision: 'changed' });
  assert.equal(ui.requests.length, 0);
  assert.equal(ui.find('PlainTextPane').draft, 'local update');
  assert.equal(ui.top().status, 'external');
});

test('UI-01 stale sample list cannot start an open after a recent file wins', async t => {
  const ui = await mount(t, null);
  ui.find('WelcomeView').onOpenSample();
  const list = ui.take('list');
  ui.find('WelcomeView').onOpenPath(A);
  await ui.take('open', A).ok(file(A, '# A'));
  ui.edit('draft');
  await list.ok({ files: [file(B, '# B')] });
  assert.equal(ui.requests.length, 0);
  assert.equal(ui.find('PlainTextPane').draft, 'draft');
});

test('UI-01 typing during automatic reload keeps local changes and alerts', async t => {
  const ui = await mount(t);
  await ui.poll().ok({ path: A, exists: true, revision: 'changed' });
  const reload = ui.take('open', A);
  ui.edit('local');
  await reload.ok(file(A, 'disk'));
  assert.equal(ui.find('PlainTextPane').draft, 'local');
  assert.equal(ui.top().status, 'external');
});

test('UI-01 stat returning after a manual open cannot hijack navigation', async t => {
  const ui = await mount(t);
  const pending = ui.poll();
  const open = ui.open(B);
  await pending.ok({ path: A, exists: true, revision: 'changed' });
  assert.equal(ui.requests.length, 0);
  await open.ok(file(B, '# B'));
  assert.equal(ui.top().doc.path, B);
});

test('UI-01 a canceled create cannot open its result after a different file is loaded', async t => {
  const ui = await mount(t);
  ui.top().onNewModal();
  const modal = ui.find('NewFileModal');
  modal.onClose();
  await ui.open(B).ok(file(B, '# B'));
  modal.onCreated(file('D:\\notes\\C.md', '# C'));
  assert.equal(ui.top().doc.path, B);
});

test('UI-01 a creation after edits asks first and reopens the file after the decision', async t => {
  const ui = await mount(t);
  ui.top().onNewModal();
  const modal = ui.find('NewFileModal');
  ui.edit('work in progress');
  modal.onCreated(file(B, 'created'));
  assert.equal(ui.find('PlainTextPane').draft, 'work in progress');
  ui.find('UnsavedDialog').onDiscard();
  await ui.take('open', B).ok(file(B, 'updated externally'));
  assert.equal(ui.find('PlainTextPane').draft, 'updated externally');
});

test('UI-02 reload closes delete confirmation and invalidates its old handler', async t => {
  const original = '# Root\n## A\n### child\n## B';
  const ui = await mount(t, file(A, original), 'mindmap');
  ui.find('A').onClick();
  ui.find('map.delete').onClick();
  const stale = ui.find('DeleteNodeDialog').onConfirm;
  await ui.poll().ok({ path: A, exists: true, revision: 'changed' });
  assert.equal(ui.find('DeleteNodeDialog'), undefined);
  stale();
  assert.equal(ui.find('MindmapPane').draft, original);
  await ui.take('open', A).ok(file(A, original + '2', 'changed'));
  assert.equal(ui.find('DeleteNodeDialog'), undefined);
  stale();
  assert.equal(ui.find('MindmapPane').draft, original + '2');
  assert.equal(ui.top().doc.revision, 'changed');
  assert.equal(ui.top().isDirty, false);
});

test('UI-02 the same line ID after a revision change does not authorize deletion', async t => {
  const original = '# Root\n## A\n### child\n## B';
  const ui = await mount(t, file(A, original), 'mindmap');
  ui.top().onSave();
  const save = ui.take('save', A);
  ui.find('A').onClick();
  ui.find('map.delete').onClick();
  const stale = ui.find('DeleteNodeDialog').onConfirm;
  await save.ok(file(A, original, 'new revision'));
  stale();
  assert.equal(ui.find('DeleteNodeDialog'), undefined);
  assert.equal(ui.find('MindmapPane').draft, original);
});

test('UI-02 a current confirmation deletes only the selected branch and is undoable', async t => {
  const original = '# Root\n## A\n### child\n## B';
  const ui = await mount(t, file(A, original), 'mindmap');
  ui.find('A').onClick();
  ui.find('map.delete').onClick();
  ui.find('DeleteNodeDialog').onConfirm();
  assert.equal(ui.find('MindmapPane').draft, '# Root\n## B');
  ui.top().onUndo();
  assert.equal(ui.find('MindmapPane').draft, original);
});

for (const action of ['cancel', 'cancel and edit', 'Escape', 'backdrop', 'edit', 'continue']) {
  test(`UI-03 save and continue, then ${action}`, async t => {
    const ui = await mount(t);
    ui.edit('first');
    ui.top().onGoWelcome();
    ui.find('UnsavedDialog').onSaveAndContinue();
    const save = ui.take('save', A);
    assert.equal(save.params.text, 'first');
    if (action.includes('cancel')) ui.find('UnsavedDialog').onCancel();
    if (action === 'Escape') ui.dialog().key('Escape');
    if (action === 'backdrop') ui.dialog().clickBackdrop();
    if (action.includes('edit')) ui.edit('second');
    await save.ok(file(A, 'first'));
    if (action === 'continue') {
      assert.ok(ui.find('WelcomeView'));
    } else {
      assert.equal(ui.top().doc?.path, A);
      assert.equal(ui.find('PlainTextPane').draft, action.includes('edit') ? 'second' : 'first');
      assert.equal(ui.top().isDirty, action.includes('edit'));
    }
  });
}

test('UI-08 Tab and Shift+Tab cycle between enabled modal controls while saving', async t => {
  const ui = await mount(t);
  ui.edit('first');
  ui.top().onGoWelcome();
  ui.find('UnsavedDialog').onSaveAndContinue();
  const modal = ui.dialog();
  assert.equal(modal.controls.length, 2); // Close and cancel remain enabled.
  assert.equal(modal.active, modal.controls.at(-1));
  assert.equal(modal.key('Tab'), false);
  assert.equal(modal.active, modal.controls[0]);
  assert.equal(modal.key('Tab', true), false);
  assert.equal(modal.active, modal.controls.at(-1));
  await ui.take('save', A).ok(file(A, 'first'));
});

test('UI-03 undoing an in-flight edit back to the old baseline still guards leaving', async t => {
  const ui = await mount(t);
  ui.edit('in flight');
  ui.top().onSave();
  const save = ui.take('save', A);
  ui.top().onUndo();
  ui.top().onGoWelcome();
  assert.ok(ui.find('UnsavedDialog'));
  ui.find('UnsavedDialog').onCancel();
  await save.ok(file(A, 'in flight'));
  assert.equal(ui.top().doc.path, A);
  assert.equal(ui.find('PlainTextPane').draft, '# A');
  assert.equal(ui.top().isDirty, true);
});

test('UI-03 a successful save cannot authorize dropping edits made during the next open', async t => {
  const ui = await mount(t);
  ui.edit('saved draft');
  ui.top().onOpenModal();
  ui.find('OpenFileModal').onSelectPath(B);
  ui.find('UnsavedDialog').onSaveAndContinue();
  await ui.take('save', A).ok(file(A, 'saved draft'));
  const open = ui.take('open', B);
  ui.edit('later draft');
  await open.ok(file(B, '# B'));
  ui.find('UnsavedDialog').onCancel();
  assert.equal(ui.top().doc.baseline, 'saved draft');
  assert.equal(ui.find('PlainTextPane').draft, 'later draft');
});

test('UI-04 late conflict and recovery on A cannot contaminate B', async t => {
  const ui = await mount(t);
  ui.top().onSave();
  const save = ui.take('save', A);
  await ui.open(B).ok(file(B, '# B'));
  await save.fail('CONFLICT', { current: file(A, 'external'), recoveryFile: '.markmap-test.bak' });
  assert.equal(ui.top().doc.path, B);
  assert.equal(ui.top().status, 'saved');
  assert.equal(ui.find('conflict.forceSave'), undefined);
  assert.equal(ui.find('RecoveryNotice'), undefined);
});

test('UI-04 original save cannot move the baseline or stop a newer save after A → B → A', async t => {
  const ui = await mount(t);
  ui.top().onSave();
  const old = ui.take('save', A);
  await ui.open(B).ok(file(B, '# B'));
  await ui.open(A).ok(file(A, 'new A'));
  ui.edit('newer A');
  ui.top().onSave();
  const current = ui.take('save', A);
  await old.ok(file(A, '# A'));
  assert.equal(ui.top().doc.baseline, 'new A');
  assert.equal(ui.top().isSaving, true);
  await current.ok(file(A, 'newer A'));
  assert.equal(ui.top().status, 'saved');
});

test('UI-04 loading disk after conflict fetches the latest document', async t => {
  const ui = await mount(t);
  ui.top().onSave();
  await ui.take('save', A).fail('CONFLICT', { current: file(A, 'stale') });
  ui.find('conflict.loadDisk').onClick();
  await ui.take('open', A).ok(file(A, 'latest'));
  assert.equal(ui.find('PlainTextPane').draft, 'latest');
});

test('UI-04 a mismatched disk response cannot become the active file', async t => {
  const ui = await mount(t);
  ui.top().onSave();
  await ui.take('save', A).fail('CONFLICT', { current: file(A, 'stale') });
  ui.find('conflict.loadDisk').onClick();
  await ui.take('open', A).ok(file(B, 'wrong path'));
  assert.equal(ui.top().doc.path, A);
  assert.equal(ui.find('PlainTextPane').draft, '# A');
});

test('UI-04 disk reads recheck edits and old conflict buttons cannot act on another file', async t => {
  const ui = await mount(t);
  ui.top().onSave();
  await ui.take('save', A).fail('CONFLICT', { current: file(A, 'stale') });
  const load = ui.find('conflict.loadDisk').onClick;
  const force = ui.find('conflict.forceSave').onClick;
  load();
  const read = ui.take('open', A);
  ui.edit('new draft');
  await read.ok(file(A, 'disk'));
  assert.equal(ui.find('PlainTextPane').draft, 'new draft');
  ui.find('UnsavedDialog').onCancel();
  ui.top().onUndo();
  await ui.open(B).ok(file(B, '# B'));
  force();
  load();
  assert.equal(ui.requests.length, 0);
  assert.equal(ui.top().doc.path, B);
});

for (const code of ['CONFLICT', 'IO_ERROR']) {
  test(`UI-05 ${code} exposes a persistent sibling recovery path`, async t => {
    const ui = await mount(t);
    ui.top().onSave();
    await ui.take('save', A).fail(code, {
      current: file(A, 'external'), recoveryFile: '.markmap-test.bak',
    });
    assert.equal(ui.top().status, code === 'CONFLICT' ? 'external' : 'error');
    ui.edit('work in progress');
    const expected = 'D:\\notes\\.markmap-test.bak';
    assert.equal(ui.find('recovery.path').children, expected);
    await ui.find('recovery.copy').onClick();
    assert.deepEqual(ui.clipboard, [expected]);
    assert.equal(ui.find('PlainTextPane').draft, 'work in progress');
  });
}

function rename(ui, node, value) {
  ui.find(node).onClick();
  const target = { value };
  ui.find('mm-node-title-input').onChange({ target, currentTarget: target });
}

test('UI-06 Ctrl+S commits a focused title and saves the exact BOM/CRLF source', async t => {
  const ui = await mount(t, file(A, '\uFEFF# Root\r\n\r\n- item'), 'mindmap');
  assert.equal(ui.find('MindmapPane').draft, '\uFEFF# Root\r\n\r\n- item');
  assert.equal(ui.renderer.root.payload.lines, '0,1');
  assert.equal(ui.renderer.root.children[0].payload.lines, '2,3');
  rename(ui, 'Root', 'Updated');
  ui.shortcut('s');
  const save = ui.take('save', A);
  assert.equal(save.params.text, '\uFEFF# Updated\r\n\r\n- item');
  await save.ok(file(A, save.params.text));
  assert.equal(ui.top().status, 'saved');
});

test('UI-06 mode change commits title and can be undone in the next mode', async t => {
  const ui = await mount(t, file(A, '# Root'), 'mindmap');
  rename(ui, 'Root', 'Updated');
  ui.shortcut('2');
  assert.equal(ui.find('MarkdownPane').draft, '# Updated');
  ui.top().onUndo();
  assert.equal(ui.find('MarkdownPane').draft, '# Root');
});

test('UI-06 invalid title blocks save and switching while retaining input', async t => {
  const ui = await mount(t, file(A, '- item'), 'mindmap');
  rename(ui, 'item', '~~~');
  ui.shortcut('s');
  assert.equal(ui.requests.length, 0);
  ui.shortcut('1');
  assert.equal(ui.find('mm-node-title-input').value, '~~~');
  assert.equal(ui.find('MindmapPane').draft, '- item');
});

test('UI-06 IME composition blocks switching until the final text can be committed', async t => {
  const ui = await mount(t, file(A, '# Root'), 'mindmap');
  ui.find('Root').onClick();
  const title = ui.find('mm-node-title-input');
  title.onCompositionStart();
  title.onChange({ target: { value: 'zhong' } });
  ui.shortcut('1');
  assert.equal(ui.find('mm-node-title-input').value, 'zhong');
  title.onCompositionEnd({ currentTarget: { value: '中心' } });
  ui.shortcut('1');
  assert.equal(ui.find('PlainTextPane').draft, '# 中心');
});

test('UI-01/06 uncommitted title counts as a local edit while reloading', async t => {
  const ui = await mount(t, file(A, '# Root'), 'mindmap');
  await ui.poll().ok({ path: A, exists: true, revision: 'changed' });
  const reload = ui.take('open', A);
  rename(ui, 'Root', 'Local');
  await reload.ok(file(A, '# External'));
  assert.equal(ui.find('mm-node-title-input').value, 'Local');
  assert.equal(ui.top().status, 'external');
});
