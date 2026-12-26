import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { HostError, asHostError } from '../host/errors.js'
import { readImage } from '../host/files.js'
import { pathKey } from '../host/paths.js'
import { dispatch } from '../host/server.js'
import { exportMap } from './export.mjs'
import { workspace, languages, modes, samples } from './workspace.mjs'

export const editor = {
  uri: 'ui://markmap/editor.html',
  name: 'Markmap Editor',
  mimeType: 'text/html;profile=mcp-app',
  _meta: {
    'openai/ui': { availableDisplayModes: ['fullscreen', 'inline'], preferredDisplayMode: 'fullscreen' },
    ui: {
      prefersBorder: false,
      permissions: { clipboardWrite: {} },
      csp: { resourceDomains: ['https:', 'http:', 'blob:', 'data:'], connectDomains: [] }
    }
  }
}

export async function readEditor() {
  const source = await readFile(new URL('../client/dist/client.js', import.meta.url), 'utf8')
  // Script text is build output only. Paths, tokens and document text are
  // delivered after the host handshake and never interpolated into HTML.
  const text = `<!doctype html><html data-mcp-app lang="zh"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Markmap Editor</title>
</head><body><div id="root"></div><script>${source.replace(/<\/script/gi, '<\\/script')}</script></body></html>`
  return { ...editor, text }
}

const string = { type: 'string', minLength: 1 }
function schema(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}
const appOnly = { ui: { visibility: ['app'] } }
function surface(entrypoint, visibility) {
  return {
    ui: { resourceUri: editor.uri, visibility },
    'openai/ui': { entrypoints: [entrypoint], preferredDisplayMode: 'fullscreen' }
  }
}
export const tools = [
  {
    name: 'open_markmap', title: 'Markmap Editor',
    description: 'Open the interactive local Markdown mind map editor. Pass the absolute project directory as workspace and optionally a file inside it. Opens a UI without returning the file contents.',
    inputSchema: schema({
      workspace: { ...string, description: 'Absolute directory selected by the user for editing' },
      file: { ...string, description: 'Existing Markdown or text file. Relative paths use workspace.' },
      sample: { type: 'string', enum: samples },
      mode: { type: 'string', enum: modes }, lang: { type: 'string', enum: languages },
      documents: { type: 'boolean', description: 'Also include the user’s Documents folder if requested.' }
    }),
    _meta: surface({ type: 'thread' }, ['model', 'app'])
  },
  {
    name: 'markmap_file', title: 'Markmap Editor',
    description: 'Open the file selected in the desktop file viewer.',
    inputSchema: schema({ file: schema({ name: string, resourceUri: string }, ['name', 'resourceUri']) }, ['file']),
    _meta: surface({ type: 'file', extensions: ['.md', '.markdown', '.mdown', '.mkd'] }, ['app'])
  },
  {
    name: 'markmap_bind', title: 'Bind Markmap file',
    description: 'Resolve the active viewer document from desktop-provided resource metadata.',
    inputSchema: schema({}), _meta: appOnly
  },
  {
    name: 'markmap_rpc', title: 'Markmap document operations',
    description: 'Local file operations for an existing editor session.',
    inputSchema: schema({
      session: string, method: { type: 'string', enum: ['bootstrap', 'open', 'list', 'stat', 'save', 'create', 'image', 'export', 'pdfFont'] },
      params: { type: 'object' }
    }, ['session', 'method', 'params']),
    _meta: appOnly
  }
]

function message(text) {
  return { type: 'text', text }
}

function launch(markmap) {
  // The capability is visible to the app only, never in model-facing content.
  return { content: [message('Markmap Editor')], _meta: { markmap } }
}

async function appRequest(scoped, method, params) {
  if (!scoped) throw new HostError('FORBIDDEN')
  const { roots, grantedFile } = scoped
  if (method !== 'export' && Buffer.byteLength(JSON.stringify({ method, params })) > 2_000_000) {
    throw new HostError('TOO_LARGE')
  }
  if (method === 'image') {
    const { mimeType, bytes } = await readImage(roots, params?.path)
    return { mimeType, data: bytes.toString('base64') }
  }
  let allowed = roots
  // A file handler grants one document. Do not turn an opaque host URI
  // into permission to enumerate or edit neighboring documents.
  if (grantedFile && method !== 'bootstrap') {
    const project = roots.find(r => r.kind === 'workspace')
    if (method === 'list' && params?.root === project.path) {
      const info = await dispatch({ method: 'stat', params: { path: grantedFile } }, roots)
      const name = path.basename(grantedFile)
      const files = info.exists ? [{ ...info, name, relativePath: name }] : []
      return { root: project.path, files, truncated: false }
    }
    if (typeof params?.path !== 'string' || pathKey(grantedFile) !== pathKey(params.path)) {
      allowed = roots.filter(r => r.kind === 'samples')
    }
  }
  if (method === 'export') return exportMap(allowed, params)
  return dispatch({ method, params }, allowed)
}

export function createTools() {
  const sessions = new Map()
  function register({ roots, launch: options }, grantedFile) {
    if (grantedFile) {
      for (const root of roots) if (root.kind === 'workspace') root.canCreate = false
    }
    const session = randomBytes(32).toString('base64url')
    // Keep live tabs valid across a long edit. Bound abandoned sessions.
    if (sessions.size >= 256) sessions.delete(sessions.keys().next().value)
    sessions.set(session, { roots, grantedFile })
    return launch({ session, ...options })
  }
  return async function call({ name, arguments: args = {}, _meta }, hostRoots = []) {
    try {
      if (name === 'markmap_rpc') {
        const { session, method, params } = args
        const scoped = sessions.get(session)
        if (scoped) {
          sessions.delete(session)
          sessions.set(session, scoped)
        }
        const result = await appRequest(scoped, method, params)
        return { content: [], structuredContent: { ok: true, result } }
      }
      if (name === 'markmap_file' || name === 'markmap_bind') {
        // Never accept a path supplied in the file name or resourceUri.
        const file = _meta?.['openai/resource']?.path
        if (!file && name === 'markmap_file') return launch({ fileEntry: true })
        if (typeof file !== 'string' || !path.isAbsolute(file)) throw new HostError('FORBIDDEN')
        const result = await workspace({ file })
        return register(result, result.launch.file)
      }
      if (name !== 'open_markmap') throw new HostError('METHOD_NOT_FOUND')
      const { workspace: root, documents, file, mode, lang, sample } = args
      if (root !== undefined && (typeof root !== 'string' || !path.isAbsolute(root))) throw new HostError('INVALID_REQUEST')
      const directories = root ? [root] : hostRoots
      const result = await workspace({
        directories, includeDocuments: documents === true || (!directories.length && !file && documents !== false),
        file, mode, lang, sample
      })
      return register(result)
    } catch (error) {
      const { code, message: reason, details } = asHostError(error)
      if (name === 'markmap_rpc') {
        return { content: [], structuredContent: { ok: false, error: { code, message: reason, details } } }
      }
      return { content: [message(code + ' · ' + reason)], isError: true }
    }
  }
}
