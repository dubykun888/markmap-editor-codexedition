import { appRpc, isApp } from './bridge';
import type {
  BootstrapResult,
  ListResult,
  OpenResult,
  StatResult,
} from './types';

export class RpcError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(code: string, message: string, details: Record<string, unknown> = {}) {
    super(message || code);
    this.name = 'RpcError';
    this.code = code;
    this.details = details;
  }
}

function getRpcUrl(): string {
  const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : window.location.href;
  return new URL('api/markmap/rpc', base).href;
}

async function browserRpc(
  method: string,
  params: Record<string, unknown>,
  signal?: AbortSignal
): Promise<unknown> {
  const response = await fetch(getRpcUrl(), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ method, params }),
    signal,
  });
  try {
    return await response.json();
  } catch {
    throw new RpcError('INVALID_REQUEST', `HTTP ${response.status}`);
  }
}

async function rpcCall<T>(
  method: string,
  params: Record<string, unknown>,
  signal?: AbortSignal
): Promise<T> {
  let data: any;
  try {
    data = await (isApp ? appRpc : browserRpc)(method, params, signal);
  } catch (err: unknown) {
    if (err instanceof RpcError || (err instanceof DOMException && err.name === 'AbortError')) {
      throw err;
    }
    throw new RpcError('NETWORK', err instanceof Error ? err.message : 'Network error');
  }

  if (!data || typeof data !== 'object') {
    throw new RpcError('INVALID_REQUEST', 'Malformed RPC response');
  }

  if (data.ok === true) {
    return data.result as T;
  }

  const errObj = data.error ?? {};
  throw new RpcError(
    typeof errObj.code === 'string' ? errObj.code : 'IO_ERROR',
    typeof errObj.message === 'string' ? errObj.message : 'Operation failed',
    errObj.details && typeof errObj.details === 'object' ? errObj.details : {}
  );
}

export const api = {
  pdfFont(characters: string): Promise<{ glyphs: [number, number][]; length: number; data: string }> {
    return rpcCall('pdfFont', { characters });
  },

  exportMap(params: { path: string; format: 'png' | 'pdf'; data: string }): Promise<{ path: string }> {
    return rpcCall('export', params);
  },

  bootstrap(signal?: AbortSignal): Promise<BootstrapResult> {
    return rpcCall<BootstrapResult>('bootstrap', {}, signal);
  },

  list(root: string, signal?: AbortSignal): Promise<ListResult> {
    return rpcCall<ListResult>('list', { root }, signal);
  },

  open(path: string, signal?: AbortSignal): Promise<OpenResult> {
    return rpcCall<OpenResult>('open', { path }, signal);
  },

  stat(path: string, signal?: AbortSignal): Promise<StatResult> {
    return rpcCall<StatResult>('stat', { path }, signal);
  },

  save(
    params: { path: string; text: string; expectedRevision: string | null; force?: boolean },
    signal?: AbortSignal
  ): Promise<OpenResult> {
    const payload: Record<string, unknown> = {
      path: params.path,
      text: params.text,
      expectedRevision: params.expectedRevision,
    };
    if (typeof params.force === 'boolean') {
      payload.force = params.force;
    }
    return rpcCall<OpenResult>('save', payload, signal);
  },

  create(
    params: { root: string; relativePath: string; text: string },
    signal?: AbortSignal
  ): Promise<OpenResult> {
    return rpcCall<OpenResult>('create', params, signal);
  },
};
