// SPDX-License-Identifier: AGPL-3.0-or-later

import init, { Game } from './web.js'
import { Board, describe, group, passenger, reason } from './board.js'
import { Puzzles } from './puzzles.js'
import { LocalGame, registerOffline } from './storage.js'
import { ring, unlock, type Sound } from './sound.js'
import { icon, type Icon } from './icons.js'
import { element as $ } from './dom.js'
import type { Move, PuzzleProfile, Snapshot } from './game-types.js'
const board = new Board(tap, graphicsError)
const puzzles = new Puzzles()
const store = new LocalGame()
const panel = $('panel', HTMLDialogElement)
const read = (): Snapshot => JSON.parse(game.project())
const reduced = () => snapshot.settings.reduce ?? matchMedia('(prefers-reduced-motion: reduce)').matches
const sound = (name: Sound) => {
  if (snapshot?.settings.sound) ring(name)
}
const rules = [
  'Tippe auf einen freien Bus. Wer vorne steht, steigt zuerst ein.',
  'Kurze Busse haben 3 Sitze, lange 6. Erst volle Busse fahren ab.',
  'Der Bus mit dem Pfeil an der Schranke öffnet den Weg.',
  'Busse mit Kette starten zusammen. Dafür brauchst du zwei freie Plätze.',
  'Das Fragezeichen zeigt seine Farbe erst ganz vorne. Du kannst ohne Raten gewinnen.',
  'Schicke zuerst den Bus mit dem Schlüssel los. Er öffnet das Schloss.',
  'Nach jedem Zug wechselt die Ampel. Nur Grün hat freie Fahrt.',
]
const offlineText = () =>
  offline ? 'Alle Spieldateien sind offline verfügbar.' : 'Offline-Verfügbarkeit noch nicht bestätigt.'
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
  updateReady = false
function message(str: string) {
  $('message').textContent = str
}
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
  sheet(
    'Grafik pausiert',
    '<p>Die Grafik konnte nicht gestartet werden. Prüfe, ob die Grafikbeschleunigung aktiv ist.</p>',
    null,
  )
  button('Neu laden', () => location.reload(), true)
}
function errorSheet(title: string, text: string, action: string, retry: () => void) {
  sheet(title, '<p>' + text + '</p>', null)
  button(action, retry, true)
}
function storageWarning() {
  if (storageConflict) {
    return errorSheet(
      'Neuerer Spielstand',
      'Ein anderes Fenster hat bereits gespeichert. Dein letzter Zug wurde hier nicht übernommen.',
      'Spielstand laden',
      () => location.reload(),
    )
  }
  sheet(
    'Speichern fehlgeschlagen',
    '<p>Dein aktueller Zug ist nur in diesem Fenster verfügbar. Gib bei Bedarf Speicherplatz frei und versuche es erneut.</p>',
    null,
  )
  button(
    'Erneut speichern',
    async () => {
      hide()
      if (!store.db) return location.reload()
      await save()
      if (!unsaved && !busy) result()
    },
    true,
  )
  button('Hier weiterspielen', () => {
    volatile = true
    hide()
    message('Achtung, dein Fortschritt ist nur in diesem Fenster verfügbar.')
    result()
  })
}
async function save(recovering = false) {
  if (volatile) return
  const serial = ++generation
  try {
    await store.save(game.save(), recovering)
    if (serial === generation) unsaved = false
  } catch (e) {
    if (serial !== generation) return
    unsaved = true
    storageConflict = e instanceof Error && e.message === 'conflict'
    if (!busy) storageWarning()
  }
}

function applyUpdate() {
  const canReload = () =>
    updateReady && reloadAfterUpdate && !document.hidden && !busy && !volatile && !unsaved
  if (!canReload()) return
  const pending = store.queue
  void pending.then(
    () => {
      if (pending !== store.queue || !canReload()) return
      reloadAfterUpdate = false
      location.reload()
    },
    () => {},
  )
}

