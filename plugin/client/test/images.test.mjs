import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { Transformer, builtInPlugins } from 'markmap-lib';
import { A, file, mount } from './page-harness.mjs';

const module_ = { exports: {} };
const source = buildSync({
  absWorkingDir: import.meta.dirname,
  entryPoints: ['../src/images.ts'],
  bundle: true, write: false, format: 'cjs', platform: 'node',
}).outputFiles[0].text;
new Function('module', 'exports', source)(module_, module_.exports);
const images = module_.exports;

const BASE = 'http://127.0.0.1:60854/app/';
const DOC = 'C:\\work\\notes\\map.md';

function queriedPath(url) {
  assert.ok(url.startsWith('http://127.0.0.1:60854/app/api/file?path='));
  return new URL(url).searchParams.get('path');
}

test('local image paths resolve relative to the document through the authenticated file route', () => {
  const url = images.resolveMarkdownImageUrl(
    BASE, DOC, './pics/%E7%A4%BA%E6%84%8F%20map.png?size=thumbnail#view'
  );
  assert.equal(queriedPath(url), 'C:\\work\\notes\\./pics/示意 map.png');

  assert.equal(queriedPath(images.resolveMarkdownImageUrl(BASE, DOC, '../shared/a.png')),
    'C:\\work\\notes\\../shared/a.png');
  assert.equal(queriedPath(images.resolveMarkdownImageUrl(BASE, DOC, '/home/me/a.png')), '/home/me/a.png');
  assert.equal(queriedPath(images.resolveMarkdownImageUrl(BASE, DOC, 'C:%5Cwork%5Cpic.png')),
    'C:\\work\\pic.png');
});

test('remote images stay authored URLs while unsupported schemes and malformed paths are rejected', () => {
  assert.equal(images.resolveMarkdownImageUrl(BASE, DOC, 'https://example.com/a.png?x=1&y=2'),
    'https://example.com/a.png?x=1&y=2');
  assert.equal(images.resolveMarkdownImageUrl(BASE, DOC, 'http://example.com/a.png'), 'http://example.com/a.png');
  for (const bad of [
    'data:image/png;base64,AAAA', 'file:///C:/a.png', 'javascript:alert(1)',
    'blob:https://example.com/id', '//cdn.example.com/a.png', 'bad%E0%A4%A.png', '?size=1', '',
  ]) {
    assert.equal(images.resolveMarkdownImageUrl(BASE, DOC, bad), undefined, bad);
  }
  assert.equal(images.resolveMarkdownImageUrl(BASE, null, './a.png'), undefined);
  assert.equal(images.resolveMarkdownImageUrl(BASE, DOC, '//server/share/a.png'), undefined);
  assert.equal(images.resolveMarkdownImageUrl('ftp://127.0.0.1/', DOC, './a.png'), undefined);
});

test('fileMediaUrl keeps the session prefix and drops the editor query', () => {
  assert.equal(images.fileMediaUrl(BASE + '?file=secret.md&mode=text', 'C:\\work\\a.png'),
    BASE + 'api/file?path=C%3A%5Cwork%5Ca.png');
  assert.equal(images.fileMediaUrl(BASE, 'relative.png'), undefined);
  assert.equal(images.fileMediaUrl(BASE, '\\\\server\\share\\a.png'), undefined);
  assert.equal(images.fileMediaUrl(BASE, 'C:\\work\\a\u0000.png'), undefined);
});

test('HTML image rewriting decodes entities, escapes rewrites and removes unresolved src', () => {
  const calls = [];
  const html = '<p>A <img src="assets/a%20b.png" alt="A"> and <img alt="b" src="../b&amp;c.png?x=1">.</p>'
    + '<span data-src="keep.png"></span>';
  const output = images.rewriteHtmlImageSources(html, destination => {
    calls.push(destination);
    if (destination === 'assets/a%20b.png') return 'http://files.test/api/file?path=x&y=1';
    return undefined;
  });
  assert.deepEqual(calls, ['assets/a%20b.png', '../b&c.png?x=1']);
  assert.match(output, /<img src="http:\/\/files\.test\/api\/file\?path=x&amp;y=1" alt="A">/);
  assert.match(output, /<img alt="b" >/);
  assert.match(output, /<span data-src="keep\.png"><\/span>/);
  assert.doesNotMatch(output, /b&amp;c\.png/);
});

