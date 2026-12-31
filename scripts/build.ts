// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFile, mkdir, writeFile, readdir, copyFile, rename, rm, unlink } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { compileArt } from './sprites.ts'

const checkOnly = process.argv.includes('--check')
const read = (path: string) => readFile(path, 'utf8')
const { version: gameVersion }: { version?: unknown } = JSON.parse(await read('package.json'))
if (typeof gameVersion !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(gameVersion)) {
  throw new Error('The version in package.json must follow MAJOR.MINOR.PATCH.')
}
const expectedTag = 'v' + gameVersion

function git(...args: string[]) {
  return execFileSync('git', args, { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }).trim()
}

let sourceRevision = process.env.SOURCE_REVISION
let releaseTag = process.env.RELEASE_TAG || undefined
let dirty = false
if (sourceRevision === undefined) {
  if (releaseTag) throw new Error('RELEASE_TAG requires an explicit SOURCE_REVISION.')
  try {
    if (git('rev-parse', '--show-prefix') === '') sourceRevision = git('rev-parse', 'HEAD')
  } catch {
    // Source archives and Docker build contexts may omit Git.
  }
  if (sourceRevision) {
    dirty = git('status', '--porcelain') !== ''
    if (!dirty && git('tag', '--points-at', 'HEAD', '--list', expectedTag)) {
      releaseTag = expectedTag
    }
  }
}
sourceRevision ??= 'main'
if (sourceRevision !== 'main' && !/^[a-f0-9]{40}$/.test(sourceRevision)) {
  throw new Error('SOURCE_REVISION must be main or a full commit SHA.')
}
if (releaseTag && (releaseTag !== expectedTag || sourceRevision === 'main')) {
  throw new Error('Expected a full commit SHA and tag ' + expectedTag + '.')
}
if (releaseTag && existsSync('.git') && git('rev-parse', 'HEAD') !== sourceRevision) {
  throw new Error('SOURCE_REVISION must match HEAD for a release.')
}
const shortRevision = sourceRevision === 'main' ? '' : sourceRevision.slice(0, 12)
const buildVersion = releaseTag ? gameVersion : gameVersion + '-dev'
const dirtySuffix = dirty ? '.dirty' : ''
const revisionSuffix = !releaseTag && shortRevision ? '+g' + shortRevision : ''
const displayedVersion = buildVersion + revisionSuffix + dirtySuffix

const run = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { stdio: 'inherit' })
const target = 'wasm32-unknown-unknown'
const bindgen = 'target/tools/bin/wasm-bindgen'
const bindgenVersion = '0.2.132'
if (
  !existsSync(bindgen) ||
  execFileSync(bindgen, ['--version'], { encoding: 'utf8' }).trim() !== 'wasm-bindgen ' + bindgenVersion
) {
  run(
    'cargo',
    'install',
    'wasm-bindgen-cli',
    '--version',
    bindgenVersion,
    '--locked',
    '--root',
    'target/tools',
  )
}
run('cargo', 'build', '--release', '--locked', '--target', target, '--workspace')
const out = 'target/site'
const dir = out + '/assets'
await rm(out, { force: true, recursive: true })
await mkdir(dir, { recursive: true })
for (const name of ['web', 'render', 'worker']) {
  run(bindgen, '--target', 'web', '--out-dir', dir, 'target/' + target + '/release/' + name + '.wasm')
}
// Keep declarations available to the editor and tests without shipping them.
const declarations = 'target/site-types'
await mkdir(declarations, { recursive: true })
for (const file of await readdir(dir)) {
  if (file.endsWith('.d.ts')) await rename(dir + '/' + file, declarations + '/' + file)
}
for (const config of ['web/tsconfig.json', 'web/tsconfig.worker.json']) {
  run(
    process.execPath,
    'node_modules/typescript/bin/tsc',
    '--project',
    config,
    ...(checkOnly ? ['--noEmit'] : []),
  )
}
if (checkOnly) {
  run(process.execPath, 'node_modules/typescript/bin/tsc', '--project', 'tsconfig.json')
  await rm(out, { force: true, recursive: true })
  process.exit(0)
}
const main = (await read(dir + '/main.js'))
  .replaceAll('__SOURCE_REVISION__', sourceRevision)
  .replaceAll('__GAME_VERSION__', displayedVersion)
await writeFile(dir + '/main.js', main)
const sw = await read(dir + '/sw.js')
await unlink(dir + '/sw.js')
for (const file of await readdir('web')) {
  if (file === 'index.html' || file.endsWith('.ts') || file.endsWith('.json')) continue
  await copyFile('web/' + file, dir + '/' + file)
}
for (const [family, weight] of [
  ['nunito', 800],
  ['lilita-one', 400],
]) {
  const root = 'node_modules/@fontsource/' + family
  await copyFile(
    root + '/files/' + family + '-latin-' + weight + '-normal.woff2',
    dir + '/' + family + '.woff2',
  )
  await copyFile(root + '/LICENSE', dir + '/' + family + '-license.txt')
}
await compileArt(dir)
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
const hashes: Record<string, string> = {}
for (const file of (await readdir(dir)).sort()) hashes[file] = digest(await readFile(dir + '/' + file))
const commitLink = shortRevision
  ? `<a id="play-commit" href="https://github.com/mpwg/busbande/commit/${sourceRevision}" target="_blank" rel="noopener noreferrer">Commit ${shortRevision}</a>`
  : ''
const template = (await read('web/index.html'))
  .replaceAll('__GAME_VERSION__', buildVersion + dirtySuffix)
  .replaceAll('__GAME_COMMIT__', commitLink)
const release = 'v-' + digest(JSON.stringify(hashes) + template + sw).slice(0, 14)
await rename(dir, out + '/' + release)
const html = template.replaceAll('__RELEASE__', release)
const files = Object.fromEntries(
  Object.entries(hashes).map(([file, hash]) => [release + '/' + file, hash]),
)
files['index.html'] = digest(html)
await writeFile(out + '/index.html', html)
await writeFile(
  out + '/sw.js',
  sw.replace('__FILES__', JSON.stringify(files)).replaceAll('__RELEASE__', release),
)
await rm('dist', { force: true, recursive: true })
await rename(out, 'dist')
console.log(
  'Busbande ' + displayedVersion + ' · ' + release + ' · ' + Object.keys(files).length + ' files',
)
