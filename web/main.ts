// SPDX-License-Identifier: AGPL-3.0-or-later

import init, { Game } from './web.js'
import { Board, describe, group, passenger, reason } from './board.js'
import { Puzzles } from './puzzles.js'
import { LocalGame, registerOffline } from './storage.js'
import { ring, unlock, type Sound } from './sound.js'
import { icon, type Icon } from './icons.js'
import { element as $ } from './dom.js'
import type { Move, PuzzleProfile, Snapshot } from './game-types.js'
import { chooseLanguage, language, setLanguage, t, type Message } from './i18n.js'

function preference(key: 'language' | 'volume', value?: string) {
  try {
    if (value !== undefined) localStorage.setItem('busbande.' + key, value)
    return localStorage.getItem('busbande.' + key)
  } catch {
    // If persistent storage is blocked, the setting still works in this window.
    return null
  }
}
setLanguage(chooseLanguage(navigator.languages, preference('language')))
const savedVolume = Number(preference('volume') ?? 100)
let volume = Number.isFinite(savedVolume) && savedVolume >= 0 && savedVolume <= 100 ? savedVolume : 100

const board = new Board(tap, graphicsError)
const puzzles = new Puzzles()
const store = new LocalGame()
const panel = $('panel', HTMLDialogElement)
const read = (): Snapshot => JSON.parse(game.project())
const reduced = () => snapshot.settings.reduce ?? matchMedia('(prefers-reduced-motion: reduce)').matches
const sound = (name: Sound) => {
  if (snapshot?.settings.sound) ring(name, volume)
}
const rules = [
  'ruleStart',
  'ruleSeats',
  'ruleGate',
  'rulePair',
  'ruleHidden',
  'ruleKey',
  'ruleLight',
] as const
const offlineText = () => t(offline ? 'offlineReady' : 'offlinePending')
let game: Game,
  snapshot: Snapshot,
  busy = true,
  pendingTaps: Set<number> | null = null,
  offline = false,
  unsaved = false,
  volatile = false,
  generation = 0
let storageConflict = false,
  dismiss: (() => void) | null = null
let reloadAfterUpdate = true,
  updateReady = false,
  reloading = false
let idleTimer: number | undefined
// Keep the event behind the current message so a language change preserves a hint or block.
let currentMessage = () => t('startup')
function message(render = guidance) {
  currentMessage = render
  $('message').textContent = render()
}

function updateLabels() {
  $('round').textContent = t('round', { number: snapshot?.number ?? 1 })
  $('hint').setAttribute('aria-label', t(!snapshot || snapshot.losses < 2 ? 'hintLocked' : 'hint'))
}
function localize() {
  document.documentElement.lang = language
  document.title = t('title')
  const labels: Record<string, Message> = {
    options: 'settings',
    help: 'rules',
    platform: 'queue',
    queue: 'queueOrder',
    people: 'showQueue',
    road: 'stop',
    yard: 'lot',
    grid: 'buses',
    actions: 'actions',
    close: 'close',
  }
  for (const [id, key] of Object.entries(labels)) $(id).setAttribute('aria-label', t(key))
  for (const action of ['restart', 'hint', 'skip'] as const) $(action + '-label').textContent = t(action)
  $('all-games').textContent = t('allGames')
  updateLabels()
  message(currentMessage)
  if (snapshot) {
    const highlighted = $('grid').querySelector<HTMLElement>('.hinted')?.dataset.bus
    board.show(snapshot)
    if (highlighted !== undefined) board.highlight(Number(highlighted), true)
  }
}
localize()
function button(text: string, fn: () => void, primary = false, id = '') {
  const b = document.createElement('button')
  b.textContent = text
  if (id) b.id = id
  b.className = primary ? 'primary' : 'secondary'
  b.onclick = fn
  $('content').append(b)
  return b
}
function hide() {
  dismiss = null
  panel.close()
}
function sheet(heading: string, html: string, onClose: (() => void) | null = hide) {
  $('content').onchange = null
  $('heading').textContent = heading
  $('content').innerHTML = html
  $('close').hidden = !onClose
  dismiss = onClose
  if (!panel.open) panel.showModal()
  requestAnimationFrame(() => {
    if (panel.open) {
      panel.scrollTop = 0
      const first = $('content').querySelector<HTMLElement>('input, select, .primary')
      const target = panel.scrollHeight > panel.clientHeight && onClose ? $('close') : first
      target?.focus({ preventScroll: true })
    }
  })
}
$('close').onclick = () => dismiss?.()
panel.oncancel = (e) => {
  e.preventDefault()
  dismiss?.()
}

