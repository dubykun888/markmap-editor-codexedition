import { constants } from 'node:fs'
import { copyFile, mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { HostError } from '../host/errors.js'
import { collectRoots, fileTarget, inspect, pathKey } from '../host/paths.js'
import { statFile } from '../host/files.js'

const documents = path.join(homedir(), 'Documents')
const samples = ['welcome', 'image-atlas', 'launch-map']
export const modes = ['text', 'markdown', 'mindmap']
export const languages = ['zh', 'en']
export { samples }

export function pluginDataDirectory() {
  const data = process.env.PLUGIN_DATA || path.join(homedir(), '.markmap-editor')
  if (!path.isAbsolute(data)) throw new HostError('FORBIDDEN')
  return path.resolve(data)
}

// Installed plugins may be read-only and are replaced on upgrade. Give users
// editable, persistent examples without overwriting their previous edits.
async function sampleDirectory() {
  const dir = path.join(pluginDataDirectory(), 'samples')
  await mkdir(dir, { recursive: true })
  if (!(await inspect(dir))?.isDirectory()) throw new HostError('FORBIDDEN')
  const assets = path.join(dir, 'assets')
  await mkdir(assets, { recursive: true })
  if (!(await inspect(assets))?.isDirectory()) throw new HostError('FORBIDDEN')
  const files = [...samples.map(name => name + '.md'), 'assets/atlas-example.svg', 'assets/atlas-badge.svg']
  for (const name of files) {
    try {
      await copyFile(new URL('../samples/' + name, import.meta.url), path.join(dir, name), constants.COPYFILE_EXCL)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
  }
  return dir
}

export async function workspace({ directories = [], includeDocuments, file, sample, mode, lang } = {}) {
  if ((mode !== undefined && !modes.includes(mode)) || (lang !== undefined && !languages.includes(lang)) ||
      (sample !== undefined && (!samples.includes(sample) || file !== undefined)) ||
      (file !== undefined && (typeof file !== 'string' || !file))) {
    throw new HostError('INVALID_REQUEST')
  }
  const candidates = directories.map(location => ({ path: location, kind: 'workspace' }))
  if (includeDocuments) candidates.push({ path: documents, title: '文档', kind: 'documents' })
  if (file && !directories.length && path.isAbsolute(file)) {
    candidates.unshift({ path: path.dirname(file), kind: 'workspace' })
  }
  const roots = await collectRoots(candidates)
  for (const directory of directories) {
    if (!roots.some(r => pathKey(r.path) === pathKey(path.resolve(directory)))) throw new HostError('FORBIDDEN')
  }

  let sampleDir
  try {
    sampleDir = await sampleDirectory()
    const [root] = await collectRoots([{ path: sampleDir, title: '灵感样例', kind: 'samples' }])
    if (root) roots.push(root)
  } catch (error) {
    // A locked data folder should not prevent opening a real project.
    if (sample || !roots.length) throw error
  }
  if (sample) file = path.join(sampleDir, sample + '.md')
  if (file) {
    if (!path.isAbsolute(file)) {
      if (!directories.length) throw new HostError('INVALID_REQUEST')
      file = path.resolve(directories[0], file)
    }
    const target = fileTarget(roots, file)
    if (!(await statFile(target)).exists) throw new HostError('NOT_FOUND')
    file = target.file
  }
  return { roots, launch: { file, mode, lang } }
}
