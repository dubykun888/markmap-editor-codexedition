import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addChild, analyzeOutline, demoteNode, getNode, moveNode, plainLabel,
  removeNode, renameNode, setTask,
} from '../model.js';

// Source ranges are inclusive here, even when the corresponding Markmap
// payload ends with a blank separator or an exclusive end coordinate.
const spans = text => analyzeOutline(text).nodes.map(n => [n.line, n.endLine, n.parentId]);

function edited(result, text, nodeId) {
  assert.deepEqual(result, { ok: true, text, nodeId });
  assert.equal(getNode(result.text, result.nodeId)?.id, nodeId);
}

function rejected(result) {
  assert.equal(result.ok, false);
  assert.match(result.error, /\S/);
  assert.deepEqual(Object.keys(result).sort(), ['error', 'ok']);
}

test('C04 a closed list fence ends the paragraph before standalone prose', () => {
  for (const eol of ['\n', '\r\n']) {
    const text = ['- one', '  ~~~', '  code', '  ~~~', 'KEEP', '- other'].join(eol);
    assert.deepEqual(spans(text), [[0, 3, null], [5, 5, null]]);
    edited(removeNode(text, 'l0'), ['KEEP', '- other'].join(eol), 'l1');
  }
});

test('C05 a paragraph after a blank must reach the item content column', () => {
  const outside = '- remove\n\n keep\n- other';
  assert.equal(getNode(outside, 'l0').endLine, 0);
  edited(removeNode(outside, 'l0'), ' keep\n- other', 'l1');
  const inside = '- remove\n\n  detail\n- other';
  assert.equal(getNode(inside, 'l0').endLine, 2);
  edited(removeNode(inside, 'l0'), '- other', 'l0');
});

test('C06 insufficient indentation after numbered markers leaves a sibling', () => {
  for (const [marker, indent] of [['1.', '  '], ['10)', '   ']]) {
    const keep = indent + '- KEEP';
    const text = marker + ' remove\n' + keep;
    assert.deepEqual(spans(text), [[0, 0, null], [1, 1, null]]);
    edited(removeNode(text, 'l0'), keep, 'l0');
  }
  const nested = '- parent\n  1. A\n    - KEEP\n  2. B';
  assert.deepEqual(spans(nested), [[0, 3, null], [1, 1, 'l0'], [2, 2, 'l0'], [3, 3, 'l0']]);
  edited(removeNode(nested, 'l1'), '- parent\n    - KEEP\n  2. B', 'l1');
});

test('C07 a dedented fence belongs to the top level and protects its contents', () => {
  const text = '- one\n ~~~\n# fake\n ~~~\n# End';
  assert.deepEqual(spans(text), [[0, 0, null], [4, 4, null]]);
  assert.equal(getNode(text, 'l2'), null);
  rejected(removeNode(text, 'l2'));
  rejected(renameNode(text, 'l2', 'Wrong'));
  edited(renameNode(text, 'l4', 'Done'), '- one\n ~~~\n# fake\n ~~~\n# Done', 'l4');
  edited(removeNode(text, 'l0'), ' ~~~\n# fake\n ~~~\n# End', 'l3');
});

test('C08 a nested item carries its lazy paragraph continuation in both directions', () => {
  for (const eol of ['\n', '\r\n']) {
    const text = ['- a', '  - b', '  text', '  - c'].join(eol);
    const moved = ['- a', '  - c', '  - b', '  text'].join(eol);
    assert.deepEqual(spans(text), [[0, 3, null], [1, 2, 'l0'], [3, 3, 'l0']]);
    edited(moveNode(text, 'l1', 1), moved, 'l2');
    assert.deepEqual(spans(moved), [[0, 3, null], [1, 1, 'l0'], [2, 3, 'l0']]);
    edited(moveNode(moved, 'l2', -1), text, 'l1');
  }
});

test('C09 two columns cannot demote a sibling under a wider numbered marker', () => {
  rejected(demoteNode('1. A\n2. B', 'l1'));
  rejected(demoteNode('10) A\n11) B', 'l1'));
  rejected(demoteNode('- Root\n  1. A\n  2. B', 'l2'));
});

test('C10 tildes after a task checkbox are literal item text', () => {
  const text = '- [ ] ~~~\n  - Child\n- sibling';
  assert.deepEqual(spans(text), [[0, 1, null], [1, 1, 'l0'], [2, 2, null]]);
  assert.equal(getNode(text, 'l0').rawLabel, '~~~');
  edited(setTask(text, 'l0', true), '- [x] ~~~\n  - Child\n- sibling', 'l0');
  edited(renameNode(text, 'l1', 'New'), '- [ ] ~~~\n  - New\n- sibling', 'l1');
});

test('C11 code four columns past list content cannot be selected as a task', () => {
  const text = '- A\n\n      - [x] code\n\n- B';
  assert.deepEqual(spans(text), [[0, 2, null], [4, 4, null]]);
  assert.equal(analyzeOutline(text).stats.tasks, 0);
  assert.equal(getNode(text, 'l2'), null);
  rejected(setTask(text, 'l2', false));
  rejected(removeNode(text, 'l2'));
  edited(renameNode(text, 'l4', 'Next'), '- A\n\n      - [x] code\n\n- Next', 'l4');
});

test('C12 swapping unlike sibling blocks cannot silently change parentage', () => {
  for (const text of ['# Root\n### A\n## B', '# Root\n- A\n## B']) {
    assert.equal(getNode(text, 'l1').parentId, 'l0');
    assert.equal(getNode(text, 'l2').parentId, 'l0');
    rejected(moveNode(text, 'l1', 1));
    rejected(moveNode(text, 'l2', -1));
  }
});

test('C13 preserve Unicode intraword underscores while stripping emphasis', () => {
  assert.equal(plainLabel('订单_状态_值'), '订单_状态_值');
  assert.equal(plainLabel('**订单_ID_值** / _状态_'), '订单_ID_值 / 状态');
  assert.equal(getNode('# 订单_状态_值', 'l0').label, '订单_状态_值');
});

test('C14 first insertion preserves an empty or BOM-only file without adding LF', () => {
  for (const text of ['', '\uFEFF']) {
    for (const root of [null, 'root']) edited(addChild(text, root, 'First'), text + '# First', 'l0');
  }
});

test('C15 insert at the numbered content column before a loosely indented sibling', () => {
  const text = '1. Review\n  - Note\n2. Ship';
  const result = addChild(text, 'l0', 'New');
  edited(result, '1. Review\n   - New\n  - Note\n2. Ship', 'l1');
  assert.deepEqual(spans(result.text), [[0, 1, null], [1, 1, 'l0'], [2, 2, null], [3, 3, null]]);
});
