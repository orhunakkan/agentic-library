import { describe, expect, it } from 'vitest'
import {
  ELEVENLABS_SEEN_KEY,
  elevenLabsNoteSeen,
  INTERRUPT_KEY,
  interruptByTalking,
  markElevenLabsNoteSeen,
  ONLINE_KEY,
  onlineAgreed,
  SPEAK_KEY,
  setInterruptByTalking,
  setOnlineAgreed,
  setSpeakAnswers,
  speakAnswers,
} from '~/client/features/ask-voice/voice-prefs'
import { memoryStorage } from '../../../../fixtures/cache-storage'

const broken = memoryStorage({}, { blocked: true })

describe('voice prefs', () => {
  it('remembers online consent as "yes", and forgets it when withdrawn', () => {
    const storage = memoryStorage()
    expect(onlineAgreed(storage)).toBe(false)
    setOnlineAgreed(storage, true)
    expect(storage.getItem(ONLINE_KEY)).toBe('yes')
    expect(onlineAgreed(storage)).toBe(true)
    setOnlineAgreed(storage, false)
    expect(storage.getItem(ONLINE_KEY)).toBeNull()
    expect(onlineAgreed(storage)).toBe(false)
  })

  it('reads answers aloud unless turned off', () => {
    const storage = memoryStorage()
    expect(speakAnswers(storage)).toBe(true)
    setSpeakAnswers(storage, false)
    expect(storage.getItem(SPEAK_KEY)).toBe('off')
    expect(speakAnswers(storage)).toBe(false)
    setSpeakAnswers(storage, true)
    expect(storage.getItem(SPEAK_KEY)).toBe('on')
    expect(speakAnswers(storage)).toBe(true)
  })

  it('interrupts by talking unless turned off', () => {
    const storage = memoryStorage()
    expect(INTERRUPT_KEY).toBe('ask-voice-interrupt')
    expect(interruptByTalking(storage)).toBe(true)
    setInterruptByTalking(storage, false)
    expect(storage.getItem(INTERRUPT_KEY)).toBe('off')
    expect(interruptByTalking(storage)).toBe(false)
    setInterruptByTalking(storage, true)
    expect(interruptByTalking(storage)).toBe(true)
  })

  it('shows the ElevenLabs note once', () => {
    const storage = memoryStorage()
    expect(elevenLabsNoteSeen(storage)).toBe(false)
    markElevenLabsNoteSeen(storage)
    expect(storage.getItem(ELEVENLABS_SEEN_KEY)).toBe('yes')
    expect(elevenLabsNoteSeen(storage)).toBe(true)
  })

  it('a missing or broken store means no memory, never an error', () => {
    for (const storage of [null, broken]) {
      expect(onlineAgreed(storage)).toBe(false)
      expect(speakAnswers(storage)).toBe(true)
      expect(interruptByTalking(storage)).toBe(true)
      expect(elevenLabsNoteSeen(storage)).toBe(false)
      expect(() => {
        setOnlineAgreed(storage, true)
        setOnlineAgreed(storage, false)
        setSpeakAnswers(storage, false)
        setInterruptByTalking(storage, false)
        markElevenLabsNoteSeen(storage)
      }).not.toThrow()
    }
  })
})
