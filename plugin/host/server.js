import { HostError, asHostError } from './errors.js'
import { listFiles, maxFileBytes, openFile, statFile, writeFile } from './files.js'
import { createTarget, exactRoot, fileTarget } from './paths.js'

const maxBodyBytes = 2_000_000
const headers = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}

function validateObject(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !keys.includes(key))) {
    throw new HostError('INVALID_REQUEST')
  }
}

async function execute(payload, roots) {
  validateObject(payload, ['method', 'params'])
  const { method, params } = payload
  if (typeof method !== 'string' || !method) throw new HostError('INVALID_REQUEST')
  switch (method) {
    case 'bootstrap':
      validateObject(params, [])
      return { roots, limits: { maxFileBytes, maxBodyBytes } }
    case 'pdfFont': {
      validateObject(params, ['characters'])
      const { pdfFont } = await import('./pdf-font.js')
      return pdfFont(params.characters)
    }
    case 'list':
      validateObject(params, ['root'])
      return listFiles(exactRoot(roots, params.root))
    case 'open':
    case 'stat': {
      validateObject(params, ['path'])
      const target = fileTarget(roots, params.path)
      return method === 'open' ? openFile(target) : statFile(target)
    }
    case 'save':
      validateObject(params, ['path', 'text', 'expectedRevision', 'force'])
      if ((params.expectedRevision !== null && typeof params.expectedRevision !== 'string') ||
          (Object.hasOwn(params, 'force') && typeof params.force !== 'boolean')) {
        throw new HostError('INVALID_REQUEST')
      }
      return writeFile(fileTarget(roots, params.path), params, false)
    case 'create':
      validateObject(params, ['root', 'relativePath', 'text'])
      return writeFile(createTarget(roots, params.root, params.relativePath), params, true)
    default:
      throw new HostError('METHOD_NOT_FOUND')
  }
}

export async function dispatch(payload, roots) {
  try {
    return await execute(payload, roots)
  } catch (error) {
    throw asHostError(error)
  }
}

async function parseBody(request) {
  if (request.method !== 'POST' || !request.body) throw new HostError('INVALID_REQUEST')
  if (Number(request.headers.get('content-length')) > maxBodyBytes) throw new HostError('TOO_LARGE')
  const chunks = []
  let length = 0
  for await (const chunk of request.body) {
    length += chunk.byteLength
    if (length > maxBodyBytes) throw new HostError('TOO_LARGE')
    chunks.push(chunk)
  }
  try {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, length))
    return JSON.parse(source)
  } catch {
    throw new MalformedBody()
  }
}

class MalformedBody extends HostError {
  constructor() {
    super('INVALID_REQUEST')
  }
}

// Only the server can provide the list of trusted roots.
export async function handleRequest(request, getRoots) {
  try {
    const payload = await parseBody(request)
    const result = await dispatch(payload, await getRoots())
    return Response.json({ ok: true, result }, { headers })
  } catch (error) {
    const { code, message, details } = asHostError(error)
    return Response.json({ ok: false, error: { code, message, details } }, {
      status: error instanceof MalformedBody ? 400 : 200, headers,
    })
  }
}
