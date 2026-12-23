// SPDX-License-Identifier: AGPL-3.0-or-later

import init, { generate, advice } from './worker.js'
import type { PuzzleReply, PuzzleRequest } from './game-types.js'

const scope = self as DedicatedWorkerGlobalScope
const ready = init()
scope.onmessage = async ({ data: job }: MessageEvent<PuzzleRequest & { id: number }>) => {
  try {
    await ready
    const result =
      job.kind === 'hint'
        ? advice(job.position)
        : generate(job.seed, job.tier, job.tutorial, JSON.stringify(job.recent), job.simple ?? false)
    scope.postMessage({ id: job.id, result } satisfies PuzzleReply)
  } catch (error) {
    scope.postMessage({
      id: job.id,
      error: error instanceof Error ? error.message : String(error),
    } satisfies PuzzleReply)
  }
}
