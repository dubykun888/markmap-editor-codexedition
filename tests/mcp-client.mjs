import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'

export function client(data, directories = []) {
  const plugin = process.env.TEST_PLUGIN_ROOT || resolve(import.meta.dirname, '../plugin')
  const child = spawn(process.execPath, [resolve(plugin, 'scripts/mcp.mjs')], {
    cwd: plugin, windowsHide: true, env: { ...process.env, PLUGIN_DATA: data }, stdio: ['pipe', 'pipe', 'inherit']
  })
  let next = 0
  const pending = new Map()
  const send = body => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...body }) + '\n')
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  lines.on('line', line => {
    const { id, method, result, error } = JSON.parse(line)
    if (method === 'roots/list') return send({ id, result: { roots: directories } })
    const waiter = pending.get(id)
    if (!waiter) throw new Error('Unexpected response ' + id)
    pending.delete(id)
    if (error) waiter.reject(new Error(error.message))
    else waiter.resolve(result)
  })
  child.on('exit', () => {
    for (const waiter of pending.values()) waiter.reject(new Error('MCP exited'))
    pending.clear()
  })
  function request(method, params = {}) {
    const id = ++next
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      send({ id, method, params })
    })
  }
  return {
    request,
    async initialize() {
      const response = await request('initialize', {
        protocolVersion: '2025-11-25', capabilities: { roots: {} },
        clientInfo: { name: 'markmap-test', version: '1.0.0' }
      })
      send({ method: 'notifications/initialized' })
      return response
    },
    call: (name, args = {}, _meta) => request('tools/call', { name, arguments: args, _meta }),
    close: () => child.stdin.end()
  }
}
