// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { onTestFinished, test } from 'bun:test'
import { chromium, webkit } from 'playwright'
import { server } from '../scripts/serve.ts'
import type { Game } from '../target/site-types/web.js'
import type { Bus, Move, PuzzleProfile, Snapshot } from '../web/game-types.js'
import type { Candidate, GameSave, NativeTrace, State } from './game-types.js'

const native: NativeTrace[] = execFileSync(
  'cargo',
  ['run', '--locked', '-q', '-p', 'puzzles', '--example', 'traces'],
  {
    encoding: 'utf8',
  },
)
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))

// Run the actual distribution modules in one fresh origin per engine. No UI,
// service worker or live game is involved in this deterministic workload.
for (const engine of [chromium, webkit]) {
  test(`${engine.name()} · Wasm rules, solver and adaptive progression`, async () => {
    const releases = (await readdir('dist')).filter((name) => name.startsWith('v-'))
    assert.equal(releases.length, 1, 'Expected one release in dist')
    const host = server()
    onTestFinished(() => host.stop(true))
    const url = host.url.href
    const browser = await engine.launch()
    onTestFinished(() => browser.close())
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    await page.route(url, (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }),
    )
    await page.goto(url)
    const stats = await page.evaluate(exercise, { release: releases[0], native })
    console.info(JSON.stringify(stats))
    assert.equal(stats.wins, 108)
    assert.deepEqual(stats.byTier, [6, 6, 6, 6, 6, 6, 6, 5, 61])
    assert.equal(stats.nativeRounds, 10)
    assert.equal(stats.intros, 7)
    assert.ok(stats.masked > 0)
    assert.equal(stats.fallbacks, 0)
  }, 120_000)
}

