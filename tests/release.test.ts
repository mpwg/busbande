// SPDX-License-Identifier: AGPL-3.0-or-later

import { test, expect } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

test('a release refuses to attribute the build to a different source commit', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'busbande-source-'))
  try {
    await writeFile(join(cwd, 'package.json'), JSON.stringify({ version: '1.0.0' }))
    const git = (...args: string[]) => {
      const result = Bun.spawnSync(['git', ...args], { cwd })
      expect(result.exitCode).toBe(0)
    }
    git('init', '-q')
    git('add', 'package.json')
    git(
      '-c',
      'user.email=tests@example.invalid',
      '-c',
      'user.name=Tests',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      'Example',
    )
    const proc = Bun.spawnSync([process.execPath, resolve('scripts/build.ts')], {
      cwd,
      env: {
        ...process.env,
        RELEASE_TAG: 'v1.0.0',
        SOURCE_REVISION: 'a'.repeat(40),
        PATH: '/usr/bin:/bin',
      },
    })
    expect(proc.exitCode).not.toBe(0)
    expect(proc.stderr.toString()).toContain('SOURCE_REVISION must match HEAD')
  } finally {
    await rm(cwd, { force: true, recursive: true })
  }
})

test('the game manifest describes its own shelf card and stable installation', async () => {
  const manifest = await Bun.file('web/game.webmanifest').json()
  expect(manifest.games).toEqual({
    de: 'Mach den Weg frei und hol alle Fahrgäste ab.',
    en: 'Clear a path for the buses and pick everyone up.',
    theme: 'bus',
  })
  const directory = 'https://games.gehri.xyz/busbande/'
  const url = directory + 'v-123/game.webmanifest'
  expect(new URL(manifest.start_url, url).href).toBe(directory)
  expect(new URL(manifest.scope, url).href).toBe(directory)
  expect(new URL(manifest.id, new URL(url).origin).href).toBe(directory)
})
