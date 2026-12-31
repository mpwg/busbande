// SPDX-License-Identifier: AGPL-3.0-or-later
import { test, onTestFinished, expect } from 'bun:test'
import { chromium, webkit } from 'playwright'
import { server } from '../scripts/serve.ts'

for (const engine of [chromium, webkit]) {
  test(engine.name() + ' switches language and volume without restarting the board', async () => {
    const host = server()
    onTestFinished(() => host.stop(true))
    const browser = await engine.launch()
    onTestFinished(() => browser.close())
    const page = await browser.newPage({
      locale: 'fr-FR',
      reducedMotion: 'reduce',
      viewport: { width: 320, height: 568 },
      isMobile: true,
    })
    page.setDefaultTimeout(7500)
    await page.goto(host.url.href)
    await page.waitForSelector('.bus')
    expect(await page.locator('html').getAttribute('lang')).toBe('en')
    const ids = () =>
      page.locator('.bus').evaluateAll((elements) => elements.map((el) => el.getAttribute('data-bus')))
    const buses = await ids()
    expect(await page.locator('.bus').first().getAttribute('aria-label')).toContain('row')
    const link = page.getByRole('link', { name: 'All games' })
    expect(await link.getAttribute('href')).toBe('https://games.gehri.xyz/')
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [844, 390],
      [568, 320],
      [667, 375],
      [768, 1024],
    ]) {
      await page.setViewportSize({ width, height })
      const rect = await link.boundingBox()
      expect(rect).not.toBeNull()
      expect(rect!.x).toBeGreaterThanOrEqual(0)
      expect(rect!.x + rect!.width).toBeLessThanOrEqual(width)
      expect(rect!.y + rect!.height).toBeLessThanOrEqual(height)
      expect(rect!.height).toBeGreaterThanOrEqual(40)
      expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
      const board = await page.locator('#lot').boundingBox()
      expect(board!.width).toBeGreaterThanOrEqual(170)
      expect(board!.y + board!.height).toBeLessThanOrEqual(height)
      const actions = await page.locator('#skip').boundingBox()
      expect(actions!.y + actions!.height).toBeLessThanOrEqual(height)
      expect(await ids()).toEqual(buses)
    }
    await page.setViewportSize({ width: 320, height: 568 })
    await page.click('#options')
    await page.selectOption('#language', 'de')
    expect(
      await page.locator('#reduce').evaluate((select: HTMLSelectElement) => {
        const canvas = document.createElement('canvas').getContext('2d')!
        const style = getComputedStyle(select)
        canvas.font = style.font
        const label = canvas.measureText(select.selectedOptions[0].text).width
        return select.clientWidth - label
      }),
    ).toBeGreaterThanOrEqual(22)
    expect(await page.locator('#heading').innerText()).toBe('Einstellungen')
    expect(await page.locator('#round').innerText()).toBe('Runde 1')
    expect(await page.locator('#all-games').innerText()).toBe('Alle Spiele')
    expect(await page.locator('.bus').first().getAttribute('aria-label')).toContain('Reihe')
    expect(await ids()).toEqual(buses)
    await page.locator('#volume').press('Home')
    await page.click('#close')
    await page.reload()
    await page.waitForSelector('.bus')
    expect(await page.locator('html').getAttribute('lang')).toBe('de')
    expect(await ids()).toEqual(buses)
    await page.click('#options')
    expect(await page.locator('#volume').inputValue()).toBe('0')
    await page.selectOption('#language', 'en')
    expect(await page.locator('#heading').innerText()).toBe('Settings')
    await page.click('#close')
    await page.click('#help')
    expect(await page.locator('#heading').innerText()).toBe('How to play')
    await page.click('#close')
    await page.click('#skip')
    expect(await page.locator('#confirmSkip').innerText()).toBe('Skip')
  })
}
