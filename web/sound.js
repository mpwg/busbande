// SPDX-License-Identifier: AGPL-3.0-or-later

let context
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
export function ring(name) {
  if (!context || context.state !== 'running') return
  const length = name === 'board' ? 0.075 : 0.14
  tunes[name].forEach((frequency, i) => {
    const t = context.currentTime + i * length * 0.7
    const osc = context.createOscillator(),
      gain = context.createGain()
    osc.type = 'sine'
    osc.frequency.value = frequency
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(0.075, t + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length)
    osc.connect(gain).connect(context.destination)
    osc.start(t)
    osc.stop(t + length + 0.01)
  })
}
