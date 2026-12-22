// Local MCP stdio transport. Keep stdout exclusively for newline-delimited
// JSON-RPC so the installed plugin needs only the Node runtime.
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { readFile } from 'node:fs/promises'
import { createTools, editor, readEditor, tools } from './tools.mjs'

const { name, version } = JSON.parse(await readFile(new URL('../plugin.json', import.meta.url), 'utf8'))
const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const callTool = createTools()
let rootsSupported = false
let nextId = 0
const pending = new Map()

function send(data) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
}

function listRoots() {
  if (!rootsSupported) return []
  return new Promise(resolve => {
    const id = 'markmap-roots-' + ++nextId
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve([])
    }, 2000)
    pending.set(id, result => {
      clearTimeout(timer)
      pending.delete(id)
      const directories = []
      for (const root of Array.isArray(result?.roots) ? result.roots : []) {
        try { directories.push(fileURLToPath(root.uri)) } catch { /* virtual root */ }
      }
      resolve(directories)
    })
    send({ id, method: 'roots/list', params: {} })
  })
}

async function receive(line) {
  let rpc
  try {
    rpc = JSON.parse(line)
  } catch {
    return send({ id: null, error: { code: -32700, message: 'Parse error' } })
  }
  if (!rpc || Array.isArray(rpc) || rpc.jsonrpc !== '2.0') {
    return send({ id: null, error: { code: -32600, message: 'Invalid request' } })
  }
  const { id, method, params = {} } = rpc
  if (method === undefined) return pending.get(id)?.(rpc.result)
  if (id === undefined) return
  const reply = result => send({ id, result })
  const fail = (code, message) => send({ id, error: { code, message } })
  try {
    switch (method) {
      case 'initialize':
        rootsSupported = !!params.capabilities?.roots
        return reply({
          protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name, version }
        })
      case 'ping': return reply({})
      case 'tools/list': return reply({ tools })
      case 'resources/list': return reply({ resources: [editor] })
      case 'resources/templates/list': return reply({ resourceTemplates: [] })
      case 'resources/read':
        if (params.uri !== editor.uri) return fail(-32002, 'Resource not found')
        return reply({ contents: [await readEditor()] })
      case 'tools/call': {
        if (!tools.some(tool => tool.name === params.name)) return fail(-32602, 'Unknown tool')
        const roots = params.name === 'open_markmap' && !params.arguments?.workspace ? await listRoots() : []
        return reply(await callTool(params, roots))
      }
      default: return fail(-32601, 'Method not found')
    }
  } catch {
    return fail(-32603, 'Markmap request failed')
  }
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
input.on('line', line => { if (line.trim()) void receive(line) })