function guidance() {
  const { view, settings, level, intro } = snapshot
  if (intro && level === 0 && snapshot.turn === 0)
    return 'Vorne wartet ' + group(view.queue[0], settings.symbols) + '. Tippe auf einen passenden Bus.'
  if (intro && level > 0 && rules[level]) return rules[level]
  const next = group(view.queue[0], settings.symbols)
  const ready = view.buses.some((b) => !snapshot.blocks[b.id] && b.color === view.queue[0])
  return (
    'Vorne wartet ' +
    next +
    (ready ? '. Schicke einen passenden Bus los.' : '. Mache zuerst den Weg frei.')
  )
}
function display(focus = false, info = '') {
  const focused = document.activeElement
  const focusedBus = focused instanceof HTMLElement ? Number(focused.dataset.bus) : NaN
  snapshot = read()
  board.show(snapshot)
  $('round').textContent = 'Runde ' + snapshot.number
  $('hint').setAttribute('aria-disabled', String(snapshot.losses < 2))
  $('hint').setAttribute(
    'aria-label',
    snapshot.losses < 2 ? 'Tipp, verfügbar nach zwei Niederlagen' : 'Tipp',
  )
  message(info || guidance())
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
      'Alle an Bord!',
      fips +
        '<p>Runde ' +
        snapshot.number +
        ' geschafft. Du hast insgesamt ' +
        snapshot.wins +
        (snapshot.wins === 1 ? ' Rätsel gelöst.' : ' Rätsel gelöst.') +
        '</p>',
      null,
    )
    button('Nächste Runde', () => next(false), true, 'next')
    celebrate()
  } else {
    const free = snapshot.view.slots - snapshot.view.parked.length
    const detail = free ? 'Kein Bus kann mehr ausfahren.' : 'Alle Stellplätze sind belegt.'
    sheet(
      'Stau an der Haltestelle',
      fips +
        '<p>' +
        detail +
        ' Vorne wartet ' +
        group(snapshot.view.queue[0], snapshot.settings.symbols) +
        '.</p>' +
        (snapshot.losses < 2
          ? '<p>Nach der nächsten Niederlage bekommst du einen kostenlosen Tipp.</p>'
          : ''),
      null,
    )
    button('Noch einmal', () => restart(), true, 'retry')
    if (snapshot.losses >= 2) button('Mit Tipp neu starten', () => restart(true), false, 'retryHint')
    button('Überspringen', skip, false, 'pass')
  }
}

async function next(skipRound: boolean) {
  enable(false)
  puzzles.stopHint()
  hide()
  message('Fips prüft das nächste Rätsel …')
  const profile: PuzzleProfile = JSON.parse(game.project())
  const candidate = await puzzles.next(profile)
  if (!candidate || !game.install(candidate, skipRound)) {
    return errorSheet(
      'Noch kein neues Rätsel',
      'Die Prüfung konnte nicht abgeschlossen werden. Dein bisheriger Stand bleibt erhalten.',
      'Erneut versuchen',
      () => next(skipRound),
    )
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
  sheet(
    'Rätsel überspringen',
    '<p>Du bekommst ein neues Rätsel. Dieses zählt weder als Sieg noch für deine Schwierigkeit.</p>',
    () => {
      hide()
      result()
    },
  )
  button('Überspringen', () => next(true), true, 'confirmSkip')
  button('Zurück', () => dismiss?.())
}

async function hint() {
  if (snapshot.losses < 2) {
    message(
      snapshot.losses === 1
        ? 'Noch ein Fehlversuch, dann helfe ich dir.'
        : 'Nach zwei Niederlagen zeige ich dir kostenlos einen sicheren Zug.',
    )
    return
  }
  const position = game.request_hint()
  if (!position) return
  const current = snapshot
  message('Fips sucht eine sichere Ausfahrt …')
  save()
  const advice = await puzzles.hint(position)
  if (busy || !advice || current !== snapshot) return
  puzzles.prepare(snapshot)
  if (advice === 'unknown') return message('Noch kein sicherer Zug gefunden. Versuche den Tipp erneut.')
  if (advice === 'restart')
    return message('Von hier gibt es keinen sicheren Weg mehr. Starte die Runde neu.')
  const id = Number(advice)
  const bus = snapshot.view.buses.find((b) => b.id === id)
  if (!bus) return
  board.highlight(id, true)
  sound('tip')
  message('Sicherer Zug für ' + describe(bus, snapshot.settings.symbols) + '.')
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
    message(reason(move.block, snapshot))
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
  const info =
    (count === 0 ? 'Niemand' : String(count)) +
    ' eingestiegen. ' +
    waiting +
    (waiting === 1 ? ' Platz frei.' : ' Plätze frei.') +
    (view.queue.length ? ' Vorne wartet ' + group(view.queue[0], s.settings.symbols) + '.' : '')
  if (view.outcome !== 'playing') sound(view.outcome)
  else if (reduced() && count) sound('board')
  display(focus || $('grid').contains(document.activeElement), info)
}

function options() {
  const settings = snapshot.settings
  sheet(
    'Einstellungen',
    '<div class="stat">' +
      icon('cup') +
      ' Gelöste Rätsel <b>' +
      snapshot.wins +
      '</b></div>' +
      '<label>Gruppensymbole<input type="checkbox" id="symbols"></label>' +
      '<label>Klänge<input type="checkbox" id="sound"></label>' +
      '<label>Bewegung<select id="reduce"><option value="auto">Wie im System</option><option value="true">Reduziert</option><option value="false">Normal</option></select></label>' +
      '<p id="offline">' +
      offlineText() +
      '</p>' +
      '<p>Dein Spielstand bleibt lokal. Beim Löschen der Websitedaten geht er verloren. Die installierte App und der Browser können getrennte Spielstände haben.</p>' +
      '<p><span id="game-version">Version __GAME_VERSION__</span><br>' +
      '<a href="https://github.com/mpwg/busbande/tree/__SOURCE_REVISION__" target="_blank" rel="noopener noreferrer">Quellcode (AGPL-3.0-or-later)</a></p>',
  )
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
    message(guidance())
    if (snapshot.settings.sound) unlock()
  }
  if (volatile)
    button('Speichern erneut versuchen', () => {
      volatile = false
      hide()
      storageWarning()
    })
  button('Installationshilfe', () => installInfo(options))
  button('Fertig', hide, true)
}
function installInfo(back: () => void) {
  sheet(
    'Auf den Startbildschirm',
    '<p>Du kannst direkt im Browser spielen oder die App für den schnellen Zugriff installieren.</p>' +
      '<p><strong>iPhone</strong> · In Safari „Teilen“ und „Zum Home-Bildschirm“ wählen. Als Web-App öffnen.</p>' +
      '<p><strong>Android</strong> · Im Chrome-Menü „Zum Startbildschirm hinzufügen“ wählen.</p>' +
      '<p>Die App kann mit einem eigenen, leeren Spielstand starten. Installiere sie am besten vor der ersten Runde.</p>',
    back,
  )
  button('Zurück', back, true)
}

