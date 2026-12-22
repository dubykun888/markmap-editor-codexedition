import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeOutline, getNode, plainLabel } from '../model.js';

test('ATX headings follow the nearest shallower heading and span their sections', () => {
  const text = [
    'Preamble',
    '# Root',
    'intro',
    '### First',
    '###### Detail',
    'body',
    '',
    '## Second',
    'text',
    '# Other',
  ].join('\n');
  const { nodes, byLine } = analyzeOutline(text);
  assert.deepEqual(nodes.map(n => [n.id, n.level, n.parentId, n.endLine]), [
    ['l1', 1, null, 8],
    ['l3', 3, 'l1', 5],
    ['l4', 6, 'l3', 5],
    ['l7', 2, 'l1', 8],
    ['l9', 1, null, 9],
  ]);
  assert.deepEqual(nodes.map(n => n.children.map(c => c.id)), [
    ['l3', 'l7'], ['l4'], [], [], [],
  ]);
  for (const n of nodes) {
    assert.equal(n.kind, 'heading');
    assert.equal(n.task, null);
    assert.equal(byLine[n.line], n);
    for (const child of n.children) assert.equal(byLine[child.line], child);
  }
  assert.deepEqual(Object.keys(byLine), ['1', '3', '4', '7', '9']);
});

test('CRLF and YAML retain source offsets for markmap-lib payload.lines', () => {
  const text = [
    '---', 'title: Demo', 'tags:', '- hidden', '# ignored', '---', '',
    '# Root', '', '## Tasks', '', '- [ ] Todo', '  - [x] Done', '',
    '## Final', '', '1. Numbered', '2. Next',
  ].join('\r\n');
  // Captured from markmap-lib 0.18.13. Only the first coordinate is a node key.
  const payloads = ['7,8', '9,10', '11,14', '12,14', '14,15', '16,17', '17,18'];
  const { nodes, byLine, stats } = analyzeOutline(text);
  assert.deepEqual(nodes.map(n => n.line), payloads.map(p => Number(p.split(',')[0])));
  assert.deepEqual(payloads.map(p => byLine[p.split(',')[0]].label),
    ['Root', 'Tasks', 'Todo', 'Done', 'Final', 'Numbered', 'Next']);
  assert.equal(byLine[11].parentId, 'l9');
  assert.equal(byLine[12].parentId, 'l11');
  assert.equal(byLine[11].endLine, 12);
  assert.equal(stats.headings, 3);
  assert.equal(stats.tasks, 2);
  assert.equal(stats.done, 1);
  assert.equal(stats.lines, 18);
  assert.equal(stats.chars, text.length);
});

test('mixed list markers use indentation and include continuation lines', () => {
  const text = [
    '1) Top',
    '   continuation',
    '   * [ ] **child**',
    '     + [X] deep',
    '       more',
    '   * sibling',
    '2) Next',
    '   - [x] done',
    '   - [x](url)',
    '',
    'Outside the list.',
  ].join('\n');
  const { nodes, byLine, stats } = analyzeOutline(text);
  assert.ok(nodes.every(n => n.kind === 'list'));
  assert.deepEqual(nodes.map(n => [n.line, n.endLine, n.parentId, n.level, n.task]), [
    [0, 5, null, 1, null],
    [2, 4, 'l0', 2, 'todo'],
    [3, 4, 'l2', 3, 'done'],
    [5, 5, 'l0', 2, null],
    [6, 8, null, 1, null],
    [7, 7, 'l6', 2, 'done'],
    [8, 8, 'l6', 2, null],
  ]);
  assert.equal(byLine[2].rawLabel, '**child**');
  assert.equal(byLine[2].label, 'child');
  assert.equal(byLine[8].label, 'x');
  assert.equal(stats.tasks, 3);
  assert.equal(stats.done, 2);
});

test('fences require matching delimiters of sufficient length, even inside lists', () => {
  const text = [
    '# Visible',
    '````md',
    '# hidden',
    '```',
    '- [x] hidden',
    '~~~~',
    '1. hidden',
    '`````',
    '- visible',
    '  ~~~js',
    '  * [ ] hidden',
    '  ~~~ trailing text',
    '  ## hidden',
    '  ~~~',
    '- visible again',
    '```',
    '# unclosed',
  ].join('\n');
  const { nodes, byLine, stats } = analyzeOutline(text);
  assert.deepEqual(nodes.map(n => n.line), [0, 8, 14]);
  assert.equal(byLine[8].endLine, 13);
  assert.equal(stats.headings, 1);
  assert.equal(stats.tasks, 0);
});

test('thematic breaks, marker lookalikes and inline hashes are distinguished', () => {
  const text = [
    'Before', '---', '***', '- - -', '* * *', '_______', '#no-space',
    '####### too deep', '1.without-space', '+plus', '  ## **C#** ###  ', '# C#',
  ].join('\n');
  assert.deepEqual(analyzeOutline(text).nodes.map(n => [n.line, n.rawLabel, n.label]),
    [[10, '**C#**', 'C#'], [11, 'C#', 'C#']]);
});

test('plainLabel unwraps inline Markdown and keeps literal punctuation', () => {
  assert.equal(plainLabel('**粗体** / *italic* / _em_ / `code`'), '粗体 / italic / em / code');
  assert.equal(plainLabel('[**read** me](https://example.org)'), 'read me');
  assert.equal(plainLabel('file_name_v2 + 2 * 3'), 'file_name_v2 + 2 * 3');
  assert.equal(plainLabel('`**literal**`'), '**literal**');
  assert.equal(plainLabel(''), '');
});

test('getNode resolves exact source-line IDs only', () => {
  const text = 'intro\n# 标题\n- item';
  assert.deepEqual(getNode(text, 'l1'), analyzeOutline(text).nodes[0]);
  for (const bad of ['l0', 'l3', 'l1suffix', '1', 'root', null]) {
    assert.equal(getNode(text, bad), null);
  }
});

test('stats cover prose and empty input independently of the outline', () => {
  const text = 'one two\nthree';
  assert.deepEqual(analyzeOutline(text).stats, {
    chars: text.length, words: 3, lines: 2, headings: 0, tasks: 0, done: 0, readingMinutes: 1,
  });
  const { stats, nodes } = analyzeOutline('');
  assert.deepEqual(nodes, []);
  assert.equal(stats.lines, 1);
  assert.equal(stats.words, 0);
  assert.equal(stats.chars, 0);
  assert.equal(stats.headings, 0);
  assert.equal(stats.tasks, 0);
  assert.equal(stats.done, 0);
});