test('the image-atlas sample produces the markmap <img> shapes the rewriter expects', () => {
  const sample = readFileSync(new URL('../../samples/image-atlas.md', import.meta.url), 'utf8');
  const transformer = new Transformer(builtInPlugins.filter(p => ['frontmatter', 'checkbox', 'sourceLines'].includes(p.name)));
  const { root } = transformer.transform(sample);
  const imageHtml = [];
  (function walk(node) {
    if (node.content.includes('<img')) imageHtml.push(node.content);
    for (const child of node.children) walk(child);
  })(root);
  assert.equal(imageHtml.length, 3);
  assert.ok(imageHtml.some(html => html.includes('src="assets/atlas-example.svg"')));
  assert.ok(imageHtml.some(html => html.includes('src="assets/atlas-badge.svg"')));
  const resolve = destination => images.resolveMarkdownImageUrl(BASE, DOC, destination);
  const rewritten = images.rewriteHtmlImageSources(imageHtml[0], resolve);
  assert.ok(rewritten.includes('/api/file?path='));
  assert.ok(rewritten.includes('atlas-example.svg'));
});

test('rewrites only src and treats URL replacement characters literally', () => {
  const input = `<img data-src="fake.png" alt="a > b src='alt.png'" src="real.png">`;
  let calls = 0;
  const output = images.rewriteHtmlImageSources(input, value => {
    calls++;
    assert.equal(value, 'real.png');
    return 'https://example.org/$&.png';
  });
  assert.equal(calls, 1);
  assert.equal(output, input.replace('real.png', () => 'https://example.org/$&amp;.png'));
});

test('embedded image URLs are non-network placeholders regardless of the host origin', () => {
  const embedded = {};
  new Function('module', 'document', source)(embedded, {
    documentElement: { hasAttribute: key => key === 'data-mcp-app' },
  });
  const imageUrl = embedded.exports.resolveMarkdownImageUrl('https://host.example/app', DOC, 'assets/a.png');
  assert.equal(imageUrl, 'markmap-local:/api/file?path=' + encodeURIComponent('C:\\work\\notes\\assets/a.png'));
});

test('standalone image paragraphs fold into the preceding heading without moving line numbers', () => {
  const sample = readFileSync(new URL('../../samples/image-atlas.md', import.meta.url), 'utf8');
  const lineCount = sample.split('\n').length;
  const prepared = images.inlineStandaloneImages(sample);
  const lines = prepared.split('\n');
  assert.equal(lines.length, lineCount);
  assert.equal(lines[7], '## 图片作为子主题 ![分支插画](assets/atlas-example.svg)');
  assert.equal(lines[9], '');

  const transformer = new Transformer(builtInPlugins.filter(p => ['frontmatter', 'checkbox', 'sourceLines'].includes(p.name)));
  const { root } = transformer.transform(prepared);
  let imageNodes = 0;
  (function walk(node) {
    if (node.payload?.tag === 'img') imageNodes++;
    for (const child of node.children) walk(child);
  })(root);
  assert.equal(imageNodes, 0, 'the fragile synthetic img branch is not used for the sample');
  const imageOwner = root.children.find(node => node.payload?.lines === '7,8');
  assert.match(imageOwner.content, /<img src="assets\/atlas-example\.svg"/);

  // Even after adding a real child topic under the image-bearing heading, the
  // image remains inline in the parent rather than disappearing with the drop.
  const edited = prepared.replace('\n\n## 写法备忘', '\n\n### 新子主题\n\n## 写法备忘');
  const withChild = transformer.transform(images.inlineStandaloneImages(edited)).root;
  const owner = withChild.children.find(node => node.payload?.lines === '7,8');
  assert.match(owner.content, /<img src="assets\/atlas-example\.svg"/);
  assert.equal(owner.children[0].payload?.lines, '11,12');
});

test('a standalone image child does not disable Xmind editing of its heading', async t => {
  const source = '# Root\n\n## 图主题\n\n![示意图](assets/pic.png)\n\n## Next';
  const ui = await mount(t, file(A, source, 'r0'), 'mindmap');
  ui.find('图主题').onClick();
  const stage = ui.find('map.stageA11y');
  assert.ok(stage?.onKeyDown);
  const event = {
    key: 'Tab', keyCode: 0, nativeEvent: { isComposing: false }, target: null,
    altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() {},
  };
  stage.onKeyDown(event);
  assert.equal(event.defaultPrevented, true);
  const draft = ui.find('MindmapPane').draft;
  assert.match(draft, /### map\.newChildDefault/);
  assert.ok(draft.includes('![示意图](assets/pic.png)'));
  assert.equal(ui.find('mm-node-title-input').value, 'map.newChildDefault');
});
