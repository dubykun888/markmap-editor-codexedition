import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addChild, addSibling, analyzeOutline, demoteNode, getNode, moveNode, plainLabel,
  promoteNode, removeNode, renameNode, setTask,
} from '../model.js';

const success = (text, nodeId) => ({ ok: true, text, nodeId });
const failure = error => ({ ok: false, error });

test('display text handles mixed emphasis, escapes, nested URLs and literal code', () => {
  assert.equal(plainLabel('**bold *nested*** and ***nested* bold**'), 'bold nested and nested bold');
  assert.equal(plainLabel('\\*escaped\\* and ~~gone~~'), '*escaped* and gone');
  assert.equal(plainLabel('![map][ref] [docs](https://example.org/a(b\\)c))'), 'map docs');
  assert.equal(plainLabel('`` **a** ` b ``'), '**a** ` b');
  assert.equal(plainLabel('] [text]`code` [x](unfinished'), '] [text]code [x](unfinished');
  assert.equal(plainLabel('foo [ ] `open'), 'foo [ ] `open');
});

test('source stats count Han characters alongside runs of Latin letters and digits', () => {
  const text = 'Hello世界 2026\n';
  assert.deepEqual(analyzeOutline(text).stats, {
    chars: text.length, words: 4, lines: 2, headings: 0, tasks: 0, done: 0, readingMinutes: 1,
  });
  assert.equal(analyzeOutline('图'.repeat(201)).stats.readingMinutes, 2);
  assert.equal(analyzeOutline('').stats.readingMinutes, 0);
});

test('indented code cannot open or close top-level fences', () => {
  const input = '    ```\n    # code\n    - code\n\n# A\n```\n    ```\n# hidden\n```\n# B';
  assert.deepEqual(analyzeOutline(input).nodes.map(n => n.line), [4, 9]);
  const list = '- A\n  ~~~\n  - hidden\n      ~~~\n  # hidden\n  ~~~\n- B';
  assert.deepEqual(analyzeOutline(list).nodes.map(n => n.line), [0, 6]);
  const dedent = '- ```js\n  # code\n- next\n# end';
  assert.deepEqual(analyzeOutline(dedent).nodes.map(n => n.line), [0, 2, 3]);
});

test('a single opening rule without a YAML terminator does not hide the document', () => {
  assert.equal(getNode('---\n# Head', 'l1').label, 'Head');
  const input = '\uFEFF---\r\n# ignored\r\n...\r\n# A\r\n## B\n- [ ] C\r\n';
  assert.deepEqual(renameNode(input, 'l3', 'Title'), success(input.replace('# A', '# Title'), 'l3'));
  assert.deepEqual(setTask(input, 'l5', true), success(input.replace('[ ]', '[x]'), 'l5'));
  assert.deepEqual(moveNode('\uFEFF# A\n# B', 'l0', 1), success('\uFEFF# B\n# A', 'l1'));
});

test('empty labels keep ATX and checkbox syntax on rename', () => {
  assert.deepEqual(renameNode('#', 'l0', 'A'), success('# A', 'l0'));
  assert.deepEqual(renameNode('# ###', 'l0', 'A'), success('# A ###', 'l0'));
  assert.deepEqual(renameNode('- [ ]', 'l0', 'A'), success('- [ ] A', 'l0'));
  assert.deepEqual(renameNode('## Test ##', 'l0', ''), success('##  ##', 'l0'));
  assert.deepEqual(setTask('* [X] Done', 'l0', true), success('* [X] Done', 'l0'));
});

test('edits reject invalid input and labels that would hide other nodes', () => {
  assert.equal(getNode(null, 'l0'), null);
  assert.deepEqual(removeNode(null, 'l0'), failure('INVALID_TEXT'));
  for (const command of [renameNode, addChild, addSibling]) {
    for (const label of [undefined, 0, 'a\nb', 'a\rb', 'a\u2028b', '- -', '```js', '~~~']) {
      assert.deepEqual(command('- A\n- B', 'l0', label), failure('INVALID_LABEL'));
    }
  }
});

