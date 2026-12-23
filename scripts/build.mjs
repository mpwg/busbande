// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFile, mkdir, writeFile, readdir, copyFile, rename, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { compileArt } from './sprites.mjs'

const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' })
const target = 'wasm32-unknown-unknown'
const bindgen = 'target/tools/bin/wasm-bindgen'
const version = '0.2.130'
if (
  !existsSync(bindgen) ||
  execFileSync(bindgen, ['--version'], { encoding: 'utf8' }).trim() !== 'wasm-bindgen ' + version
) {
  run('cargo', 'install', 'wasm-bindgen-cli', '--version', version, '--locked', '--root', 'target/tools')
}
run('cargo', 'build', '--release', '--locked', '--target', target, '--workspace')
const out = 'target/site'
const dir = out + '/assets'
await rm(out, { force: true, recursive: true })
await mkdir(dir, { recursive: true })
for (const name of ['web', 'render', 'worker']) {
  run(
    bindgen,
    '--target',
    'web',
    '--no-typescript',
    '--out-dir',
    dir,
    'target/' + target + '/release/' + name + '.wasm',
  )
}
const read = (path) => readFile(path, 'utf8')
const sourceRevision = process.env.SOURCE_REVISION ?? 'main'
if (sourceRevision !== 'main' && !/^[a-f0-9]{40}$/.test(sourceRevision)) {
  throw new Error('SOURCE_REVISION muss main oder ein vollständiger Git-Commit sein.')
}
for (const file of await readdir('web')) {
  if (['index.html', 'sw.js'].includes(file)) continue
  if (file === 'main.js') {
    const main = (await read('web/main.js')).replaceAll('__SOURCE_REVISION__', sourceRevision)
    await writeFile(dir + '/main.js', main)
    continue
  }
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
const digest = (data) => createHash('sha256').update(data).digest('hex')
const hashes = {}
for (const file of (await readdir(dir)).sort()) hashes[file] = digest(await readFile(dir + '/' + file))
const template = await read('web/index.html')
const sw = await read('web/sw.js')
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
console.log('Busbande · ' + release + ' · ' + Object.keys(files).length + ' Dateien')
