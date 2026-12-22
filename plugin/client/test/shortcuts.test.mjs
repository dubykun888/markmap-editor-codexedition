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
