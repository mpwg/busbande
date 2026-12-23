// SPDX-License-Identifier: AGPL-3.0-or-later

import init, { createRenderer, type Renderer } from './render.js'
import { atlas } from './atlas.js'
import { icon, type Icon } from './icons.js'
import { element as $ } from './dom.js'
import type { Block, Bus, MoveEvent, ParkedBus, Snapshot, View } from './game-types.js'
import type { Sound } from './sound.js'

interface Box {
  x: number
  y: number
  w: number
  h: number
}

type AnimatedEvent =
  Extract<MoveEvent, { type: 'exit' | 'board' | 'depart' }> | { type: 'arrive'; id: number }
type Motion = AnimatedEvent & { t: number }

const directions = { up: 'oben', right: 'rechts', down: 'unten', left: 'links' }
const degrees = { up: 270, right: 0, down: 90, left: 180 }
const find = <T extends { id: number }>(all: T[], id: number) => all.find((b) => b.id === id)
const vertical = (b: Bus) => b.dir === 'up' || b.dir === 'down'
const cells = (b: Pick<Bus, 'capacity'>) => (b.capacity === 6 ? 3 : 2)
const byPosition = (a: Bus, b: Bus) => a.y - b.y || a.x - b.x

export function group(c: number | null | undefined, symbols = true) {
  if (c == null) return 'verdeckt'
  return atlas.names[c] + (symbols ? ' · ' + atlas.signs[c] : '')
}

export function passenger(c: number | null, symbols: boolean, i: number) {
  const tile = document.createElement('span')
  tile.className = 'person'
  tile.setAttribute('role', 'listitem')
  tile.setAttribute('aria-label', i + 1 + '. ' + group(c, symbols))
  const [x, y, w, h] = atlas.sprites['person-' + (c ?? -1) + '-' + Number(symbols)]
  tile.style.backgroundSize = (atlas.width / w) * 100 + '% ' + (atlas.height / h) * 100 + '%'
  tile.style.backgroundPosition =
    (x / (atlas.width - w)) * 100 + '% ' + (y / (atlas.height - h)) * 100 + '%'
  return tile
}

export function describe(b: Bus, symbols: boolean) {
  return (
    group(b.color, symbols) +
    ', nach ' +
    directions[b.dir] +
    ', Reihe ' +
    (b.y + 1) +
    ', Spalte ' +
    (b.x + 1)
  )
}

export function reason(block: Block, s: Snapshot) {
  const bus = 'id' in block ? find(s.view.buses, block.id) : undefined
  const name = bus ? describe(bus, s.settings.symbols) : ''
  switch (block.type) {
    case 'busy':
      return 'Im Weg steht ' + name + '.'
    case 'slots':
      return block.needed === 2 ? 'Das Paar braucht zwei freie Plätze.' : 'Kein Stellplatz frei.'
    case 'gate':
      return 'Die Schranke öffnet sich durch ' + name + '.'
    case 'key':
      return 'Den Schlüssel hat ' + name + '.'
    case 'light':
      return 'Rot für ' + name + '. Die Ampel wechselt nach jedem Zug.'
    case 'crossing':
      return 'Die Wege des Paars kreuzen sich.'
    default:
      return 'Dieser Bus kann gerade nicht fahren.'
  }
}

function features(b: Bus, view: View, symbols: boolean) {
  const badges: [Icon, string, string][] = []
  const other = b.pair != null ? find(view.buses, b.pair) : undefined
  if (other) {
    badges.push([
      'pair',
      b.id < other.id ? '1' : '2',
      'Gekoppelt mit ' +
        describe(other, symbols) +
        (b.id < other.id ? ', fährt zuerst' : ', fährt danach'),
    ])
  }
  if (b.light != null) badges.push(b.light === view.phase ? ['go', '', 'Grün'] : ['stop', '', 'Rot'])
  if (b.gate != null) badges.push(['gate', '', 'Schranke'])
  if (b.key != null) badges.push(['lock', '', 'Abgeschlossen'])
  if (view.buses.some((v) => v.key === b.id)) badges.push(['key', '', 'Trägt den Schlüssel'])
  if (view.buses.some((v) => v.gate === b.id)) badges.push(['gate', '↑', 'Öffnet die Schranke'])
  return badges
}

