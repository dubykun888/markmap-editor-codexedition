import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addChild, addSibling, analyzeOutline, demoteNode, moveNode, promoteNode,
  removeNode, renameNode, setTask,
} from '../model.js';

function fails(result) {
  assert.equal(result.ok, false);
  assert.match(result.error, /\S/);
  assert.deepEqual(Object.keys(result).sort(), ['error', 'ok']);
}

function selected(result, label) {
  assert.equal(result.ok, true, result.error);
  assert.equal(typeof result.text, 'string');
  const { nodes } = analyzeOutline(result.text);
  const node = nodes.find(n => n.id === result.nodeId);
  assert.ok(node, `invalid selection ${result.nodeId} in ${result.text}`);
  assert.equal(node.label, label);
  return node;
}

const success = (text, nodeId) => ({ ok: true, text, nodeId });

test('all edits reject malformed ids, prose, frontmatter and fenced lookalikes', () => {
  const text = '---\n# hidden\n---\n# A\nbody\n~~~\n- [ ] hidden\n~~~\n# B';
  const edits = [
    [renameNode, 'x'], [addChild, 'x'], [addSibling, 'x'], [removeNode],
    [promoteNode], [demoteNode], [moveNode, 1], [setTask, true],
  ];
  for (const [edit, arg] of edits) {
    for (const id of ['l1', 'l4', 'l6', 'l9', 'l-1', '3', 'l3junk']) {
      fails(edit(text, id, arg));
    }
  }
});

test('renameNode replaces only the label, even for literal replacement patterns', () => {
  const before = '---\ntitle: Preserve\n---\n';
  const after = '\nbody\n\n## Later';
  const text = before + '  ##   Old   ###  ' + after;
  assert.deepEqual(renameNode(text, 'l3', '**New** $&'),
    success(before + '  ##   **New** $&   ###  ' + after, 'l3'));

  const list = '- Parent\r\n\r\n  12)  [X]  **Old**\r\n       details\r\n- Other\r\n';
  assert.deepEqual(renameNode(list, 'l2', '[New](url)'),
    success(list.replace('**Old**', '[New](url)'), 'l2'));
  for (const label of ['a\nb', 'a\rb', 'a\r\nb']) fails(renameNode(text, 'l3', label));
});

test('addChild and addSibling place headings after the subtree with CRLF separation', () => {
  const before = '# Main\r\n## Topic\r\nbody\r\n### Existing\r\n- item\r\n  details';
  const after = '## Other\r\nkeep\r\n';
  for (const [edit, level, parentId] of [[addChild, 3, 'l1'], [addSibling, 2, 'l0']]) {
    const result = edit(before + '\r\n' + after, 'l1', 'Added');
    const node = selected(result, 'Added');
    assert.equal(node.kind, 'heading');
    assert.equal(node.level, level);
    assert.equal(node.parentId, parentId);
    assert.ok(result.text.startsWith(before + '\r\n\r\n'));
    assert.ok(result.text.endsWith('\r\n\r\n' + after));
    assert.doesNotMatch(result.text, /(?<!\r)\n/);
  }
});

test('addChild appends a top-level node from either root reference', () => {
  for (const root of [null, 'root']) {
    for (const text of ['', '# A\n## B\nprose', '- A\n  - B\n']) {
      const result = addChild(text, root, 'Last');
      const node = selected(result, 'Last');
      assert.equal(node.parentId, null);
      assert.ok(result.text.startsWith(text));
      assert.equal(analyzeOutline(result.text).nodes.at(-1).id, node.id);
    }
  }
});

test('addChild uses bullets under H6 and after nested list continuations', () => {
  const h6 = addChild('###### Topic\n# Next', 'l0', 'First');
  const first = selected(h6, 'First');
  assert.equal(first.kind, 'list');
  assert.equal(first.parentId, 'l0');
  assert.match(h6.text, /^- First$/m);
  assert.ok(h6.text.endsWith('# Next'));

  const text = '- Parent\n  * Child\n    continuation\n- Next';
  const item = addChild(text, 'l0', 'Added');
  assert.equal(selected(item, 'Added').parentId, 'l0');
  assert.deepEqual(item, success(text.replace('- Next', '  - Added\n- Next'), 'l3'));
});

test('addSibling keeps numbered delimiters, advances the number and selects by line', () => {
  for (const delimiter of ['.', ')']) {
    const text = `- Parent\n\n  9${delimiter} Same\n     + Child\n       body\n- Next`;
    const result = addSibling(text, 'l2', 'Same');
    assert.deepEqual(result, success(text.replace('- Next', `  10${delimiter} Same\n- Next`), 'l5'));
    assert.equal(selected(result, 'Same').parentId, 'l0');
  }
});

