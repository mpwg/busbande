// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PuzzleProfile, PuzzleReply, PuzzleRequest } from './game-types.js'

// The solver is CPU-bound. Give hints their own interruptible worker, and
// retire outdated generation work when learning updates the next profile.
let serial = 0
function request(params: PuzzleRequest, budget: number) {
  const thread = new Worker(new URL('./tasks.js', import.meta.url), { type: 'module' })
  const id = ++serial
  let cancel!: () => void
  const result = new Promise<string | null>((resolve, reject) => {
    const timeout = setTimeout(() => finish(null, 'Solver timed out'), budget)
    function finish(value: string | null, error?: string) {
      clearTimeout(timeout)
      thread.terminate()
      if (error) reject(Error(error))
      else resolve(value)
    }
    cancel = () => finish(null)
    thread.onmessage = ({ data }: MessageEvent<PuzzleReply>) => {
      if (data.id !== id) return
      if ('result' in data) finish(data.result)
      else finish(null, data.error)
    }
    thread.onerror = () => finish(null, 'Failed to load puzzle worker')
    thread.postMessage({ ...params, id } satisfies PuzzleRequest & { id: number })
  })
  return { result, cancel }
}

export class Puzzles {
  pending?: ReturnType<typeof request> & { key: string }
  solver: ReturnType<typeof request> | null = null

  prepare({ number, tier, tutorial, recent, rules }: PuzzleProfile) {
    const key = JSON.stringify([number, tier, tutorial, recent, rules])
    if (this.pending?.key === key) return this.pending
    this.pending?.cancel()
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]
    const job = { kind: 'new', seed, tier, tutorial, recent } satisfies PuzzleRequest
    const pending = { ...request(job, 4000), key }
    this.pending = pending
    pending.result = pending.result.catch(() => {
      if (this.pending !== pending) return null
      const easy = request({ ...job, simple: true }, 6000)
      pending.cancel = easy.cancel
      return easy.result.catch(() => null)
    })
    return pending
  }

  async next(snapshot: PuzzleProfile) {
    const task = this.prepare(snapshot)
    const puzzle = await task.result
    if (this.pending !== task) return null
    this.pending = undefined
    return puzzle
  }

  async hint(position: string) {
    if (this.pending) {
      this.pending.cancel()
      this.pending = undefined
    }
    this.solver?.cancel()
    const solver = request({ kind: 'hint', position }, 5000)
    this.solver = solver
    const result = await solver.result.catch(() => 'unknown')
    if (solver !== this.solver) return null
    this.solver = null
    return result
  }

  stopHint() {
    this.solver?.cancel()
    this.solver = null
  }
}
