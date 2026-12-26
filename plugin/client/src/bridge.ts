import { version } from '../../plugin.json';

// MCP Apps postMessage transport for the embedded build only. Browser mode
// never registers a message handler, even when loaded in an iframe.
export const isApp = typeof document !== 'undefined' &&
  document.documentElement?.hasAttribute?.('data-mcp-app') === true;

type Launch = { file?: string; mode?: 'text' | 'markdown' | 'mindmap'; lang?: 'zh' | 'en' };
type Reply = (value: unknown, error?: Error) => void;

let origin: string | undefined;
let session: string | undefined;
let draftSupported = false;
let sequence = 0;
let connection: Promise<Launch> | undefined;
let stopImages: (() => void) | undefined;
// Retain a reference to the existing Blob while the image is displayed.
// This lets PDF export reuse local SVG sources without another MCP call.
const localImages = new WeakMap<HTMLImageElement, { source: string; blob: Blob }>();
export const localImage = (img: HTMLImageElement) => localImages.get(img);
const pending = new Map<number | 'launch', Reply>();
let hostTheme: 'dark' | 'light' | undefined;

// Codex can have a different appearance from the OS or embedded browser.
export function syncTheme(): void {
  document.documentElement.dataset.mmTheme = hostTheme ??
    (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

function readTheme(value: unknown) {
  if (value !== 'light' && value !== 'dark') return;
  hostTheme = value;
  syncTheme();
}

function post(message: object) {
  // The first handshake and sandboxed hosts with an opaque origin require '*'.
  window.parent.postMessage({ jsonrpc: '2.0', ...message }, origin && origin !== 'null' ? origin : '*');
}

function receive(event: MessageEvent) {
  const data = event.data;
  if (event.source !== window.parent || (origin !== undefined && origin !== event.origin) ||
      data?.jsonrpc !== '2.0') return;

  if (data.method === undefined && typeof data.id === 'number' && pending.has(data.id)) {
    if (data.error) {
      pending.get(data.id)!(undefined, new Error(data.error.message || 'MCP request failed'));
    } else if (data.result && typeof data.result === 'object') {
      origin ??= event.origin;
      pending.get(data.id)!(data.result);
    }
  } else if (data.method === 'ui/notifications/host-context-changed') {
    readTheme(data.params?.theme);
  } else if (data.method === 'ui/notifications/tool-result') {
    pending.get('launch')?.(data.params);
  } else if (data.method === 'ui/notifications/tool-cancelled') {
    pending.get('launch')?.(undefined, new Error('Markmap launch cancelled'));
  } else if (data.method === 'ui/resource-teardown') {
    post({ id: data.id, result: {} });
    disconnect();
  } else if (data.method === 'ping') {
    post({ id: data.id, result: {} });
  }
}

function disconnect() {
  session = undefined;
  connection = undefined;
  origin = undefined;
  draftSupported = false;
  hostTheme = undefined;
  window.removeEventListener('message', receive);
  stopImages?.();
  for (const reply of pending.values()) reply(undefined, new Error('MCP App disconnected'));
}

function request(method: string, params: object, signal?: AbortSignal): Promise<any> {
  // The initialized notification has no JSON-RPC id. Its corresponding
  // tool-result notification supplies the initial document exactly once.
  const id = method === 'ui/notifications/initialized' ? 'launch' : ++sequence;
  return new Promise((resolve, reject) => {
    const reply: Reply = (value, error) => {
      pending.delete(id);
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve(value);
    };
    const abort = () => reply(undefined, new DOMException('Request aborted', 'AbortError'));
    const timeout = setTimeout(() => reply(undefined, new Error(`MCP timeout: ${method}`)), 60_000);
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort);
    pending.set(id, reply);
    try {
      post(id === 'launch' ? { method, params } : { method, params, id });
    } catch (err) {
      reply(undefined, err instanceof Error ? err : new Error(String(err)));
    }
  });
}

async function initialize(): Promise<Launch> {
  if (!isApp || window.parent === window) throw new Error('Missing MCP Apps host');
  window.addEventListener('message', receive);
  const host = await request('ui/initialize', {
    protocolVersion: '2026-01-26',
    appInfo: { name: 'Markmap Editor', version },
    appCapabilities: {},
  });
  readTheme(host.hostContext?.theme);
  const capability = host.hostCapabilities?.experimental?.['openai/message'];
  let tool = await request('ui/notifications/initialized', {});
  let launch = tool?._meta?.markmap;
  if (launch?.fileEntry === true && !launch.file && !tool.isError) {
    tool = await request('tools/call', { name: 'markmap_bind', arguments: {} });
    launch = tool._meta?.markmap;
  }
  if (tool?.isError || typeof launch?.session !== 'string' || !launch.session) {
    throw new Error(tool?.content?.[0]?.text || 'Missing Markmap session');
  }
  session = launch.session;
  draftSupported = capability !== null && typeof capability === 'object' && !Array.isArray(capability);
  const { file, mode, lang } = launch;
  return { file, mode, lang };
}

export function connectApp(): Promise<Launch> {
  return connection ??= initialize().catch(error => {
    disconnect();
    throw error;
  });
}

export async function appRpc(method: string, params: Record<string, unknown>, signal?: AbortSignal) {
  if (!session) throw new Error('Missing Markmap session');
  const result = await request('tools/call', {
    name: 'markmap_rpc', arguments: { session, method, params },
  }, signal);
  if (typeof result.structuredContent?.ok !== 'boolean') {
    throw new Error(result.content?.[0]?.text || 'Malformed Markmap response');
  }
  return result.structuredContent;
}

export function canQuote(): boolean {
  return draftSupported;
}

export async function quoteDraft(text: string): Promise<boolean> {
  // Standard ui/message sends immediately. Only a host advertising the
  // OpenAI extension can guarantee that this stays in the active draft.
  if (!canQuote() || !text.trim()) return false;
  try {
    const result = await request('ui/message', {
      role: 'user',
      content: [{ type: 'text', text, _meta: { 'openai/title': 'Markmap' } }],
      _meta: { 'openai/message': { target: 'active', send: false } },
    });
    return !result.isError;
  } catch {
    return false;
  }
}

// Local paths are encoded in a non-network placeholder by images.ts. A
// normal img.src replacement also triggers Markmap's load/relayout handler.
export function observeImages(): void {
  if (!isApp || stopImages) return;
  const images = new Map<HTMLImageElement, { src: string; controller: AbortController }>();
  function release(img: HTMLImageElement) {
    const item = images.get(img)!;
    item.controller.abort();
    if (item.src.startsWith('blob:')) URL.revokeObjectURL(item.src);
    localImages.delete(img);
    images.delete(img);
  }
  async function load(img: HTMLImageElement) {
    const src = img.getAttribute('src');
    if (!src?.startsWith('markmap-local:/api/file?path=') || images.has(img)) return;
    const path = new URL(src).searchParams.get('path');
    if (!path) return;
    const item = { src, controller: new AbortController() };
    images.set(img, item);
    try {
      const { ok, result } = await appRpc('image', { path }, item.controller.signal);
      if (!ok || !result?.mimeType?.startsWith('image/') || !img.isConnected ||
          img.getAttribute('src') !== src || images.get(img) !== item) return;
      const binary = atob(result.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: result.mimeType });
      localImages.set(img, { source: src, blob });
      item.src = URL.createObjectURL(blob);
      img.src = item.src;
    } catch {
      // Preserve the image's alt text when the session cannot read the file.
    }
  }
  function refresh() {
    for (const [img, item] of images) {
      if (!img.isConnected || img.getAttribute('src') !== item.src) release(img);
    }
    document.body.querySelectorAll<HTMLImageElement>('img[src^="markmap-local:"]').forEach(load);
  }
  const observer = new MutationObserver(refresh);
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['src'] });
  stopImages = () => {
    observer.disconnect();
    for (const img of images.keys()) release(img);
    stopImages = undefined;
  };
  refresh();
}
