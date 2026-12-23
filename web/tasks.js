// SPDX-License-Identifier: AGPL-3.0-or-later

import init, { generate, advice } from './worker.js'

const ready = init()
self.onmessage = async ({ data: job }) => {
  try {
    await ready
    const result =
      job.kind === 'hint'
        ? advice(job.position)
        : generate(job.seed, job.tier, job.tutorial, JSON.stringify(job.recent), job.simple)
    self.postMessage({ id: job.id, result })
  } catch (error) {
    self.postMessage({ id: job.id, error: error.message })
  }
}
