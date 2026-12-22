import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { buildSync } from 'esbuild';
import { applyTextareaAction, applyTextareaInput, textareaValue } from '../src/textarea.ts';

const input = (source, next, caret = next.length) =>
  applyTextareaInput(source, textareaValue(source), next, caret);

test('UI-07 typing, paste and Enter preserve the BOM and untouched line endings', () => {
  assert.equal(input('a\r\nb', 'a\nbx'), 'a\r\nbx');
  assert.equal(input('\uFEFF📝\r\nb\nc\r\n', '\uFEFF📝\nb!\nc\n', 6), '\uFEFF📝\r\nb!\nc\r\n');
  assert.equal(input('a\r\nb', 'a\nb\nc\nd'), 'a\r\nb\r\nc\r\nd');
  assert.equal(input('a\r\nb\nc\r\nd', 'a\n1\n2\nd', 5), 'a\r\n1\n2\r\nd');
  assert.equal(input('a\r\nb\nc', 'a\nb\n\nc', 4), 'a\r\nb\n\nc');
});

test('UI-07 the caret disambiguates adjacent empty lines, even when deleting between CR and LF', () => {
  assert.equal(input('a\r\n\nb', 'a\nb', 1), 'a\nb');
  assert.equal(input('a\r\n\nb', 'a\nb', 2), 'a\r\nb');
  assert.equal(textareaValue(input('a\rX\nb', 'a\n\nb', 2)), 'a\n\nb');
});

test('UI-07 Tab, Shift+Tab and formatting return LF-based selections over the original text', () => {
  const source = 'a\r\nb\nc\r\nd';
  assert.deepEqual(applyTextareaAction(source, 2, 2, 'indent'),
    { text: 'a\r\n  b\nc\r\nd', start: 4, end: 4 });
  const indent = applyTextareaAction(source, 2, 5, 'indent');
  assert.deepEqual(indent, { text: 'a\r\n  b\n  c\r\nd', start: 4, end: 9 });
  assert.deepEqual(applyTextareaAction(indent.text, indent.start, indent.end, 'outdent'),
    { text: source, start: 2, end: 5 });
  assert.deepEqual(applyTextareaAction(source, 2, 5, 'ol'),
    { text: 'a\r\n1. b\n2. c\r\nd', start: 5, end: 11 });
  assert.deepEqual(applyTextareaAction(source, 2, 5, 'bold'),
    { text: 'a\r\n**b\nc**\r\nd', start: 4, end: 7 });
  assert.equal(applyTextareaAction('\uFEFFa\r\nb', 0, 2, 'h2').text, '\uFEFF## a\r\nb');
  const fence = applyTextareaAction('a\r\nb\r\nc', 2, 3, 'fence');
  assert.deepEqual(fence, { text: 'a\r\n```text\r\nb\r\n```\r\nc', start: 10, end: 11 });
});

test('UI-07 mixed endings display the same content and selection as LF across edit ranges', () => {
  const breaks = ['\r\n', '\n', '\r'];
  const actions = ['indent', 'outdent', 'h1', 'ol', 'bold', 'link', 'fence'];
  for (const a of breaks) for (const b of breaks) for (const c of breaks) {
    for (const middle of ['', 'Y', ' ']) {
      const raw = 'X' + a + middle + b + 'Z' + c;
      const lf = textareaValue(raw);
      for (let i = 0; i <= lf.length; i++) for (let j = i; j <= lf.length; j++) {
        for (const inserted of ['x', '', '\n', 'X\nY', '\n\n']) {
          const next = lf.slice(0, i) + inserted + lf.slice(j);
          assert.equal(textareaValue(input(raw, next, i + inserted.length)), next);
        }
        for (const action of actions) {
          const result = applyTextareaAction(raw, i, j, action);
          assert.deepEqual({ ...result, text: textareaValue(result.text) }, applyTextareaAction(lf, i, j, action));
        }
      }
    }
  }
});

// Run the actual pane handlers with simulated textarea values and no browser.
for (const name of ['PlainTextPane', 'MarkdownPane']) {
  test('UI-07/08 ' + name + ' maps edits, advertises Esc and respects composition', () => {
    const code = buildSync({
      absWorkingDir: import.meta.dirname, entryPoints: ['../src/components/' + name + '.tsx'],
      bundle: true, write: false, packages: 'external', format: 'cjs', jsx: 'automatic',
    }).outputFiles[0].text;
    const jsx = (type, props) => ({ type, props });
    const modules = {
      'react/jsx-runtime': { jsx, jsxs: jsx },
      react: {
        useState: initial => [initial, () => {}], useMemo: make => make(), useId: () => 'hint',
        useRef: current => ({ current }), useLayoutEffect() {}, useCallback: fn => fn,
      },
      'markdown-it': class { renderer = { rules: {} }; render() { return ''; } },
      dompurify: { sanitize: value => value },
    };
    const module = {};
    vm.runInNewContext(code, { module, require: id => modules[id] });
    const changes = [];
    const tree = module.exports[name]({
      t: key => key, draft: 'a\r\nb', stats: { lines: 2 }, onChange: (...args) => changes.push(args),
    });
    function find(node, match) {
      if (Array.isArray(node)) return node.map(child => find(child, match)).find(Boolean);
      if (!node?.props) return;
      return match(node) ? node.props : find(node.props.children, match);
    }
    const area = find(tree, node => node.type === 'textarea');
    const hint = find(tree, node => node.props.id === area['aria-describedby']);
    assert.ok(JSON.stringify(hint.children).includes('plain.escapeHint'));
    assert.equal(area.value, 'a\nb');
    area.onChange({ target: { value: 'a\nbx', selectionStart: 4 } });
    let blurs = 0;
    const currentTarget = { selectionStart: 2, selectionEnd: 2, blur() { blurs++; } };
    const key = (key, isComposing) => area.onKeyDown({ key, currentTarget, nativeEvent: { isComposing }, preventDefault() {} });
    key('Tab', false);
    assert.deepEqual(changes, [['a\r\nbx', false], ['a\r\n  b', true]]);
    key('Escape', true);
    assert.equal(blurs, 0);
    key('Escape', false);
    assert.equal(blurs, 1);
    if (name === 'PlainTextPane') {
      const large = module.exports[name]({
        t: key => key, draft: '\n'.repeat(1_500_000), stats: { lines: 1_500_001 }, onChange() {},
      });
      const gutter = find(large, node => node.props.className === 'mm-gutter-inner');
      assert.equal(gutter.style.height, 1_500_001 * 22);
      assert.ok(gutter.children.length <= 100);
    }
  });
}
