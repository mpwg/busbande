// SPDX-License-Identifier: AGPL-3.0-or-later

let context: AudioContext | undefined
export function unlock() {
  try {
    context ??= new AudioContext()
    if (context.state === 'suspended') context.resume().catch(() => {})
  } catch {
    /* The same events always have visual feedback. */
  }
}

const tunes = {
  board: [660],
  leave: [440, 660],
  blocked: [220, 165],
  won: [523, 659, 784, 1047],
  lost: [392, 330, 262],
  tip: [784, 988],
  go: [392, 494],
}
export type Sound = keyof typeof tunes

export function ring(name: Sound, volume: number) {
  if (!volume || !context || context.state !== 'running') return
  const audio = context
  const length = name === 'board' ? 0.075 : 0.14
  tunes[name].forEach((frequency, i) => {
    const t = audio.currentTime + i * length * 0.7
    const osc = audio.createOscillator(),
      gain = audio.createGain()
    osc.type = 'sine'
    osc.frequency.value = frequency
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime((0.075 * volume) / 100, t + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length)
    osc.connect(gain).connect(audio.destination)
    osc.start(t)
    osc.stop(t + length + 0.01)
  })
}
