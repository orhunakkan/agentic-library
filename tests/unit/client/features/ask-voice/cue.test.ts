import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CUE_LIMIT_MS, CUE_MS, createCue } from '~/client/features/ask-voice/cue'

/** A Web Audio context that keeps the tones started on it, so a test can end them. */
function fakeContext({ state = 'running', broken = false, refuses = false } = {}) {
  const tones: { start: number; stop: number; onended: (() => void) | null }[] = []
  const contexts: { state: string; resume: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }[] = []
  class FakeContext {
    state = state
    currentTime = 2
    destination = {}
    resume = vi.fn(() => (refuses ? Promise.reject(new Error('not allowed')) : Promise.resolve()))
    close = vi.fn(() => (refuses ? Promise.reject(new Error('closed')) : Promise.resolve()))
    constructor() {
      contexts.push(this)
    }
    createGain() {
      const gain = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }
      return { gain, connect: vi.fn() }
    }
    createOscillator() {
      if (broken) throw new Error('InvalidStateError')
      const tone = { start: 0, stop: 0, onended: null as (() => void) | null }
      tones.push(tone)
      return {
        type: 'sine',
        frequency: { value: 0 },
        connect: vi.fn(() => ({ connect: vi.fn() })),
        start: (at: number) => {
          tone.start = at
        },
        stop: (at: number) => {
          tone.stop = at
        },
        set onended(listener: () => void) {
          tone.onended = listener
        },
      }
    }
  }
  return { ctor: FakeContext as unknown as typeof AudioContext, tones, contexts }
}

/** Whether `promise` has settled by now. */
async function settled(promise: Promise<void>) {
  let done = false
  void promise.then(() => (done = true))
  await Promise.resolve()
  await Promise.resolve()
  return done
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('createCue', () => {
  it('plays a tone of 120 ms, and is done when it ends', async () => {
    const { ctor, tones } = fakeContext()
    const played = createCue(ctor).play()
    expect(CUE_MS).toBe(120)
    expect((tones[0]?.stop ?? 0) - (tones[0]?.start ?? 0)).toBeCloseTo(0.12)
    expect(await settled(played)).toBe(false)
    tones[0]?.onended?.()
    expect(await settled(played)).toBe(true)
  })

  it('waits 300 ms at most for a tone that never ends', async () => {
    const played = createCue(fakeContext().ctor).play()
    vi.advanceTimersByTime(CUE_LIMIT_MS - 1)
    expect(await settled(played)).toBe(false)
    vi.advanceTimersByTime(1)
    expect(await settled(played)).toBe(true)
    expect(CUE_LIMIT_MS).toBe(300)
  })

  it('plays each tone on the one context, woken when the browser put it to sleep, and closes it', async () => {
    const { ctor, tones, contexts } = fakeContext({ state: 'suspended' })
    const cue = createCue(ctor)
    expect(contexts).toHaveLength(1)
    void cue.play()
    void cue.play()
    expect(contexts).toHaveLength(1)
    expect(contexts[0]?.resume).toHaveBeenCalled()
    expect(tones).toHaveLength(2)
    cue.close()
    expect(contexts[0]?.close).toHaveBeenCalledOnce()
    expect(await settled(cue.play())).toBe(true)
    expect(tones).toHaveLength(2)
  })

  it('goes on when the browser won’t wake the context or close it', async () => {
    const { ctor, tones } = fakeContext({ state: 'suspended', refuses: true })
    const cue = createCue(ctor)
    const played = cue.play()
    tones[0]?.onended?.()
    expect(await settled(played)).toBe(true)
    cue.close()
    await Promise.resolve()
  })

  it('is done at once without Web Audio, or when it can’t play', async () => {
    expect(await settled(createCue(undefined).play())).toBe(true)
    createCue(undefined).close()
    expect(await settled(createCue(fakeContext({ broken: true }).ctor).play())).toBe(true)
    const refusing = class {
      constructor() {
        throw new Error('too many contexts')
      }
    } as unknown as typeof AudioContext
    expect(await settled(createCue(refusing).play())).toBe(true)
  })
})