function enable(active: boolean, gridActive = active) {
  busy = !active
  for (const id of ['options', 'help', 'restart', 'hint', 'skip', 'people'])
    $(id, HTMLButtonElement).disabled = busy
  $('grid').inert = !gridActive
}
function graphicsError(err: unknown) {
  console.error(err)
  sheet(t('graphicsPaused'), '<p>' + t('graphicsMessage') + '</p>', null)
  button(t('reload'), () => location.reload(), true)
}
function errorSheet(title: string, text: string, action: string, retry: () => void) {
  sheet(title, '<p>' + text + '</p>', null)
  button(action, retry, true)
}
function storageWarning() {
  if (storageConflict) {
    return errorSheet(t('conflict'), t('conflictMessage'), t('load'), () => location.reload())
  }
  sheet(t('saveError'), '<p>' + t('saveMessage') + '</p>', null)
  button(
    t('retrySave'),
    async () => {
      hide()
      if (!store.db) return location.reload()
      await save()
      if (!unsaved && !busy) result()
    },
    true,
  )
  button(t('continueHere'), () => {
    volatile = true
    hide()
    message(() => t('volatile'))
    result()
  })
}
async function save(recovering = false) {
  if (volatile) return
  const serial = ++generation
  try {
    await store.save(game.save(), recovering)
    if (serial === generation) {
      unsaved = false
      applyUpdate()
    }
  } catch (e) {
    if (serial !== generation) return
    unsaved = true
    storageConflict = e instanceof Error && e.message === 'conflict'
    if (!busy) storageWarning()
  }
}

async function canSwitch() {
  const pending = store.queue
  try {
    await pending
  } catch {
    return false
  }
  return pending === store.queue && !busy && !volatile && !unsaved && !pendingTaps?.size
}

function applyUpdate() {
  const ready = () => updateReady && reloadAfterUpdate && !reloading && !document.hidden
  if (!ready()) return
  void canSwitch().then((safe) => {
    if (!safe || !ready()) return
    reloading = true
    location.reload()
  })
}

function guidance() {
  const { view, settings, level, intro } = snapshot
  const next = group(view.queue[0], settings.symbols)
  if (intro && level === 0 && snapshot.turn === 0) return t('firstMove', { group: next })
  if (intro && level > 0 && rules[level]) return t(rules[level])
  const ready = view.buses.some((b) => !snapshot.blocks[b.id] && b.color === view.queue[0])
  return t(ready ? 'ready' : 'clearPath', { group: next })
}
function display(focus = false, info = guidance) {
  const focused = document.activeElement
  const focusedBus = focused instanceof HTMLElement ? Number(focused.dataset.bus) : NaN
  snapshot = read()
  board.show(snapshot)
  updateLabels()
  $('hint').setAttribute('aria-disabled', String(snapshot.losses < 2))
  message(info)
  enable(true)
  puzzles.prepare(snapshot)
  if (focus) board.focus(focusedBus)
  if (unsaved && !volatile) storageWarning()
  else result()
  applyUpdate()
}

function celebrate() {
  const box = $('content')
  const badge = box.querySelector('img')
  if (reduced()) return
  badge?.animate(
    [
      { transform: 'scale(.72) rotate(-12deg)' },
      { transform: 'scale(1.09) rotate(6deg)' },
      { transform: 'scale(1)' },
    ],
    { duration: 420, easing: 'ease-out' },
  )
  for (let i = 0; i < 18; i++) {
    const paper = document.createElement('i')
    paper.className = 'confetti'
    paper.setAttribute('aria-hidden', 'true')
    paper.style.background = ['#ffc61f', '#fc794d', '#58d0bd', '#517dcb'][i % 4]
    box.append(paper)
    const x = (i % 2 === 0 ? 1 : -1) * (45 + i * 5)
    paper
      .animate(
        Array.from({ length: 25 }, (_, frame) => {
          const t = frame / 24
          const y = 235 * t * t - (145 + i * 5) * t
          return {
            opacity: Math.min(1, 4 - 4 * t),
            transform: 'translate(' + x * t + 'px,' + y + 'px) rotate(' + (i + 4) * 38 * t + 'deg)',
          }
        }),
        { duration: 790 + i * 15 },
      )
      .finished.then(() => paper.remove())
  }
}