test('new list children respect marker widths, tabs and existing sibling indentation', () => {
  for (const [parent, indent] of [['-', 2], ['10) [x] Task', 4], ['1.  Item', 4], ['-\tA', 4]]) {
    const result = addChild(parent, 'l0', 'Child');
    assert.deepEqual(result, success(parent + '\n' + ' '.repeat(indent) + '- Child', 'l1'));
    assert.equal(getNode(result.text, result.nodeId).parentId, 'l0');
  }
  const draft = '1. Parent\n    * First\n      - Nested';
  const result = addChild(draft, 'l0', 'Last');
  assert.deepEqual(result, success(draft + '\n    - Last', 'l3'));
  assert.equal(getNode(result.text, result.nodeId).parentId, 'l0');
  assert.deepEqual(addSibling('009) [X] Done\n', 'l0', 'Next'),
    success('009) [X] Done\n010) [ ] Next\n', 'l1'));
});

test('commands avoid appending into or moving an unterminated code block', () => {
  const draft = '# First\n# Last\n~~~\nbody\n';
  assert.deepEqual(addChild(draft, 'root', 'Hidden'), failure('UNCLOSED_FENCE'));
  assert.deepEqual(addSibling(draft, 'l1', 'Hidden'), failure('UNCLOSED_FENCE'));
  assert.deepEqual(moveNode(draft, 'l1', -1), failure('UNCLOSED_FENCE'));
  assert.deepEqual(addSibling(draft, 'l0', 'OK'),
    success('# First\n\n# OK\n\n# Last\n~~~\nbody\n', 'l2'));
  assert.deepEqual(moveNode('# A\n# B\n# C\n~~~', 'l0', 1),
    success('# B\n# A\n# C\n~~~', 'l1'));
});

test('deleting adjacent items twice never consumes the next paragraph', () => {
  const draft = '- A\n- B\n\noutside\n\n# End';
  const first = removeNode(draft, 'l1');
  assert.deepEqual(first, success('- A\n\noutside\n\n# End', 'l4'));
  assert.deepEqual(removeNode(first.text, 'l0'), success('outside\n\n# End', 'l2'));
  assert.deepEqual(removeNode('# A\n\n# B', 'l2'), success('# A', 'l0'));
  assert.deepEqual(removeNode('# A\r\n\r\n# B\r\n', 'l2'), success('# A\r\n', 'l0'));
});

test('deletion cannot turn exposed thematic breaks into frontmatter', () => {
  const result = removeNode('- A\n---\n- B\n---\n# C', 'l0');
  assert.deepEqual(result, success('\n---\n- B\n---\n# C', 'l2'));
  assert.equal(getNode(result.text, result.nodeId).label, 'B');
  assert.deepEqual(removeNode('- A\n---\ntext\n---', 'l0'), success('\n---\ntext\n---', null));
});

test('list level changes preserve inner blank lines and never cross a paragraph', () => {
  const draft = '- First\n\n- Second\n\n  details\n  - Child';
  const shifted = demoteNode(draft, 'l2');
  assert.deepEqual(shifted, success('- First\n\n  - Second\n\n    details\n    - Child', 'l2'));
  assert.deepEqual(promoteNode(shifted.text, shifted.nodeId), success(draft, 'l2'));
  assert.deepEqual(demoteNode('- First\n\noutside\n\n- Last', 'l4'), failure('NO_PARENT'));
});

test('edits preserve the implicit end of a code fence at the next list item', () => {
  const draft = '- A\n  ~~~\n- B';
  assert.deepEqual(addChild(draft, 'l0', 'Inside'), failure('UNCLOSED_FENCE'));
  assert.deepEqual(demoteNode(draft, 'l2'), failure('UNCLOSED_FENCE'));
  assert.deepEqual(removeNode(draft + '\n  - child\n  ### H', 'l2'), failure('UNCLOSED_FENCE'));
  assert.deepEqual(renameNode(draft, 'l2', 'OK'), success('- A\n  ~~~\n- OK', 'l2'));
  assert.deepEqual(addSibling(draft, 'l0', 'OK'), success('- A\n  ~~~\n- OK\n- B', 'l2'));
  assert.deepEqual(removeNode('# H\n' + draft, 'l0'), success('', null));
  // A formerly top-level fence would become list-contained after this swap.
  assert.deepEqual(moveNode('  - First\n  ~~~\n~~~\n- Second', 'l0', 1), failure('UNCLOSED_FENCE'));
});

