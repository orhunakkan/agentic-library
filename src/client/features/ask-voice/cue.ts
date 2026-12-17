export const CUE_MS = 120
/** The longest the microphone waits for the tone, which a context the browser keeps asleep never ends. */
export const CUE_LIMIT_MS = 300

const PITCH_HZ = 660
const VOLUME = 0.12
const FADE_S = 0.02

/** The soft tone that says the microphone is about to open, for someone who isn't looking at the screen. */
export interface Cue {
  /** Settles when the tone has been played, so the microphone that opens then doesn't hear it. */
  play: () => Promise<void>
  close: () => void
}

/** Makes the tone. Call it inside a press, as a browser may keep a context made outside one silent. */
export function createCue(Context: typeof AudioContext | undefined = globalThis.AudioContext): Cue {
  let context: AudioContext | null = null
  try {
    context = Context ? new Context() : null
  } catch {}

  const play = () =>
    new Promise<void>((resolve) => {
      if (!context) return resolve()
      const limit = setTimeout(resolve, CUE_LIMIT_MS)
      const done = () => {
        clearTimeout(limit)
        resolve()
      }
      try {
        if (context.state === 'suspended') void context.resume().catch(() => {})
        const from = context.currentTime
        const until = from + CUE_MS / 1000
        const tone = context.createOscillator()
        const volume = context.createGain()
        tone.frequency.value = PITCH_HZ
        volume.gain.setValueAtTime(0, from)
        volume.gain.linearRampToValueAtTime(VOLUME, from + FADE_S)
        volume.gain.setValueAtTime(VOLUME, until - FADE_S)
        volume.gain.linearRampToValueAtTime(0, until)
        tone.connect(volume)
        volume.connect(context.destination)
        tone.onended = done
        tone.start(from)
        tone.stop(until)
      } catch {
        done()
      }
    })

  return {
    play,
    close: () => {
      void context?.close().catch(() => {})
      context = null
    },
  }
}