function result() {
  if (snapshot.view.outcome === 'playing') return
  const win = snapshot.view.outcome === 'won'
  const fips = '<img alt="" src="' + $('coach').querySelector('img')?.src + '">'
  if (win) {
    sheet(
      t('won'),
      fips +
        '<p>' +
        t(snapshot.wins === 1 ? 'oneWin' : 'manyWins', {
          number: snapshot.number,
          wins: snapshot.wins,
        }) +
        '</p>',
      null,
    )
    button(t('next'), () => next(false), true, 'next')
    celebrate()
  } else {
    const free = snapshot.view.slots - snapshot.view.parked.length
    const detail = t(free ? 'blockedLoss' : 'fullLoss', {
      group: group(snapshot.view.queue[0], snapshot.settings.symbols),
    })
    sheet(
      t('lost'),
      fips + '<p>' + detail + '</p>' + (snapshot.losses < 2 ? '<p>' + t('hintComing') + '</p>' : ''),
      null,
    )
    button(t('again'), () => restart(), true, 'retry')
    if (snapshot.losses >= 2) button(t('withHint'), () => restart(true), false, 'retryHint')
    button(t('skip'), skip, false, 'pass')
  }
}

async function next(skipRound: boolean) {
  enable(false)
  puzzles.stopHint()
  hide()
  message(() => t('checking'))
  const profile: PuzzleProfile = JSON.parse(game.project())
  const candidate = await puzzles.next(profile)
  if (!candidate || !game.install(candidate, skipRound)) {
    return errorSheet(t('noPuzzle'), t('checkFailed'), t('retry'), () => next(skipRound))
  }
  await save()
  display(skipRound)
}
function interruptHint() {
  puzzles.stopHint()
  board.highlight(null)
}
function restart(withHint = false) {
  interruptHint()
  hide()
  if (!game.restart()) return result()
  save()
  display(true)
  if (withHint) hint()
}
function skip() {
  sheet(t('skipPuzzle'), '<p>' + t('skipMessage') + '</p>', () => {
    hide()
    result()
  })
  button(t('skip'), () => next(true), true, 'confirmSkip')
  button(t('back'), () => dismiss?.())
}

async function hint() {
  if (snapshot.losses < 2) {
    message(() => t(snapshot.losses === 1 ? 'hintSoon' : 'hintWait'))
    return
  }
  const position = game.request_hint()
  if (!position) return
  const current = snapshot
  message(() => t('solving'))
  save()
  const advice = await puzzles.hint(position)
  if (busy || !advice || current !== snapshot) return
  puzzles.prepare(snapshot)
  if (advice === 'unknown') return message(() => t('hintUnknown'))
  if (advice === 'restart') return message(() => t('hintRestart'))
  const id = Number(advice)
  const bus = snapshot.view.buses.find((b) => b.id === id)
  if (!bus) return
  board.highlight(id, true)
  sound('tip')
  message(() => t('hintMove', { bus: describe(bus, snapshot.settings.symbols) }))
}

async function tap(s: Snapshot, id: number) {
  if (s !== snapshot || panel.open) return
  if (pendingTaps) {
    pendingTaps.add(id)
    return
  }
  if (busy) return

  pendingTaps = new Set([id])
  try {
    for (const bus of pendingTaps) {
      if (panel.open || snapshot.view.outcome !== 'playing') break
      if (snapshot.view.buses.some((b) => b.id === bus)) await playBus(snapshot, bus)
      pendingTaps.delete(bus)
    }
  } finally {
    pendingTaps = null
  }
}

