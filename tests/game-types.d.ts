// SPDX-License-Identifier: AGPL-3.0-or-later

import type { MoveEvent, Snapshot, View } from '../web/game-types.js'

// The tests inspect Rust's saved state as well as the public browser snapshot.
export interface State extends Omit<View, 'outcome' | 'queue'> {
  queue: number[]
  hidden: number[]
}

export interface Candidate {
  state: State
  fingerprint: number
  fallback: boolean
}

export interface GameSave {
  format: number
  wins: number
  skill: { tier: number }
  settings: Snapshot['settings']
  recent: number[]
  round: {
    puzzle: Candidate
    state: State
    intro: boolean
    losses: number
    moves: number[]
  }
}

export interface NativeTrace {
  seed: number | null
  tier: number
  start: State
  steps: { id: number; events: MoveEvent[]; state: State; view: View }[]
}