test('removeNode chooses the surviving sibling by its new line, then parent or null', () => {
  const text = '# A\n- First\n  - Child\n    details\n- Last\n# B\n';
  const first = removeNode(text, 'l1');
  assert.deepEqual(first, success('# A\n- Last\n# B\n', 'l1'));
  assert.equal(selected(first, 'Last').parentId, 'l0');
  assert.deepEqual(removeNode(text, 'l4'), success(text.replace('- Last\n', ''), 'l1'));
  assert.deepEqual(removeNode(first.text, 'l1'), success('# A\n# B\n', 'l0'));
  assert.deepEqual(removeNode('# Only\nbody\n## Child\n- item', 'l0'), success('', null));
});

test('removeNode removes complete heading sections and leaves distant blank lines intact', () => {
  const before = '---\ntitle: Test\n---\n\n\n# Keep\ntext';
  const section = '## Gone\n~~~\n# code\n~~~\n### Also gone\n- list\n  more';
  const after = '## Still here\n\n\nkeep\n';
  const result = removeNode(`${before}\n\n${section}\n\n${after}`, 'l8');
  selected(result, 'Still here');
  assert.equal(result.text, before + '\n\n' + after);
});

test('heading level changes include descendant headings and leave code and lists alone', () => {
  const text = '# A\n## First\n## Topic ##\n~~~\n### code\n~~~\n### Child\n- list\n## Last';
  const expected = text.replace('## Topic', '### Topic').replace('### Child', '#### Child');
  assert.deepEqual(demoteNode(text, 'l2'), success(expected, 'l2'));
  assert.deepEqual(promoteNode(expected, 'l2'), success(text, 'l2'));
  assert.deepEqual(demoteNode('# Only', 'l0'), success('## Only', 'l0'));
  fails(promoteNode('# Top', 'l0'));
  fails(demoteNode('###### Bottom', 'l0'));
  fails(demoteNode('## Parent\n###### At limit', 'l0'));
});

test('list indentation shifts the entire subtree by two spaces and respects boundaries', () => {
  const text = '- Prev\r\n- [ ] Topic\r\n  + Child\r\n    more\r\n- Next\r\n';
  const expected = '- Prev\r\n  - [ ] Topic\r\n    + Child\r\n      more\r\n- Next\r\n';
  const result = demoteNode(text, 'l1');
  assert.deepEqual(result, success(expected, 'l1'));
  assert.equal(selected(result, 'Topic').parentId, 'l0');
  assert.deepEqual(promoteNode(expected, 'l1'), success(text, 'l1'));
  fails(promoteNode(text, 'l0'));
  fails(demoteNode(text, 'l0'));
  fails(demoteNode(text, 'l2'));
});

test('moveNode swaps adjacent heading subtrees in both directions, including prose', () => {
  const text = '# A\n## One\n- item\n## Two\nbody\n### Child\n# End\n';
  const swapped = '# A\n## Two\nbody\n### Child\n## One\n- item\n# End\n';
  assert.deepEqual(moveNode(text, 'l1', 1), success(swapped, 'l4'));
  assert.deepEqual(moveNode(swapped, 'l4', -1), success(text, 'l1'));
  fails(moveNode(text, 'l1', -1));
  fails(moveNode(text, 'l3', 1));
  fails(moveNode(text, 'l5', -1));
  for (const direction of [0, 2, '1', null]) fails(moveNode(text, 'l1', direction));
});

test('moveNode keeps CRLF and an unterminated last line when swapping nested list items', () => {
  const text = '- Group\r\n  - A\r\n    + Child\r\n  - B\r\n    more';
  const swapped = '- Group\r\n  - B\r\n    more\r\n  - A\r\n    + Child';
  assert.deepEqual(moveNode(text, 'l3', -1), success(swapped, 'l1'));
  assert.deepEqual(moveNode(swapped, 'l1', 1), success(text, 'l3'));
});

test('setTask changes only a task marker and requires a boolean', () => {
  const text = '# [ ] Title\r\n1) [ ] [ ] keep\r\n2) plain [x] word\r\n';
  const checked = text.replace('1) [ ]', '1) [x]');
  assert.deepEqual(setTask(text, 'l1', true), success(checked, 'l1'));
  assert.deepEqual(setTask(checked, 'l1', false), success(text, 'l1'));
  assert.deepEqual(setTask('+ [X] Done', 'l0', false), success('+ [ ] Done', 'l0'));
  fails(setTask(text, 'l0', true));
  fails(setTask(text, 'l2', true));
  for (const done of [1, 'false', null, undefined]) fails(setTask(text, 'l1', done));
});