async function playBus(s: Snapshot, id: number) {
  interruptHint()
  const move: Move | null = JSON.parse(game.select(s.number, s.turn, id))
  if (!move) return
  if ('block' in move) {
    board.highlight('id' in move.block ? move.block.id : id)
    message(() => reason(move.block, snapshot))
    sound('blocked')
    return
  }
  const focus = $('grid').contains(document.activeElement)
  enable(false, true)
  const saved = save()
  sound('go')
  const count = move.events.filter((e) => e.type === 'board').length
  if (!reduced()) await board.animate(move.events, sound)
  await saved
  const view = read().view
  const waiting = view.slots - view.parked.length
  const info = () =>
    [
      count === 0 ? t('noBoarding') : t('boarded', { count }),
      t(waiting === 1 ? 'oneFree' : 'manyFree', { count: waiting }),
      view.queue.length ? t('front', { group: group(view.queue[0], snapshot.settings.symbols) }) : '',
    ]
      .filter(Boolean)
      .join(' ')
  if (view.outcome !== 'playing') sound(view.outcome)
  else if (reduced() && count) sound('board')
  display(focus || $('grid').contains(document.activeElement), info)
}

function options() {
  const settings = snapshot.settings
  sheet(
    t('settings'),
    '<div class="stat">' +
      icon('cup') +
      ' ' +
      t('solved') +
      ' <b>' +
      snapshot.wins.toLocaleString(language) +
      '</b></div>' +
      '<label>' +
      t('language') +
      '<select id="language"><option lang="de" value="de">Deutsch</option><option lang="en" value="en">English</option></select></label>' +
      '<label>' +
      t('symbols') +
      '<input type="checkbox" id="symbols"></label>' +
      '<label>' +
      t('sound') +
      '<input type="checkbox" id="sound"></label>' +
      '<label>' +
      t('volume') +
      '<input id="volume" type="range" min="0" max="100"></label>' +
      '<label>' +
      t('motion') +
      '<select id="reduce"><option value="auto">' +
      t('system') +
      '</option><option value="true">' +
      t('reduced') +
      '</option><option value="false">' +
      t('normal') +
      '</option></select></label>' +
      '<p id="offline">' +
      offlineText() +
      '</p>' +
      '<p>' +
      t('localSave') +
      '</p>' +
      '<p><span id="game-version">Version __GAME_VERSION__</span><br>' +
      '<a href="https://github.com/mpwg/busbande/tree/__SOURCE_REVISION__" target="_blank" rel="noopener noreferrer">' +
      t('source') +
      '</a></p>',
  )
  const locale = $('language', HTMLSelectElement)
  locale.value = language
  locale.onchange = (event) => {
    event.stopPropagation()
    setLanguage(chooseLanguage([], locale.value))
    preference('language', language)
    localize()
    options()
    requestAnimationFrame(() => {
      if (panel.open) document.getElementById('language')?.focus()
    })
  }
  const slider = $('volume', HTMLInputElement)
  slider.value = String(volume)
  slider.oninput = () => {
    volume = slider.valueAsNumber
    preference('volume', slider.value)
  }
  slider.onchange = (event) => {
    event.stopPropagation()
    sound('board')
  }
  const symbols = $('symbols', HTMLInputElement)
  const soundToggle = $('sound', HTMLInputElement)
  const reduce = $('reduce', HTMLSelectElement)
  symbols.checked = settings.symbols
  soundToggle.checked = settings.sound
  reduce.value = String(settings.reduce ?? 'auto')
  $('content').onchange = () => {
    const mode = reduce.value
    game.configure(symbols.checked, soundToggle.checked, mode === 'auto' ? undefined : mode === 'true')
    save()
    snapshot = read()
    board.show(snapshot)
    message()
    if (snapshot.settings.sound) unlock()
  }
  if (volatile)
    button(t('trySaving'), () => {
      volatile = false
      hide()
      storageWarning()
    })
  button(t('installHelp'), () => installInfo(options))
  button(t('done'), hide, true)
}
function installInfo(back: () => void) {
  sheet(
    t('install'),
    '<p>' +
      t('installIntro') +
      '</p>' +
      '<p><strong>iPhone</strong> · ' +
      t('installIPhone') +
      '</p>' +
      '<p><strong>Android</strong> · ' +
      t('installAndroid') +
      '</p>' +
      '<p>' +
      t('installNote') +
      '</p>',
    back,
  )
  button(t('back'), back, true)
}

