// SPDX-License-Identifier: AGPL-3.0-or-later

// JSON contracts from Game::project and Game::select in crates/web.
export interface PuzzleProfile {
  number: number
  tier: number
  tutorial: boolean
  recent: number[]
  rules: number
}

export interface Snapshot extends PuzzleProfile {
  wins: number
  settings: { symbols: boolean; sound: boolean; reduce: boolean | null }
  blocks: Partial<Record<number, Block>>
  view: View
  turn: number
  losses: number
  intro: boolean
  level: number
}

export interface Bus {
  id: number
  x: number
  y: number
  dir: 'up' | 'right' | 'down' | 'left'
  color: number
  capacity: number
  pair: number | null
  gate: number | null
  key: number | null
  light: boolean | null
}

export interface ParkedBus {
  id: number
  slot: number
  color: number
  capacity: number
  filled: number
}

export interface View {
  width: number
  height: number
  slots: number
  buses: Bus[]
  parked: ParkedBus[]
  queue: (number | null)[]
  phase: boolean
  outcome: 'playing' | 'won' | 'lost'
}

export type Block =
  | { type: 'busy' | 'gate' | 'key' | 'light'; id: number }
  | { type: 'slots'; needed: number }
  | { type: 'crossing' | 'missing' | 'finished' }

export type MoveEvent =
  | { type: 'exit'; id: number; slot: number }
  | { type: 'unlock'; id: number }
  | { type: 'reveal'; color: number }
  | { type: 'board'; id: number; slot: number; color: number }
  | { type: 'depart'; id: number; slot: number }
  | { type: 'phase'; phase: boolean }

export type Move = { block: Block } | { events: MoveEvent[] }

export type PuzzleRequest =
  | { kind: 'new'; seed: number; tier: number; tutorial: boolean; recent: number[]; simple?: boolean }
  | { kind: 'hint'; position: string }

export type PuzzleReply = { id: number } & ({ result: string } | { error: string })
