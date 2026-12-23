// SPDX-License-Identifier: AGPL-3.0-or-later

import sharp, { type OverlayOptions } from 'sharp'
import { readFile, writeFile, copyFile } from 'node:fs/promises'
import { bus, person, COLORS, COLOR_NAMES, SIGN_NAMES } from '../art/sprites.ts'

export async function compileArt(dir: string) {
  // Pad atlas cells to keep neighbouring colors out of bilinear samples.
  const sprites: Record<string, [number, number, number, number]> = {}
  const layers: OverlayOptions[] = []
  let x = 2,
    y = 2,
    row = 0
  async function add(name: string, svg: string, w: number, h: number) {
    if (x + w + 2 > 2048) {
      x = 2
      y += row + 4
      row = 0
    }
    row = Math.max(row, h)
    if (y + h > 2046) throw Error('Atlas too large')
    sprites[name] = [x, y, w, h]
    const input = await sharp(Buffer.from(svg), { density: 200 }).resize(w, h).png().toBuffer()
    layers.push({ input, left: x, top: y })
    x += w + 4
  }
  for (const seats of [6, 3]) {
    for (let c = 0; c < 6; c++) {
      for (const angle of [-1, 0, 90, 180, 270]) {
        await add(
          'bus-' + [c, seats, angle].join('-'),
          bus(c, seats, angle >= 0, angle),
          seats === 6 ? 336 : 224,
          112,
        )
      }
    }
  }
  for (let c = -1; c < 6; c++)
    for (const on of [0, 1]) {
      await add('person-' + c + '-' + on, person(c, !!on), 104, 104)
    }
  const width = 2048,
    height = y + row + 2
  await sharp({ create: { width, height, channels: 4, background: '#00000000' } })
    .composite(layers)
    .png({ compressionLevel: 9 })
    .toFile(dir + '/atlas.png')
  await writeFile(
    dir + '/atlas.js',
    'export const atlas = ' +
      JSON.stringify({
        sprites,
        width,
        height,
        colors: COLORS,
        names: COLOR_NAMES,
        signs: SIGN_NAMES,
      }) +
      '\n',
  )
  await copyFile('art/fips.svg', dir + '/fips.svg')
  const icons = [
    ['icon512', 512, 0.88],
    ['icon192', 192, 0.88],
    ['mask', 512, 0.62],
    ['apple', 180, 0.88],
  ] as const
  for (const [file, size, scale] of icons) {
    const center = Math.round(size * scale)
    const input = await sharp(await readFile('art/fips.svg'))
      .resize(center, center)
      .png()
      .toBuffer()
    await sharp({ create: { width: size, height: size, channels: 3, background: '#ffd04d' } })
      .composite([{ input, gravity: 'center' }])
      .removeAlpha()
      .png()
      .toFile(dir + '/' + file + '.png')
  }
}