function help() {
  const entries: [Icon, string][] = [
    ['again', 'Ein blockierter Bus bleibt stehen. Ein Neustart wiederholt genau dieses Rätsel.'],
    ['bulb', 'Nach zwei Niederlagen kannst du jederzeit einen sicheren Zug anfordern.'],
    ['skip', 'Überspringen ändert weder Siege noch Schwierigkeit.'],
    ['gate', rules[2]],
    ['pair', rules[3] + ' Die Nummern bestimmen die Ankunftsreihenfolge.'],
    ['lock', rules[5]],
    ['go', rules[6]],
  ]
  sheet(
    'So geht’s',
    '<p>Bringe alle Fahrgäste an Bord. Links am Haltestellenschild beginnt die Schlange. Tippe auf die Zahl rechts für die ganze Reihenfolge.</p>' +
      '<p>Tippe einen Bus an. Er braucht in Pfeilrichtung freie Bahn bis zum Rand und einen freien Stellplatz.</p>' +
      '<p>Nur die vorderste Person steigt ein. Farbe und Zeichen müssen passen. Bei zwei passenden Bussen hat der zuerst angekommene Vorrang. ' +
      rules[1] +
      '</p>' +
      '<p>Kann niemand einsteigen und kein Bus ausfahren, ist die Runde verloren. Die nächsten Rätsel passen sich deinem Können an.</p>' +
      entries.map(([name, text]) => '<div class="rule">' + icon(name) + text + '</div>').join('') +
      '<p>' +
      rules[4] +
      '</p>',
  )
  button('Verstanden', hide, true)
}
function showQueue() {
  sheet('Warteschlange', '<p>Die Nummern zeigen, wer zuerst einsteigt.</p><ol class="order"></ol>')
  const list = $('content').querySelector('ol')
  snapshot.view.queue.forEach((c, i) => {
    const li = document.createElement('li')
    const tile = passenger(c, snapshot.settings.symbols, i)
    tile.setAttribute('aria-hidden', 'true')
    li.setAttribute('aria-label', i + 1 + '. ' + group(c, snapshot.settings.symbols))
    li.append(tile, String(i + 1))
    list?.append(li)
  })
  button('Zurück zum Spiel', hide, true)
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
for (const event of ['pointerdown', 'keydown', 'click']) {
  document.addEventListener(
    event,
    () => {
      reloadAfterUpdate = false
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
  () => {
    reloadAfterUpdate = true
  },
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
    errorSheet(
      'Speicher nicht verfügbar',
      'Deine bisherigen Daten werden nicht überschrieben. Ohne lokalen Speicher geht neuer Fortschritt beim Schließen verloren.',
      'Erneut versuchen',
      () => location.reload(),
    )
    button('Ohne Speichern spielen', () => {
      volatile = true
      game = new Game('')
      next(false)
    })
    return
  }
  try {
    game = new Game(data.snapshot ?? '')
  } catch {
    errorSheet(
      'Spielstand nicht lesbar',
      'Diese Version kann die gespeicherte Runde nicht lesen. Die Daten bleiben unverändert.',
      'Erneut laden',
      () => location.reload(),
    )
    if (data.previous) {
      let previous
      try {
        previous = new Game(data.previous)
      } catch {
        return
      }
      button('Vorherigen Stand wiederherstellen', async () => {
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
      sheet(
        'Bevor du losfährst',
        '<p>Safari und die installierte App speichern getrennt. Wenn du vom Home-Bildschirm spielen möchtest, füge die App am besten jetzt hinzu.</p>',
      )
      button('Im Browser spielen', hide, true)
      button('So installierst du die App', () => installInfo(welcome))
    }
    welcome()
  }
}
launch().catch((err) => {
  console.error(err)
  errorSheet(
    'Start unterbrochen',
    'Bitte prüfe deine Verbindung und lade die Spieldateien erneut.',
    'Erneut laden',
    () => location.reload(),
  )
})
