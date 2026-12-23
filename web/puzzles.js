// SPDX-License-Identifier: AGPL-3.0-or-later

// The solver is CPU-bound. Give hints their own interruptible worker, and
// retire outdated generation work when learning updates the next profile.
let serial = 0
function request(params, budget) {
  const thread = new Worker(new URL('./tasks.js', import.meta.url), { type: 'module' })
  const id = ++serial
  let cancel
  const result = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(null, 'Zeitlimit'), budget)
    function finish(value, error) {
      clearTimeout(timeout)
      thread.terminate()
      if (error) reject(Error(error))
      else resolve(value)
    }
    cancel = () => finish(null)
    thread.onmessage = ({ data }) => {
      if (data.id === id) finish(data.result, data.error)
    }
    thread.onerror = () => finish(null, 'Rätselmodul nicht geladen')
    thread.postMessage({ ...params, id })
  })
  return { result, cancel }
}

export class Puzzles {
  pending
  solver

  prepare({ number, tier, tutorial, recent, rules }) {
    const key = JSON.stringify([number, tier, tutorial, recent, rules])
    if (this.pending?.key === key) return
    this.pending?.cancel()
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]
    const job = { kind: 'new', seed, tier, tutorial, recent, rules }
    const pending = request(job, 4000)
    this.pending = pending
    pending.key = key
    pending.result = pending.result.catch(() => {
      if (this.pending !== pending) return null
      const easy = request({ ...job, simple: true }, 6000)
      pending.cancel = easy.cancel
      return easy.result.catch(() => null)
    })
  }

  async next(snapshot) {
    this.prepare(snapshot)
    const task = this.pending
    const puzzle = await task.result
    if (this.pending !== task) return null
    this.pending = null
    return puzzle
  }

  async hint(position) {
    if (this.pending) {
      this.pending.cancel()
      this.pending = null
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