function tween(ms: number, paint: (progress: number) => void) {
  return new Promise<void>((resolve) => {
    const start = performance.now()
    const frame = (time: number) => {
      const t = Math.max(0, Math.min(1, (time - start) / ms))
      paint(t)
      if (t === 1) resolve()
      else requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
}

export class Board {
  private canvas = $('surface', HTMLCanvasElement)
  private gpu: Renderer | null = null
  private motion: Motion | null = null
  private buttons = new Map<number, HTMLButtonElement>()
  private pixels!: Uint8Array
  private connecting = false
  private bounds!: DOMRect
  private yard!: Box
  private slots!: Box[]
  private front!: Box
  private snapshot!: Snapshot
  private view!: View
  private timer?: number
  private retryFrame = 0

  constructor(
    private readonly tap: (snapshot: Snapshot, id: number) => Promise<void>,
    private readonly fail: (error: unknown) => void,
  ) {
    this.watchLoss()
  }

  watchLoss() {
    this.canvas.addEventListener('webglcontextlost', () => {
      requestAnimationFrame(() => this.draw())
    })
  }

  async start() {
    const image = new Image()
    image.src = new URL('./atlas.png', import.meta.url).href
    await Promise.all([init(), image.decode()])
    const src = document.createElement('canvas')
    src.width = atlas.width
    src.height = atlas.height
    const ctx = src.getContext('2d')
    if (!ctx) throw Error('Canvas 2D nicht verfügbar')
    ctx.drawImage(image, 0, 0)
    this.pixels = new Uint8Array(ctx.getImageData(0, 0, src.width, src.height).data.buffer)
    await this.connect()
    const observer = new ResizeObserver(() => this.resize())
    for (const id of ['scene', 'grid', 'road']) observer.observe($(id))
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.resize()
    })
    window.addEventListener('pageshow', () => this.resize())
  }

  async connect(retry = false): Promise<void> {
    if (this.connecting) return
    this.connecting = true
    try {
      if (retry) {
        this.gpu?.free()
        this.gpu = null
        const fresh = document.createElement('canvas')
        fresh.id = 'surface'
        fresh.setAttribute('aria-hidden', 'true')
        this.canvas.replaceWith(fresh)
        this.canvas = fresh
        this.watchLoss()
      }
      this.gpu = await createRenderer(this.canvas, retry)
      this.gpu.setAtlas(atlas.width, atlas.height, this.pixels)
      this.canvas.dataset.backend = this.gpu.backend
      this.resize()
    } catch (e) {
      this.connecting = false
      if (!retry) return this.connect(true)
      throw e
    }
    this.connecting = false
  }

  resize() {
    if (!this.gpu) return
    this.bounds = $('scene').getBoundingClientRect()
    const scale = Math.min(3, devicePixelRatio)
    this.gpu.resize(Math.round(this.bounds.width * scale), Math.round(this.bounds.height * scale))
    this.measure()
    this.draw()
  }

  measure() {
    if (!this.bounds) return
    this.bounds = $('scene').getBoundingClientRect()
    const box = (el: Element) => {
      const r = el.getBoundingClientRect()
      return {
        x: r.x - this.bounds.x + r.width / 2,
        y: r.y - this.bounds.y + r.height / 2,
        w: r.width,
        h: r.height,
      }
    }
    this.yard = box($('grid'))
    this.slots = Array.from($('bays').children, box)
    this.front = box($('queue'))
    this.front.x -= (this.front.w - this.front.h) / 2
  }

  queue() {
    const line = this.view.queue,
      symbols = this.snapshot.settings.symbols
    $('queue').replaceChildren(...line.map((c, i) => passenger(c, symbols, i)))
    $('queue').scrollLeft = 0
    $('count').textContent = String(line.length)
    $('people').setAttribute('aria-label', line.length + ' Fahrgäste, ganze Warteschlange anzeigen')
  }

  bays() {
    const { slots, parked } = this.view
    const el = $('bays')
    el.replaceChildren()
    for (let i = 0; i < slots; i++) {
      const bay = document.createElement('div')
      const b = parked.find((b) => b.slot === i)
      bay.className = b ? 'bay taken' : 'bay'
      bay.setAttribute('role', 'img')
      const name = 'Platz ' + (i + 1) + ', '
      if (!b) {
        bay.textContent = 'P'
        bay.setAttribute('aria-label', name + 'frei')
      } else {
        const n = document.createElement('span')
        n.className = 'filled'
        n.textContent = b.filled + '/' + b.capacity
        bay.append(n)
        const same = parked.filter((p) => p.color === b.color)
        if (same.length > 1 && same[0] === b) {
          const label = document.createElement('span')
          label.className = 'first-arrival'
          label.textContent = 'Zuerst'
          bay.append(label)
        }
        bay.setAttribute(
          'aria-label',
          name +
            group(b.color, this.snapshot.settings.symbols) +
            ', ' +
            b.filled +
            ' von ' +
            b.capacity +
            ' besetzt, Ankunft ' +
            (parked.indexOf(b) + 1),
        )
      }
      el.append(bay)
    }
    this.measure()
  }

  show(s: Snapshot) {
    this.snapshot = s
    this.view = structuredClone(s.view)
    this.motion = null
    this.queue()
    this.bays()
    const grid = $('grid')
    const { width, height, buses } = this.view
    const span = Math.max(width, height)
    grid.style.inset = 50 - (46 * height) / span + '% ' + (50 - (46 * width) / span) + '%'
    grid.style.setProperty('--dx', 100 / width + '%')
    grid.style.setProperty('--dy', 100 / height + '%')
    grid.style.backgroundPosition = '0 0'
    grid.replaceChildren()
    this.buttons.clear()
    for (const b of [...buses].sort(byPosition)) {
      const target = document.createElement('button')
      this.buttons.set(b.id, target)
      target.className = 'bus'
      target.dataset.bus = String(b.id)
      target.dataset.dir = b.dir
      if (vertical(b)) target.dataset.vertical = ''
      Object.assign(target.style, {
        left: (b.x * 100) / width + '%',
        top: (b.y * 100) / height + '%',
        width: ((vertical(b) ? 1 : cells(b)) * 100) / width + '%',
        height: ((vertical(b) ? cells(b) : 1) * 100) / height + '%',
      })
      const extra = features(b, this.view, s.settings.symbols)
      const block = s.blocks[b.id]
      target.setAttribute(
        'aria-label',
        [
          describe(b, s.settings.symbols),
          b.capacity + ' Sitze',
          ...extra.map((e) => e[2]),
          block ? reason(block, s) : 'Ausfahrt frei',
        ].join(', '),
      )
      const badges = document.createElement('span')
      badges.className = 'badges'
      badges.setAttribute('aria-hidden', 'true')
      badges.innerHTML = extra.map(([kind, id]) => '<i>' + icon(kind) + id + '</i>').join('')
      target.append(badges)
      target.onclick = () => this.tap(s, b.id)
      grid.append(target)
    }
    this.measure()
    this.draw()
  }

  focus(id: number) {
    const next = Array.from(this.buttons).find(([key]) => !this.snapshot.blocks[key])
    const target = this.buttons.get(id) || next?.[1] || this.buttons.values().next().value
    target?.focus({ preventScroll: true })
  }

  highlight(id: number | null, tip = false) {
    for (const target of this.buttons.values()) target.classList.remove('hinted', 'obstacle')
    const target = id === null ? undefined : this.buttons.get(id)
    if (!target) return
    target.classList.add(tip ? 'hinted' : 'obstacle')
    clearTimeout(this.timer)
    if (!tip) this.timer = setTimeout(() => target.classList.remove('obstacle'), 1200)
  }

  draw() {
    if (!this.gpu || !this.view) return
    const batch: number[] = [],
      symbols = this.snapshot.settings.symbols
    const { x, y, w, h } = this.yard
    const unit = w / this.view.width
    const move = this.motion
    const bus = (
      b: Bus | ParkedBus,
      cx: number,
      cy: number,
      scale: number,
      angle: number,
      opacity = 1,
    ) => {
      const sprite = atlas.sprites['bus-' + [b.color, b.capacity, symbols ? angle : -1].join('-')]
      batch.push(cx, cy, scale * cells(b), scale, (angle * Math.PI) / 180, ...sprite, opacity)
    }
    for (const b of this.view.buses) {
      const len = cells(b)
      let cx = x - w / 2 + (b.x + (vertical(b) ? 1 : len) / 2) * unit
      let cy = y - h / 2 + (b.y + (vertical(b) ? len : 1) / 2) * unit
      let opacity = 1
      if (move?.type === 'exit' && move.id === b.id) {
        const step = move.t ** 2
        if (b.dir === 'up') cy -= (cy - y + h / 2 + unit) * step
        if (b.dir === 'down') cy += (y + h / 2 - cy + unit) * step
        if (b.dir === 'left') cx -= (cx - x + w / 2 + unit) * step
        if (b.dir === 'right') cx += (x + w / 2 - cx + unit) * step
        opacity = Math.min(1, (1 - move.t) * 3)
      }
      bus(b, cx, cy, unit * 0.97, degrees[b.dir], opacity)
    }
    for (const b of this.view.parked) {
      const slot = this.slots[b.slot]
      const scale = Math.min((slot.w - 4) / cells(b), slot.h - 7)
      let cx = slot.x
      if (move?.id === b.id && move.type === 'arrive') cx -= (cx + slot.w) * (1 - move.t) ** 2
      if (move?.id === b.id && move.type === 'depart')
        cx += (this.bounds.width - cx + slot.w) * move.t ** 2
      bus(b, cx, slot.y - 2, scale, 0)
    }
    if (move?.type === 'board') {
      const dest = this.slots[move.slot],
        t = move.t,
        size = this.front.h * 0.8 * (1 - 0.65 * t)
      const pos = atlas.sprites['person-' + move.color + '-' + Number(symbols)]
      batch.push(
        this.front.x * (1 - t) + dest.x * t,
        this.front.y * (1 - t) + dest.y * t - 12 * Math.sin(Math.PI * t),
        size,
        size,
        0,
        ...pos,
        1 - t * t,
      )
    }
    try {
      if (this.gpu.draw(this.bounds.width, this.bounds.height, new Float32Array(batch))) return
      if (!this.gpu.lost) {
        if (!this.retryFrame)
          this.retryFrame = requestAnimationFrame(() => {
            this.retryFrame = 0
            this.draw()
          })
        return
      }
    } catch (err) {
      console.warn('Grafik wird neu aufgebaut', err)
    }
    this.connect(true).catch(this.fail)
  }

  async animate(events: MoveEvent[], sound: (name: Sound) => void) {
    const v = this.view
    $('queue').scrollLeft = 0
    const play = (event: AnimatedEvent, ms: number) =>
      tween(ms, (t) => {
        this.motion = { ...event, t }
        this.draw()
      })
    for (const event of events) {
      switch (event.type) {
        case 'exit': {
          const { id, slot } = event
          const b = find(v.buses, id)
          const target = this.buttons.get(id)
          if (!b || !target) break
          target.disabled = true
          target.style.opacity = '0'
          await play(event, 215)
          v.buses.splice(v.buses.indexOf(b), 1)
          v.parked.push({ ...b, slot, filled: 0 })
          this.bays()
          await play({ type: 'arrive', id }, 165)
          break
        }
        case 'reveal':
          v.queue[0] = event.color
          this.queue()
          break
        case 'board': {
          v.queue.shift()
          this.queue()
          sound('board')
          await play(event, 105)
          const parked = find(v.parked, event.id)
          if (parked) parked.filled++
          this.bays()
          break
        }
        case 'depart': {
          sound('leave')
          await play(event, 180)
          const index = v.parked.findIndex((bus) => bus.id === event.id)
          if (index >= 0) v.parked.splice(index, 1)
          this.bays()
          break
        }
        case 'unlock': {
          const badges = this.buttons.get(event.id)?.firstElementChild
          if (badges instanceof HTMLElement) badges.hidden = true
          break
        }
      }
      this.motion = null
    }
  }
}
