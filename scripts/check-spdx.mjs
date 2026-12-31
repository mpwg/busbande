// SPDX-License-Identifier: AGPL-3.0-or-later
// Run with Bun in the game's Git root. Success prints the number of checked headers.
import { lstatSync, readFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { execFileSync } from 'node:child_process'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
if (git('rev-parse', '--show-prefix').trim()) throw Error('Run at the Git root')
const files = new Set(
  git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean),
)
const licenses = new Map()
const args = process.argv.slice(2)
while (args.length) {
  const flag = args.shift(),
    pair = args.shift() ?? '',
    split = pair.indexOf('=')
  const file = pair.slice(0, split),
    value = pair.slice(split + 1)
  if (
    flag !== '--license' ||
    split <= 0 ||
    !files.has(file) ||
    !value.trim() ||
    !syntax(file) ||
    licenses.has(file)
  ) {
    throw Error("Expected --license 'existing/path=reviewed SPDX expression' once per third-party file")
  }
  licenses.set(file, value)
}

function syntax(path) {
  if (
    path.startsWith('LICENSES/') ||
    /^(LICENSE|LICENCE|COPYING|NOTICE)([-.][^.]+)?\.md$/i.test(basename(path))
  )
    return null
  const ext = extname(path).toLowerCase().slice(1)
  if (/^(rs|[cm]?[jt]sx?|wgsl|glsl|vert|frag|c|h|cpp|hpp|jsonc)$/.test(ext)) return 'slash'
  if (/^(md|mdx|svg|html?|xml)$/.test(ext)) return 'html'
  if (/^(css|scss)$/.test(ext)) return 'block'
  if (
    /^(sh|bash|zsh|py|rb|toml|ya?ml|ini)$/.test(ext) ||
    /^(Dockerfile|Makefile|\.gitignore|\.gitattributes|\.editorconfig|_headers|_redirects)$/.test(
      basename(path),
    )
  )
    return 'hash'
  if (ext === 'sql') return 'sql'
  return null
}

function header(text, style) {
  let rest = text
    .replace(/^\uFEFF/, '')
    .replace(/^#!(?!\[)[^\n]*\n/, '')
    .replace(/^(?:<!doctype html>|<\?xml[^>]+>)[ \t]*\r?\n/i, '')
    .trimStart()
  const comments = []
  const pattern = {
    html: /^<!--([\s\S]*?)-->/,
    slash: /^(?:\/\/([^\n]*)|\/\*([\s\S]*?)\*\/)/,
    block: /^\/\*([\s\S]*?)\*\//,
    hash: /^#([^\n]*)/,
    sql: /^--([^\n]*)/,
  }[style]
  for (let match; (match = pattern.exec(rest));) {
    comments.push(match[1] ?? match[2])
    rest = rest.slice(match[0].length).trimStart()
  }
  return comments.join('\n')
}

function check(path) {
  if (!lstatSync(path).isFile()) throw Error('Review symlink or submodule separately')
  const style = syntax(path)
  if (!style) return false
  const content = readFileSync(path, 'utf8')
  const body = /\.mdx?$/i.test(path)
    ? content.replace(/^---\r?\n[\s\S]*?^---[ \t]*\r?$/m, (block, offset) => (offset === 0 ? '' : block))
    : content
  const prefix = header(body, style)
  const tags = [...prefix.matchAll(/^\s*\*?\s*SPDX-License-Identifier:[ \t]*(.*)$/gm)].map((m) =>
    m[1].trim(),
  )
  const expected = licenses.get(path) ?? 'AGPL-3.0-or-later'
  if (tags.length !== 1 || tags[0] !== expected)
    throw Error('Expected SPDX-License-Identifier: ' + expected)
  return true
}

let count = 0
for (const path of files) {
  try {
    if (check(path)) count++
  } catch (error) {
    console.error(path + ': ' + error.message)
    process.exitCode = 1
  }
}
if (!count) process.exitCode = 1
if (!process.exitCode) console.log(count)