test('two-column shifts are reversible after a tab and work at a tab stop', () => {
  const draft = '- A\n\t- B\n\t- C';
  const result = demoteNode(draft, 'l2');
  assert.deepEqual(result, success('- A\n\t- B\n\t  - C', 'l2'));
  assert.equal(getNode(result.text, 'l2').parentId, 'l1');
  assert.deepEqual(promoteNode(result.text, 'l2'), success(draft, 'l2'));
  assert.deepEqual(promoteNode('- A\n\t- B', 'l1'), success('- A\n  - B', 'l1'));
});

test('mixed line endings travel with subtree interiors and keep the untouched gap', () => {
  const draft = '# A\r\nalpha\n\n# B\nbeta\r\nlast';
  const swapped = moveNode(draft, 'l0', 1);
  assert.deepEqual(swapped, success('# B\nbeta\r\nlast\n\n# A\r\nalpha', 'l4'));
  assert.deepEqual(moveNode(swapped.text, swapped.nodeId, -1), success(draft, 'l0'));
});

test('an empty marker ends at a blank, including inside a parent list', () => {
  assert.deepEqual(removeNode('- \n\n  - KEEP', 'l0'), success('  - KEEP', 'l0'));
  assert.deepEqual(removeNode('- A\n\n  -\n\n    - KEEP\n- other', 'l2'),
    success('- A\n\n    - KEEP\n- other', 'l2'));
  assert.deepEqual(demoteNode('-\n\n- B', 'l2'), failure('NO_PARENT'));
  assert.equal(getNode('-\n  - child\n\n  more', 'l1').parentId, 'l0');
});

test('excess marker padding and a dedent from a wide marker protect indented code', () => {
  const code = '-     ~~~\nKEEP\n- B';
  assert.deepEqual(removeNode(code, 'l0'), success('KEEP\n- B', 'l1'));
  assert.equal(getNode('-     [x] code', 'l0').task, null);
  const wide = '1234. A\n\n    - [x] code\nKEEP\n- B';
  assert.equal(getNode(wide, 'l2'), null);
  assert.deepEqual(removeNode(wide, 'l0'), success('    - [x] code\nKEEP\n- B', 'l2'));
});

test('only the initial ordered marker can interrupt a paragraph inside an item', () => {
  assert.equal(getNode('- A\n  9. ordinary text', 'l1'), null);
  assert.equal(getNode('- A\n  1. child', 'l1').parentId, 'l0');
  assert.deepEqual(demoteNode('- A\n2. next', 'l1'), failure('UNSAFE_EDIT'));
  assert.deepEqual(demoteNode('- A\n1. next', 'l1'), success('- A\n  1. next', 'l1'));
});

test('nested fences close at the correct list content column', () => {
  const text = '- x\n  - y\n    ~~~\n   ~~~\n    # fake\n   ~~~\n  - end';
  assert.deepEqual(analyzeOutline(text).nodes.map(n => [n.line, n.endLine, n.parentId]),
    [[0, 6, null], [1, 2, 'l0'], [6, 6, 'l0']]);
  assert.equal(getNode(text, 'l4'), null);
  const task = '- [x] ~~~\n  - child';
  assert.deepEqual(renameNode('- A\n  - child', 'l0', '[x] ~~~'), success(task, 'l0'));
  assert.deepEqual(addChild('- A', 'l0', '[ ] ~~~'), success('- A\n  - [ ] ~~~', 'l1'));
});

test('unchanged node counts do not excuse taking ownership of surviving rows', () => {
  const draft = '- A\n- B\n  ~~~\n  code\n  ~~~\nKEEP\n- C';
  assert.deepEqual(removeNode(draft, 'l1'), failure('UNSAFE_EDIT'));
  assert.deepEqual(moveNode(draft, 'l1', -1), failure('UNSAFE_EDIT'));
  assert.deepEqual(moveNode('  - first\n- second', 'l0', 1), failure('UNSAFE_EDIT'));
  const separated = '- A\n\noutside\n\n- B\n  details';
  assert.deepEqual(moveNode(separated, 'l0', 1),
    success('- B\n  details\n\noutside\n\n- A', 'l5'));
});