async function exercise({ release, native }: { release: string; native: NativeTrace[] }) {
  const {
    default: initWorker,
    generate,
    advice,
  }: typeof import('../target/site-types/worker.js') = await import(`./${release}/worker.js`)
  const { default: initWeb, Game }: typeof import('../target/site-types/web.js') = await import(
    `./${release}/web.js`
  )
  await Promise.all([initWorker(), initWeb()])

  let context = 'native cases'
  function check(condition: unknown, message: string): asserts condition {
    if (!condition) throw Error(`${context}: ${message}`)
  }
  // Rust's serialized struct and serde_json::Value can have different key orders.
  function equal(a: unknown, b: unknown): boolean {
    if (a === b) return true
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
    const left = a as Record<string, unknown>
    const right = b as Record<string, unknown>
    return (
      Array.isArray(a) === Array.isArray(b) &&
      Object.keys(a).length === Object.keys(b).length &&
      Object.keys(a).every((key) => equal(left[key], right[key]))
    )
  }

  const stats = {
    byTier: Array.from({ length: 9 }, () => 0),
    intros: 0,
    masked: 0,
    fallbacks: 0,
    moves: 0,
    nativeRounds: 0,
    nativeMoves: 0,
  }

  function solve(game: Game, reference?: NativeTrace) {
    const moves: number[] = []
    const {
      round: { state: start },
    }: GameSave = JSON.parse(game.save())
    if (reference) check(equal(start, reference.start), 'generator differs from native Rust')
    let boarded = 0
    for (;;) {
      const { view, number, turn, blocks }: Snapshot = JSON.parse(game.project())
      // The private state goes to the solver, never to the public projection.
      const {
        round: { state },
      }: GameSave = JSON.parse(game.save())
      const { hidden, queue, ...open } = state
      const visible = queue.map((color, i) => (hidden.includes(i) ? null : color))
      const outcome = queue.length ? 'playing' : 'won'
      check(equal(view, { ...open, queue: visible, outcome }), `public view at turn ${turn}`)
      check(turn === moves.length, 'unexpected move count')
      if (reference && turn) {
        const step = reference.steps[turn - 1]
        check(equal(step.state, state) && equal(step.view, view), `different state after [${moves}]`)
      }
      if (outcome === 'won') break
      check(turn < start.buses.length, 'solver made no progress')
      const id = Number(advice(JSON.stringify(state)))
      check(view.buses.some((bus) => bus.id === id) && !blocks[id], `illegal advice after [${moves}]`)
      const move: Move | null = JSON.parse(game.select(number, turn, id))
      check(move && 'events' in move && move.events[0]?.type === 'exit', `move ${id} rejected`)
      const { events } = move
      if (reference) {
        const step = reference.steps[turn]
        check(
          step?.id === id && equal(step.events, events),
          `different native hint or events at ${turn}`,
        )
      }
      for (const e of events) {
        if (e.type === 'board') check(e.color === start.queue[boarded++], 'passenger skipped the queue')
      }
      moves.push(id)
    }
    check(boarded === start.queue.length, 'missing passengers')
    if (reference) {
      check(moves.length === reference.steps.length, 'native move count differs')
      stats.nativeRounds++
      stats.nativeMoves += moves.length
    }
    return moves
  }

  function fixture(state: State) {
    const game = new Game('')
    const { rules }: PuzzleProfile = JSON.parse(game.project())
    const candidate = { rules, seed: 1, tier: 0, fingerprint: 1, fallback: false, state }
    check(game.install(JSON.stringify(candidate), false), 'fixture rejected')
    return game
  }

  // Match crates/web's one_bay_restart_tips_and_exactly_one_win.
  const example = native.find((trace) => trace.seed === null)
  check(example, 'missing native restart trace')
  const two = fixture(example.start)
  for (let attempt = 0; attempt < 2; attempt++) {
    check(two.request_hint() == null, 'premature hint')
    two.select(1, 0, 2)
    check(JSON.parse(two.project()).view.outcome === 'lost' && two.restart(), 'loss or restart missing')
  }
  const position = two.request_hint()
  check(position && advice(position) === '1', 'incorrect recovery hint')
  check(two.select(1, 1, 1) === 'null', 'stale turn accepted')
  solve(two, example)
  two.select(1, 2, 2)
  check(!two.restart() && JSON.parse(two.project()).wins === 1, 'incorrect win count')
  two.free()

  // Same hidden worlds and trace as crates/puzzles/tests/fairness.rs.
  const bus = (id: number, x: number, y: number, color: number): Bus => ({
    id,
    x,
    y,
    dir: 'up',
    color,
    capacity: 3,
    pair: null,
    gate: null,
    key: null,
    light: null,
  })
  const yard = {
    width: 3,
    height: 4,
    slots: 2,
    phase: false,
    parked: [],
    buses: [bus(1, 0, 0, 0), bus(2, 0, 2, 2), bus(3, 2, 0, 4), bus(4, 2, 2, 2)],
  }
  for (const [a, b] of [
    [0, 4],
    [4, 0],
  ]) {
    const fair = fixture({ ...yard, queue: [2, 2, 2, a, b, 0, 0, 4, 4, 2, 2, 2], hidden: [3, 4] })
    check(equal(solve(fair), [1, 2, 3, 4]), 'solution depends on hidden information')
    fair.free()
    const guess = { ...yard, queue: [2, 2, a, 2, b, 0, 0, 4, 4, 2, 2, 2], hidden: [2, 4] }
    check(advice(JSON.stringify(guess)) === 'restart', 'unsafe guess')
  }

  // The timeout path must produce a playable board, respect recent boards
  // and leave the actual introduction pending.
  const fallback = new Game('')
  const first = generate(0, 0, true, '[]', true)
  check(JSON.parse(first).fallback && fallback.install(first, false), 'fallback rejected')
  solve(fallback)
  const { recent, tutorial }: PuzzleProfile = JSON.parse(fallback.project())
  check(tutorial && !fallback.install(first, false), 'fallback displaced intro or repeated')
  check(fallback.install(generate(0, 0, true, JSON.stringify(recent), true), false), 'failed to reroll')
  fallback.free()

  // Reserve seeds 0–8 for the first ordinary game of each tier. Progress
  // through the real skill model without modifying the saved profile.
  const references = new Map(native.filter((r) => r.seed !== null).map((r) => [r.tier, r]))
  let nextSeed = references.size
  const times: number[] = []
  const started = performance.now()
  let game = new Game('')
  for (let round = 1; round <= 108; round++) {
    const { tier, tutorial, recent }: PuzzleProfile = JSON.parse(game.project())
    const reference = tutorial ? undefined : references.get(tier)
    if (reference) references.delete(tier)
    const seed = reference?.seed ?? nextSeed++
    context = `seed=${seed} tier=${tier} tutorial=${tutorial}`
    const before = performance.now()
    const raw = generate(seed, tier, tutorial, JSON.stringify(recent), false)
    times.push(performance.now() - before)
    const puzzle: Candidate = JSON.parse(raw)
    check(!recent.includes(puzzle.fingerprint), 'recent board repeated')
    check(game.install(raw, false), 'generated puzzle rejected')
    const { number, intro, view }: Snapshot = JSON.parse(game.project())
    check(number === round && intro === (tutorial && !puzzle.fallback), 'incorrect progression')
    stats.byTier[tier]++
    stats.intros += Number(intro)
    stats.fallbacks += Number(puzzle.fallback)
    stats.masked += Number(view.queue.includes(null))
    stats.moves += solve(game, reference).length
    const restored = new Game(game.save())
    check(restored.project() === game.project(), 'save and replay diverged')
    game.free()
    game = restored
  }
  const { wins }: Snapshot = JSON.parse(game.project())
  game.free()
  const elapsedMs = Math.round(performance.now() - started)
  times.sort((a, b) => a - b)
  const percentile = (p: number) => Number(times[Math.ceil(times.length * p) - 1].toFixed(2))
  return {
    ...stats,
    wins,
    elapsedMs,
    generationMs: { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) },
  }
}
