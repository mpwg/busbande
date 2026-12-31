// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, expect } from 'bun:test'
import { catalog, chooseLanguage } from '../web/i18n.ts'

test('language choice overrides browser preferences, regional variants and English fallback', () => {
  expect(chooseLanguage(['de-AT', 'en-GB'], 'en')).toBe('en')
  expect(chooseLanguage(['fr', 'de-CH', 'en'])).toBe('de')
  expect(chooseLanguage(['fr', 'EN-us', 'de-DE'], 'xx')).toBe('en')
  expect(chooseLanguage(['fr', 'it'])).toBe('en')
  expect(chooseLanguage([])).toBe('en')
})

test('both catalogs translate every sentence with the same named placeholders', () => {
  expect(Object.keys(catalog.de).sort()).toEqual(Object.keys(catalog.en).sort())
  const tokens = (text: string) => text.match(/\{\w+\}/g)?.sort() ?? []
  for (const key of Object.keys(catalog.en) as (keyof typeof catalog.en)[]) {
    expect(catalog.de[key].trim().length, key).toBeGreaterThan(0)
    expect(catalog.en[key].trim().length, key).toBeGreaterThan(0)
    expect(tokens(catalog.de[key]), key).toEqual(tokens(catalog.en[key]))
  }
})

test('the game shelf is a usable local navigation option even before startup', async () => {
  let href = ''
  new HTMLRewriter()
    .on('footer a#all-games', {
      element(link) {
        href = link.getAttribute('href') ?? ''
      },
    })
    .transform(await Bun.file('web/index.html').text())
  expect(href).toBe('https://games.gehri.xyz/')
})
