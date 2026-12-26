import { build } from 'esbuild'
import { copyFile, readFile, stat, writeFile } from 'node:fs/promises'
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
// Bundle only the WOFF reader on the Node side. Neither the engine nor the
// font needs to travel with the UI or load before the first PDF request.
const fontkit = await build({
  absWorkingDir: root,
  stdin: {
    contents: `import { create, registerFormat } from 'fontkit/core'
      import { WOFFFont } from 'fontkit/formats/WOFFFont'
      registerFormat(WOFFFont)
      export { create }`,
    resolveDir: root,
  },
  outfile: 'plugin/host/vendor/fontkit.js',
  conditions: ['browser'], // Inline unicode-properties' data.trie in the bundle.
  metafile: true, bundle: true, minify: true, format: 'esm', platform: 'node', target: 'node22',
})
const packages = new Set(Object.keys(fontkit.metafile.inputs)
  .filter(name => name.includes('node_modules/'))
  .map(name => name.split('node_modules/').at(-1).split('/')[0]))
const licenses = []
for (const name of [...packages].sort()) {
  const license = await readFile(resolve(root, 'node_modules', name, 'LICENSE'), 'utf8')
  licenses.push(name + '\n\n' + license.replaceAll('\r\n', '\n').trim())
}
await writeFile(resolve(root, 'plugin/host/vendor/LICENSES.txt'), licenses.join('\n\n---\n\n') + '\n')
// Codex copies only the plugin directory into its installation cache.
for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) {
  await copyFile(resolve(root, name), resolve(root, 'plugin', name))
}
console.log(`Built ${bundle} (${Math.round((await stat(resolve(root, bundle))).size / 1024)} KiB)`)
