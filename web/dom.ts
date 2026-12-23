// SPDX-License-Identifier: AGPL-3.0-or-later

export function element(id: string): HTMLElement
export function element<T extends HTMLElement>(id: string, type: { new (): T }): T
export function element(id: string, type = HTMLElement) {
  const found = document.getElementById(id)
  if (!(found instanceof type)) throw Error('Fehlendes oder ungültiges Element: ' + id)
  return found
}
