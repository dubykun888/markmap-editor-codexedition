import assert from 'node:assert/strict';
import test from 'node:test';
import { A, file, mount } from './page-harness.mjs';

function pressStage(ui, key, options = {}) {
  const stage = ui.find('map.stageA11y');
  assert.ok(stage?.onKeyDown, 'mind-map stage must render its keyboard handler');
  const event = {
    key,
    keyCode: 0,
    nativeEvent: { isComposing: options.composing === true },
    target: options.target ?? null,
    altKey: options.alt === true,
    ctrlKey: options.ctrl === true,
    metaKey: options.meta === true,
    shiftKey: options.shift === true,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
  };
  stage.onKeyDown(event);
  return event;
}

test('Xmind Ctrl+Enter on a child topic creates a sibling and leaves its title ready to edit', async t => {
  const source = '# Root\n\n## A\n\n## B';
  const ui = await mount(t, file(A, source, 'r0'), 'mindmap');
  ui.find('A').onClick();
  const event = pressStage(ui, 'Enter', { ctrl: true });
  assert.equal(event.defaultPrevented, true);
  const draft = ui.find('MindmapPane').draft;
  assert.equal((draft.match(/map\.newSiblingDefault/g) ?? []).length, 1);
  assert.match(draft, /\n## map\.newSiblingDefault/);
  assert.equal(ui.find('mm-node-title-input').value, 'map.newSiblingDefault');
  assert.equal(ui.top().isDirty, true);
  assert.equal(ui.top().canUndo, true);
});

test('Xmind Tab adds a subtopic; Shift+Tab promotes the selected subtopic', async t => {
  const source = '# Root\n\n## A\n\n## B';
  const ui = await mount(t, file(A, source, 'r0'), 'mindmap');
  ui.find('A').onClick();
  const event = pressStage(ui, 'Tab');
  assert.equal(event.defaultPrevented, true);
  assert.match(ui.find('MindmapPane').draft, /\n### map\.newChildDefault/);
  assert.equal(ui.find('mm-node-title-input').value, 'map.newChildDefault');

  const nestedSource = '- one\n  - nested\n- two';
  const nested = await mount(t, file(A, nestedSource, 'r0'), 'mindmap');
  nested.find('nested').onClick();
  pressStage(nested, 'Tab', { shift: true });
  assert.equal(nested.find('MindmapPane').draft, '- one\n- nested\n- two');
});

test('Xmind Ctrl+Enter on the only root topic adds a child instead of an invalid peer root', async t => {
  const ui = await mount(t, file(A, '# Root\n\n## A', 'r0'), 'mindmap');
  ui.find('Root').onClick();
  pressStage(ui, 'Enter', { ctrl: true });
  assert.match(ui.find('MindmapPane').draft, /\n## map\.newChildDefault/);
  assert.equal(ui.find('mm-node-title-input').value, 'map.newChildDefault');
});

test('shortcuts require a selection and ignore inputs, composing and unrelated modifiers', async t => {
  const ui = await mount(t, file(A, '# Root\n\n## A\n\n## B', 'r0'), 'mindmap');
  const before = ui.find('MindmapPane').draft;
  const noSelection = pressStage(ui, 'Tab');
  assert.equal(noSelection.defaultPrevented, false);
  const noSelectionEnter = pressStage(ui, 'Enter');
  assert.equal(noSelectionEnter.defaultPrevented, false);
  assert.equal(ui.find('MindmapPane').draft, before);

  ui.find('A').onClick();
  const inInput = pressStage(ui, 'Tab', { target: { closest: () => ({}) } });
  assert.equal(inInput.defaultPrevented, false);
  assert.equal(ui.find('MindmapPane').draft, before);

  const composing = pressStage(ui, 'Enter', { composing: true });
  assert.equal(composing.defaultPrevented, false);
  assert.equal(ui.find('MindmapPane').draft, before);

  const altEnter = pressStage(ui, 'Enter', { alt: true });
  assert.equal(altEnter.defaultPrevented, false);
  const ctrlDot = pressStage(ui, '.', { ctrl: true });
  assert.equal(ctrlDot.defaultPrevented, false);
  assert.equal(ui.find('MindmapPane').draft, before);
  assert.equal(ui.find('mm-node-title-input').value, 'A');
});

test('Xmind F2 opens the inspector title editor; Delete removes a selected leaf', async t => {
  const source = '# Root\n\n## A\n\n## B';
  const ui = await mount(t, file(A, source, 'r0'), 'mindmap');
  ui.find('A').onClick();
  // The no-layout harness starts with the inspector open; close it first so
  // F2 has to open the title editor itself.
  ui.find('map.toggleInspector').onClick();
  assert.equal(ui.find('mm-node-title-input'), undefined);
  pressStage(ui, 'F2');
  assert.equal(ui.find('mm-node-title-input').value, 'A');

  pressStage(ui, 'Delete');
  const draft = ui.find('MindmapPane').draft;
  assert.equal(draft.includes('## A'), false);
  assert.match(draft, /## B/);
  assert.equal(ui.top().isDirty, true);
});

test('Ctrl+Z after Tab-add reverts the subtopic even while its title input has focus', async t => {
  const source = '# Root\n\n## A';
  const ui = await mount(t, file(A, source, 'r0'), 'mindmap');
  ui.find('A').onClick();
  pressStage(ui, 'Tab');
  const added = ui.find('MindmapPane').draft;
  assert.match(added, /map\.newChildDefault/);
  // Reproduce the real browser condition that used to hand Ctrl+Z to the
  // empty native undo stack of the inspector title input.
  ui.document.activeElement = { tagName: 'INPUT' };
  ui.shortcut('z');
  assert.equal(ui.find('MindmapPane').draft, source);
  assert.equal(ui.find('mm-node-title-input'), undefined, 'stale line-based selection is cleared after undo');
  assert.equal(ui.top().canRedo, true);
  ui.shortcut('z', { shiftKey: true });
  assert.equal(ui.find('MindmapPane').draft, added);
});

test('Ctrl+Z commits a pending title edit then undoes it as one document history step', async t => {
  const source = '# Root';
  const ui = await mount(t, file(A, source, 'r0'), 'mindmap');
  ui.find('Root').onClick();
  const target = { value: 'Renamed' };
  ui.find('mm-node-title-input').onChange({ target, currentTarget: target });
  ui.document.activeElement = { tagName: 'INPUT' };
  ui.shortcut('z');
  assert.equal(ui.find('MindmapPane').draft, source);
  assert.equal(ui.find('mm-node-title-input'), undefined);
  assert.equal(ui.top().isDirty, false);
  assert.equal(ui.top().canRedo, true);
});

test('Ctrl+Z uses the shared document history in Markdown and plain-text modes', async t => {
  const ui = await mount(t, file(A, '# A'), 'text');
  ui.edit('# A edited');
  ui.document.activeElement = { tagName: 'TEXTAREA' };
  ui.shortcut('z');
  assert.equal(ui.find('PlainTextPane').draft, '# A');
  ui.shortcut('z', { shiftKey: true });
  assert.equal(ui.find('PlainTextPane').draft, '# A edited');
});

test('Enter edits the selected topic from the end without creating a sibling', async t => {
  const source = '# Root\n\n## A\n\n## B';
  const ui = await mount(t, file(A, source, 'r0'), 'mindmap');
  ui.find('A').onClick();
  const inputNode = ui.find('mm-node-title-input');
  const field = {
    value: inputNode.value,
    focused: false,
    selectedAll: false,
    selectionStart: 0,
    selectionEnd: 0,
    focus() { this.focused = true; },
    select() {
      this.selectedAll = true;
      this.selectionStart = 0;
      this.selectionEnd = this.value.length;
    },
    setSelectionRange(start, end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
  };
  inputNode.ref.current = field;

  const event = pressStage(ui, 'Enter');
  assert.equal(event.defaultPrevented, true);
  assert.equal(ui.find('MindmapPane').draft, source);
  assert.equal(ui.top().canUndo, false);
  assert.equal(field.focused, true);
  assert.equal(field.selectedAll, false);
  assert.equal(field.selectionStart, 1);
  assert.equal(field.selectionEnd, 1);
});

test('typing over a selected topic replaces its whole label and starts editing at the end', async t => {
  const source = '# Root\n\n## A\n\n## B';
  const ui = await mount(t, file(A, source, 'r0'), 'mindmap');
  ui.find('A').onClick();
  const event = pressStage(ui, 'X');
  assert.equal(event.defaultPrevented, true);
  assert.equal(ui.find('MindmapPane').draft, source);
  assert.equal(ui.find('mm-node-title-input').value, 'X');
  assert.equal(ui.top().isDirty, true);

  ui.find('mm-node-title-input').onBlur();
  assert.equal(ui.find('MindmapPane').draft, '# Root\n\n## X\n\n## B');
});

test('arrow keys move the selection: up/down siblings, left parent, right first child', async t => {
  const source = '# Root\n\n## A\n\n### A1\n\n## B\n\n## C';
  const ui = await mount(t, file(A, source, 'r0'), 'mindmap');
  const title = () => ui.find('mm-node-title-input').value;
  ui.find('A').onClick();
  assert.equal(title(), 'A');

  pressStage(ui, 'ArrowDown');
  assert.equal(title(), 'B');
  pressStage(ui, 'ArrowUp');
  assert.equal(title(), 'A');
  pressStage(ui, 'ArrowRight');
  assert.equal(title(), 'A1');
  pressStage(ui, 'ArrowDown');
  assert.equal(title(), 'A1', 'last sibling stays selected at the edge');
  pressStage(ui, 'ArrowLeft');
  assert.equal(title(), 'A');
  pressStage(ui, 'ArrowLeft');
  assert.equal(title(), 'Root');
  pressStage(ui, 'ArrowRight');
  assert.equal(title(), 'A');
  pressStage(ui, 'ArrowLeft');
  pressStage(ui, 'ArrowLeft');
  assert.equal(title(), 'Root', 'the root has no parent');
});

test('Alt+arrow keys move the topic itself: reorder and promote', async t => {
  const ui = await mount(t, file(A, '# Root\n\n## A\n\n## B', 'r0'), 'mindmap');
  ui.find('A').onClick();
  pressStage(ui, 'ArrowDown', { alt: true });
  assert.equal(ui.find('MindmapPane').draft, '# Root\n\n## B\n\n## A');

  const nested = await mount(t, file(A, '# Root\n\n## A\n\n### A1\n\n## B', 'r0'), 'mindmap');
  nested.find('A1').onClick();
  pressStage(nested, 'ArrowLeft', { alt: true });
  assert.equal(nested.find('MindmapPane').draft, '# Root\n\n## A\n\n## A1\n\n## B');
});

test('the inspector renders the compact keyboard-shortcut note', async t => {
  const ui = await mount(t, file(A, '# Root\n\n## A', 'r0'), 'mindmap');
  const note = ui.find('map.shortcutsTitle');
  assert.ok(note, 'shortcut note is visible inside the inspector');
  assert.equal(note.role, 'note');
  assert.ok(JSON.stringify(note.children).includes('map.shortcutsNav'));
  assert.ok(JSON.stringify(note.children).includes('map.shortcutsEdit'));
});

test('Space toggles the selected task and preserves its children and title', async t => {
  const source = '# Tasks\n\n- [ ] 提交草稿\n  - 小标题\n- [x] 其他任务';
  const ui = await mount(t, file(A, source), 'mindmap');
  ui.find('提交草稿').onClick();
  const composing = pressStage(ui, ' ', { composing: true });
  assert.equal(composing.defaultPrevented, false);
  assert.equal(pressStage(ui, ' ').defaultPrevented, true);
  assert.equal(ui.find('MindmapPane').draft, source.replace('[ ]', '[x]'));
  assert.equal(ui.find('mm-node-title-input').value, '提交草稿');
  ui.shortcut('z');
  assert.equal(ui.find('MindmapPane').draft, source);
});

test('continue from the title field with one undo step, including IME and Cmd+Shift+Enter', async t => {
  const source = '# 计划\n\n## 需求\n\n## 复盘';
  const ui = await mount(t, file(A, source), 'mindmap');
  ui.find('需求').onClick();
  const title = () => ui.find('mm-node-title-input');
  const enter = options => title().onKeyDown({
    key: 'Enter', nativeEvent: {}, preventDefault() {}, stopPropagation() {}, ...options,
  });
  const target = { value: '需求评审' };
  title().onCompositionStart();
  title().onChange({ target });
  enter({ ctrlKey: true, nativeEvent: { isComposing: true } });
  assert.equal(ui.find('MindmapPane').draft, source);
  title().onCompositionEnd({ currentTarget: target });
  enter({ ctrlKey: true });
  const second = ui.find('MindmapPane').draft;
  assert.match(second, /## 需求评审\n+## map\.newSiblingDefault\n+## 复盘/);
  assert.equal(title().value, 'map.newSiblingDefault');
  title().onChange({ target: { value: '开发' } });
  enter({ metaKey: true, shiftKey: true });
  assert.match(ui.find('MindmapPane').draft, /## 开发\n+### map\.newChildDefault\n+## 复盘/);
  assert.equal(title().value, 'map.newChildDefault');
  ui.shortcut('z');
  assert.equal(ui.find('MindmapPane').draft, second);
  ui.shortcut('z');
  assert.equal(ui.find('MindmapPane').draft, source);
});

test('invalid titles survive continuation and search without modifying the draft', async t => {
  const source = '# Root\n\n- Name';
  const ui = await mount(t, file(A, source), 'mindmap');
  ui.find('Name').onClick();
  const input = () => ui.find('mm-node-title-input');
  input().onChange({ target: { value: '---' } });
  input().onKeyDown({ key: 'Enter', ctrlKey: true, nativeEvent: {}, preventDefault() {}, stopPropagation() {} });
  ui.shortcut('f');
  assert.equal(ui.find('mm-map-query'), undefined);
  assert.equal(input().value, '---');
  assert.equal(ui.find('MindmapPane').draft, source);
});

test('find wraps in either direction and operates on labels without changing Markdown', async t => {
  const source = '# Plan\n## Project A\n## Other\n## PROJECT B';
  const ui = await mount(t, file(A, source), 'mindmap');
  ui.shortcut('f');
  const search = () => ui.find('mm-map-query');
  const type = (value, isComposing = false) => search().onChange({ target: { value }, nativeEvent: { isComposing } });
  type('project', true);
  assert.equal(ui.find('map.nextMatch').disabled, true);
  type('project');
  const next = () => ui.find('map.nextMatch').onClick();
  const title = () => ui.find('mm-node-title-input').value;
  next();
  assert.equal(title(), 'Project A');
  ui.find('map.previousMatch').onClick();
  assert.equal(title(), 'PROJECT B');
  next();
  assert.equal(title(), 'Project A');
  type('no such label');
  assert.equal(ui.find('map.previousMatch').disabled, true);
  assert.equal(ui.find('MindmapPane').draft, source);
  assert.equal(ui.top().canUndo, false);
  assert.equal(ui.top().isDirty, false);
  const plain = await mount(t, file(A, source), 'text');
  plain.shortcut('f');
  assert.equal(plain.find('mm-map-query'), undefined);
});
