// SPDX-License-Identifier: AGPL-3.0-or-later

// Compact drawn controls, using the same ink as the vehicles.
const drawings = {
  settings:
    '<path fill="#66c5cb" d="M17 3h7l1 5 4 2 5-2 4 6-4 4v5l4 4-4 6-5-2-4 2-1 5h-7l-2-5-4-2-5 2-4-6 4-4v-5l-4-4 4-6 5 2 4-2Z"/><circle cx="20" cy="20" r="6.4" fill="#fff5ce"/>',
  help: '<path stroke-width="8" d="M11 13C11 1 32 2 29 14C28 19 20 18 20 25"/><circle cx="20" cy="34" r="3" fill="currentColor"/>',
  close: '<path stroke-width="6" d="M10 10l20 20M10 30l20-20"/>',
  again:
    '<path fill="#42bfba" d="M11 8A16 16 0 1 1 4 25L12 23A8 8 0 1 0 16 14L21 19 3 20 4 3Z"/><path stroke="#bafaf6" stroke-width="2" d="M18 7q9-2 14 6"/>',
  bulb: '<path d="M15 30C15 26 9 23 9 16a11 11 0 1 1 22 0C31 23 25 26 25 30Z" fill="#ffd13d"/><path d="M15 29h10v6l-3 3h-4l-3-3Z" fill="#7abbc9"/><path d="M20 27v-6l-4-4m4 4 4-4M2 14l2 1m32 0 2-1M7 3l2 2m22 0 2-2"/><path d="M14 15q1-4 5-5" stroke="white"/>',
  skip: '<path fill="#fa9872" d="M3 9Q3 5 7 7L22 18Q25 20 22 22L7 33Q3 35 3 31Z"/><path fill="#fa9872" d="M18 9Q18 5 22 7L37 18Q40 20 37 22L22 33Q18 35 18 31Z"/>',
  next: '<path d="M13 8l13 12-13 12" stroke-width="7"/>',
  lock: '<path d="M11 19V12a9 9 0 0 1 18 0v7" stroke-width="5"/><rect x="5" y="16" width="30" height="21" rx="4" fill="#ffd742"/><path d="M20 24v5" stroke-width="5"/>',
  key: '<path fill="#ffd742" d="M19 26a12 12 0 1 1 7-7L38 7l-5-5-4 4 2 3-3 3-3-2-4 4A12 12 0 0 1 19 26Z" transform="translate(0 11)"/><circle cx="12" cy="27" r="3.5" fill="#fff"/>',
  gate: '<rect x="2" y="10" width="36" height="14" rx="2" fill="#fff"/><path stroke="#db4923" stroke-width="5" d="M6 20l5-6m5 6 5-6m5 6 5-6"/><path d="M6 24v10m28-10v10"/>',
  pair: '<path d="M19 13l-6-4a8 8 0 0 0-8 13l6 4m10 1 6 4a8 8 0 0 0 8-13l-6-4M12 15l16 10" stroke-width="5"/>',
  stop: '<path fill="#e24f2e" d="M13 3h14l10 10v14L27 37H13L3 27V13Z"/><path d="M12 20h16" stroke="#fff" stroke-width="6"/>',
  go: '<circle cx="20" cy="20" r="17" fill="#41c887"/><path d="M11 19l7 7 11-13" stroke-width="5"/>',
  cup: '<path fill="#ffc632" d="M10 7H2Q2 21 15 21h10Q38 21 38 7h-8M10 3h20v10q0 11-7 12v6h6v6H11v-6h6v-6q-7-1-7-12Z"/>',
}
export type Icon = keyof typeof drawings

export function icon(name: Icon) {
  return (
    '<svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round">' +
    drawings[name] +
    '</svg>'
  )
}
for (const el of document.querySelectorAll<HTMLElement>('[data-icon]')) {
  const name = el.dataset.icon
  if (name && Object.hasOwn(drawings, name)) el.innerHTML = icon(name as Icon)
}
