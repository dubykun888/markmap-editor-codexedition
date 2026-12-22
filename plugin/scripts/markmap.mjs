import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { startServer } from '../host/index.js'
import { workspace } from './workspace.mjs'

async function main() {
  const { values } = parseArgs({
    options: {
      root: { type: 'string', multiple: true },
      documents: { type: 'boolean' },
      file: { type: 'string' },
      sample: { type: 'string' },
      mode: { type: 'string' },
      lang: { type: 'string' },
      port: { type: 'string' },
      help: { type: 'boolean', short: 'h' }
    }
  })
  if (values.help) {
    console.log(`node markmap.mjs [--root DIR]... [--documents] [--file PATH | --sample welcome|launch-map|image-atlas]
                 [--mode mindmap|markdown|text] [--lang zh|en] [--port 0..65535]
The first root defaults to the working directory. Use --port 0 for a random port. Press Ctrl+C to stop.`)
    return
  }
  const { roots, launch } = await workspace({
    directories: (values.root ?? ['.']).map(dir => resolve(dir)),
    includeDocuments: values.documents, file: values.file,
    sample: values.sample, mode: values.mode, lang: values.lang
  })
  // localStorage is per origin. Prefer a stable port for a given workspace
  // and never contact an unknown listener if another process holds it.
  const hash = createHash('sha256').update(JSON.stringify(roots.map(root => root.path))).digest()
  const port = values.port === undefined ? 20000 + hash.readUInt16BE() % 20000 : Number(values.port)
  let host
  try {
    host = await startServer({ roots, port })
  } catch (error) {
    if (values.port !== undefined || !['EADDRINUSE', 'EACCES'].includes(error.code)) throw error
    host = await startServer({ roots })
  }
  const url = new URL(host.url)
  for (const [key, value] of Object.entries(launch)) if (value) url.searchParams.set(key, value)
  console.log(url.href)
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => host.server.close())
}

main().catch(error => {
  console.error('Markmap:', error.message)
  process.exitCode = 1
})
