import { build } from 'esbuild'
import { copyFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const bundle = 'plugin/client/dist/client.js'
await build({
  absWorkingDir: root,
  entryPoints: ['plugin/client/src/entry.tsx'],
  outfile: bundle,
  bundle: true,
  format: 'iife',
  minify: true,
  legalComments: 'eof',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  loader: { '.css': 'text' },
  define: { 'process.env.NODE_ENV': '"production"' }
})
// Codex copies only the plugin directory into its installation cache.
for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  await copyFile(resolve(root, name), resolve(root, 'plugin', name))
}
console.log(`Built ${bundle} (${Math.round((await stat(resolve(root, bundle))).size / 1024)} KiB)`)
