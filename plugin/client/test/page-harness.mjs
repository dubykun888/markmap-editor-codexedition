// Deterministic component tests. No browser, real timers or filesystem RPCs.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { setImmediate } from 'node:timers/promises';
import { buildSync } from 'esbuild';
import { Transformer, builtInPlugins } from 'markmap-lib';
import MarkdownIt from 'markdown-it';

const page = new vm.Script(buildSync({
  absWorkingDir: import.meta.dirname,
  entryPoints: ['../src/components/MarkmapPage.tsx'],
  bundle: true, write: false, format: 'cjs', jsx: 'automatic',
  packages: 'external', loader: { '.css': 'text' },
}).outputFiles[0].text);

export const A = 'D:\\notes\\A.md';
export const B = 'D:\\notes\\B.md';
export const file = (path, text, revision = text) => ({
  path, name: path.split('\\').pop(), text, revision, size: text.length, mtimeMs: 1,
});

// Mount the page, inspector and recovery controls with no browser or SVG.
// Drive other controls through props. Batch state updates until the next read.
export async function mount(ctx, initial = file(A, '# A'), mode = 'text', storage, pageProps = {},
  roots = [{ kind: 'samples', path: 'D:\\samples' }]) {
  const cells = [], effects = [], requests = [], clipboard = [];
  let cursor, tree, mapKey, dirty = true;
  const jsx = (type, props, key) => ({ type, props, key });
  const cell = () => cells[cursor++] ??= {};
  function useMemo(factory, deps) {
    const slot = cell();
    if (!deps || slot.deps?.length !== deps.length ||
        deps.some((v, i) => !Object.is(v, slot.deps[i]))) {
      slot.value = factory();
      slot.deps = deps;
    }
    return slot.value;
  }
  function useEffect(run, deps) {
    const slot = cell();
    useMemo(() => effects.push(() => {
      slot.cleanup?.();
      slot.cleanup = run();
    }), deps);
  }
  const react = {
    useMemo, useEffect, useLayoutEffect: useEffect,
    useImperativeHandle: (ref, init, deps) => useEffect(() => {
      ref.current = init();
      return () => { ref.current = null; };
    }, deps),
    useCallback: (fn, deps) => useMemo(() => fn, deps),
    useRef: current => useMemo(() => ({ current }), []),
    useState: initial => {
      const slot = cell();
      if (!('value' in slot)) slot.value = typeof initial === 'function' ? initial() : initial;
      slot.set ??= action => {
        const next = typeof action === 'function' ? action(slot.value) : action;
        if (!Object.is(next, slot.value)) dirty = true;
        slot.value = next;
      };
      return [slot.value, slot.set];
    },
  };
  const unmount = () => cells.splice(0).forEach(slot => slot.cleanup?.());
  ctx.after(unmount);
  const window = Object.assign(new EventTarget(), {
    innerWidth: 1200,
    location: new URL('http://127.0.0.1:48000/session/?lang=en'),
    history: { replaceState: (_, __, url) => { window.location = new URL(url); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    localStorage: storage ?? { getItem: key => key.endsWith('.mode.v1') ? mode : null },
    setInterval() {}, clearInterval() {}, setTimeout() {}, clearTimeout() {},
  });
  const document = new EventTarget();
  Object.defineProperty(document, 'baseURI', { get: () => window.location.href });
  const navigator = { clipboard: { writeText: async value => clipboard.push(value) } };
  // Exercise the actual Markdown transformer, with a recorder in place of SVG rendering.
  const renderer = {
    svg: { interrupt() {}, call(method, arg) { method(this, arg); } },
    zoom: {
      on(_, listener) { this.listener = listener; },
      transform(_, transform) { renderer.restored = transform; },
    },
    setOptions() {}, renderData() {}, destroy() {}, async fit() {},
    async setData(root) { this.root = root; },
  };
  const module = {};
  const modules = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'markmap-lib': { Transformer, builtInPlugins },
    'markmap-view': { Markmap: { create: () => renderer } },
    dompurify: { sanitize: text => text }, 'markdown-it': MarkdownIt,
  };
  page.runInNewContext({
    module, window, document, URL, AbortController, DOMException,
    navigator,
    require: id => modules[id],
    MutationObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame() {}, cancelAnimationFrame() {},
    // Deliver even aborted requests. A response may already be queued at cancellation.
    fetch: (url, { body }) => new Promise(resolve => {
      assert.equal(url, 'http://127.0.0.1:48000/session/api/markmap/rpc');
      requests.push({ ...JSON.parse(body), reply: payload => resolve({ json: () => payload }) });
    }),
  });
  const t = key => key;
  function* elements(node) {
    if (Array.isArray(node)) {
      for (const child of node) yield* elements(child);
    } else if (node?.props) {
      yield node;
      yield* elements(node.props.children);
    }
  }
  function find(name) {
    for (let renders = 0; dirty; renders++) {
      assert.ok(renders < 20, 'render loop');
      dirty = false;
      cursor = 0;
      tree = [...elements(module.exports.MarkmapPage({ t, ...pageProps }))];
      const map = tree.find(node => node.type.name === 'MindmapPane');
      if (map?.key !== mapKey) cells.splice(cursor).forEach(slot => slot.cleanup?.());
      mapKey = map?.key;
      if (map) {
        tree.push(...elements(map.type(map.props)));
        const svg = tree.find(node => node.type === 'svg');
        svg.props.ref.current ??= Object.assign(new EventTarget(), { querySelectorAll: () => [] });
      }
      for (const { type, props } of tree) {
        if (type.name === 'RecoveryNotice' || type.name === 'RecoveryFile') {
          tree.push(...elements(type(props)));
        }
      }
      cells.splice(cursor).forEach(slot => slot.cleanup?.());
      effects.splice(0).forEach(run => run());
    }
    return tree.find(({ type, props }) =>
      type.name === name || props.id === name || props['aria-label'] === name ||
      (type === 'button' && (props.title === name || props.children === name ||
        [...elements(props.children)].some(child => child.props.children === name)))
    )?.props;
  }
  function take(method, path) {
    const request = requests.shift();
    assert.equal(request?.method, method);
    if (path) assert.equal(request.params.path, path);
    const respond = async payload => {
      request.reply(payload);
      await setImmediate(); // Drain fetch, JSON and the handler's promise continuations.
    };
    return {
      params: request.params,
      ok: result => respond({ ok: true, result }),
      fail: (code, details) => respond({ ok: false, error: { code, details } }),
    };
  }
  const top = () => find('TopBar');
  const edit = text => find('PlainTextPane').onChange(text);
  const open = path => {
    top().onOpenModal();
    find('OpenFileModal').onSelectPath(path);
    return take('open', path);
  };
  const poll = () => {
    const { path } = top().doc;
    window.dispatchEvent(new Event('focus'));
    return take('stat', path);
  };
  const shortcut = (key, options = {}) => {
    top();
    window.dispatchEvent(Object.assign(new Event('keydown'), {
      key, ctrlKey: true, shiftKey: options.shiftKey === true,
    }));
  };
  // Attach a minimal focus model to the current UnsavedDialog for one interaction.
  function dialog() {
    top();
    const unsaved = tree.find(node => node.type.name === 'UnsavedDialog');
    const frame = unsaved.type(unsaved.props);
    const backdrop = frame.type(frame.props);
    const controls = [...elements(backdrop)]
      .filter(({ type, props }) => type === 'button' && !props.disabled)
      .map(({ props }) => ({ ...props, focus() { document.activeElement = this; } }));
    backdrop.props.children.props.ref.current = {
      closest: () => null,
      contains: el => controls.includes(el),
      querySelector: () => controls.find(control => !control['data-close-btn']),
      querySelectorAll: () => controls,
    };
    effects.splice(0).forEach(run => run());
    return {
      controls,
      get active() { return document.activeElement; },
      key: (key, shiftKey = false) => document.dispatchEvent(
        Object.assign(new Event('keydown', { cancelable: true }), { key, shiftKey })
      ),
      clickBackdrop: () => backdrop.props.onMouseDown({
        target: backdrop, currentTarget: backdrop, preventDefault() {},
      }),
    };
  }
  top();
  await take('bootstrap').ok({ roots });
  if (initial) {
    find('WelcomeView').onOpenPath(initial.path);
    await take('open', initial.path).ok(initial);
  }
  return { top, edit, open, poll, shortcut, find, take, requests, clipboard, dialog, renderer, unmount, document, window, navigator };
}