function help() {
  const entries: [Icon, string][] = [
    ['again', t('helpRestart')],
    ['bulb', t('helpHint')],
    ['skip', t('helpSkip')],
    ['gate', t('ruleGate')],
    ['pair', t('rulePair') + ' ' + t('pairOrder')],
    ['lock', t('ruleKey')],
    ['go', t('ruleLight')],
  ]
  sheet(
    t('helpTitle'),
    '<p>' +
      t('helpQueue') +
      '</p><p>' +
      t('helpExit') +
      '</p><p>' +
      t('helpBoard') +
      ' ' +
      t('ruleSeats') +
      '</p><p>' +
      t('helpLoss') +
      '</p>' +
      entries.map(([name, text]) => '<div class="rule">' + icon(name) + text + '</div>').join('') +
      '<p>' +
      t('ruleHidden') +
      '</p>',
  )
  button(t('gotIt'), hide, true)
}
function showQueue() {
  sheet(t('queue'), '<p>' + t('queueHelp') + '</p><ol class="order"></ol>')
  const list = $('content').querySelector('ol')
  snapshot.view.queue.forEach((c, i) => {
    const li = document.createElement('li')
    const tile = passenger(c, snapshot.settings.symbols, i)
    tile.setAttribute('aria-hidden', 'true')
    li.setAttribute('aria-label', i + 1 + '. ' + group(c, snapshot.settings.symbols))
    li.append(tile, String(i + 1))
    list?.append(li)
  })
  button(t('backToGame'), hide, true)
}

$('options').onclick = options
$('help').onclick = help
$('people').onclick = showQueue
$('restart').onclick = () => restart()
$('hint').onclick = hint
$('skip').onclick = skip
function startAudio() {
  if (snapshot?.settings.sound) unlock()
}
document.addEventListener('pointerdown', startAudio)
document.addEventListener('keydown', startAudio)
document.addEventListener('click', () => navigator.storage?.persist?.().catch(() => {}), { once: true })
// Do not reload underneath a gesture. An idle window can resume even if the
// player never leaves the tab after the new worker becomes ready.
function resumeUpdates() {
  window.clearTimeout(idleTimer)
  reloadAfterUpdate = true
  applyUpdate()
}

for (const event of ['pointerdown', 'keydown', 'pointerup', 'pointercancel', 'keyup', 'click']) {
  document.addEventListener(
    event,
    () => {
      reloadAfterUpdate = false
      window.clearTimeout(idleTimer)
      if (event !== 'pointerdown' && event !== 'keydown') {
        idleTimer = window.setTimeout(resumeUpdates, 3000)
      }
    },
    { capture: true },
  )
}
registerOffline(
  (ok, newer) => {
    if (!newer) offline = ok
    updateReady = newer
    const status = document.getElementById('offline')
    if (status) status.textContent = offlineText()
    applyUpdate()
  },
  resumeUpdates,
  canSwitch,
).catch(() => {
  offline = false
})

async function launch() {
  const engine = init()
  const graphics = board.start()
  const data = await store.open().catch(() => null)
  await engine
  try {
    await graphics
  } catch (err) {
    return graphicsError(err)
  }
  if (!data) {
    errorSheet(t('storageUnavailable'), t('storageMessage'), t('retry'), () => location.reload())
    button(t('withoutSaving'), () => {
      volatile = true
      game = new Game('')
      next(false)
    })
    return
  }
  try {
    game = new Game(data.snapshot ?? '')
  } catch {
    errorSheet(t('corrupt'), t('corruptMessage'), t('reloadAgain'), () => location.reload())
    if (data.previous) {
      let previous
      try {
        previous = new Game(data.previous)
      } catch {
        return
      }
      button(t('restore'), async () => {
        game = previous
        hide()
        await save(true)
        display()
      })
    }
    return
  }
  if (data.snapshot) return display()
  await next(false)
  if (
    !panel.open &&
    /iPhone|iPad|iPod/.test(navigator.userAgent) &&
    !('standalone' in navigator && navigator.standalone)
  ) {
    const welcome = () => {
      sheet(t('welcome'), '<p>' + t('welcomeNote') + '</p>')
      button(t('browser'), hide, true)
      button(t('installSteps'), () => installInfo(welcome))
    }
    welcome()
  }
}
launch().catch((err) => {
  console.error(err)
  errorSheet(t('startError'), t('startMessage'), t('reloadAgain'), () => location.reload())
})
