import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { useAsk } from '~/client/features/ask/use-ask'
import type { RecognitionLike, ResultListLike } from '~/client/features/ask-voice/recognition'
import { type AskVoiceOptions, useAskVoice } from '~/client/features/ask-voice/use-ask-voice'
import { ELEVENLABS_SEEN_KEY, ONLINE_KEY, SPEAK_KEY } from '~/client/features/ask-voice/voice-prefs'
import type { NowPlaying } from '~/client/features/player/now-playing'
import type { Aside } from '~/client/features/read-aloud/aside'
import { mountHook } from '../../../../support/client/mount'

type AskState = ReturnType<typeof useAsk>

/**
 * The hook speaks through the player's read-aloud aside, which needs the whole player; here the player is a stand-in
 * that hands over an aside whose calls the tests read.
 */
const player = vi.hoisted(() => ({
  readAloud: { supported: true, aside: null as Aside | null },
  now: { source: null } as NowPlaying,
}))
vi.mock('~/client/features/player/PlayerProvider', () => ({ usePlayer: () => player }))

/** The player's state with an audiobook in it, playing or paused: the hook reads only whether it plays. */
const audiobook = (playing: boolean) => ({ source: 'audiobook', playing }) as NowPlaying

function fakeAside(): Aside {
  return {
    voiceFor: vi.fn(async () => ({ voice: null, skippedCloud: false })),
    hush: vi.fn(() => () => false),
    say: vi.fn(),
    append: vi.fn(),
    stop: vi.fn(),
    interrupt: vi.fn(),
    active: vi.fn(() => false),
  }
}

/**
 * Headless Chromium has a speech recognition constructor but no microphone or speech service behind it, so each test
 * puts a stand-in in its place. It says on-device recognition is available, and keeps every recognition it makes so
 * the test can speak into it.
 */
function stubRecognition() {
  const made: FakeRecognition[] = []
  class FakeRecognition implements RecognitionLike {
    lang = ''
    interimResults = false
    continuous = false
    maxAlternatives = 1
    processLocally?: boolean
    onstart: RecognitionLike['onstart'] = null
    onresult: RecognitionLike['onresult'] = null
    onerror: RecognitionLike['onerror'] = null
    onend: RecognitionLike['onend'] = null
    start = vi.fn()
    stop = vi.fn(() => this.onend?.())
    abort = vi.fn()
    static available = async () => 'available' as const
    constructor() {
      made.push(this)
    }
  }
  vi.stubGlobal('SpeechRecognition', FakeRecognition)
  return made
}

/** What a recognition hands over once it has heard `transcript` in full. */
const heard = (transcript: string): { results: ResultListLike } => ({
  results: { length: 1, 0: { isFinal: true, length: 1, 0: { transcript } } },
})

function askState(patch: Partial<AskState> = {}): AskState {
  return {
    thread: { v: 1, wholeBook: false, turns: [] },
    pending: null,
    failure: null,
    ask: vi.fn(),
    stop: vi.fn(),
    retry: vi.fn(),
    clear: vi.fn(),
    setWholeBook: vi.fn(),
    setTutor: vi.fn(),
    pick: vi.fn(),
    quizMarks: { markingOf: () => null, check: vi.fn(), dontKnow: vi.fn(), retry: vi.fn(), markAs: vi.fn() },
    busy: false,
    setup: null,
    refreshSetup: vi.fn(),
    keptIn: 'browser',
    threadId: null,
    lent: false,
    startNew: vi.fn(),
    openThread: vi.fn(),
    removeThread: vi.fn(),
    listThreads: vi.fn(),
    setKeep: vi.fn(),
    savedResults: 0,
    active: true,
    ...patch,
  }
}

function options(patch: Partial<AskVoiceOptions> = {}): AskVoiceOptions {
  return { ask: askState(), lang: 'fr', privateBook: false, active: true, send: vi.fn(), ...patch }
}

/** Presses Escape on the page, and says whether something took it. */
function pressEscape(): boolean {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  document.body.dispatchEvent(event)
  return event.defaultPrevented
}

describe('useAskVoice', () => {
  beforeEach(() => {
    player.readAloud = { supported: true, aside: fakeAside() }
    player.now = { source: null }
    for (const key of [ONLINE_KEY, SPEAK_KEY, ELEVENLABS_SEEN_KEY]) localStorage.removeItem(key)
  })

  it("starts idle, and says what the browser supports and the book's language", async () => {
    stubRecognition()
    const hook = mountHook(useAskVoice, options())
    expect(hook.current.turn.phase).toBe('idle')
    expect(hook.current.language).toBe('French')
    expect(hook.current.canListen).toBe(true)
    await expect.poll(() => hook.current.supported).toBe(true)
    expect(hook.current.vendor).toBe('Google')
  })

  it('says listening is not supported, and does nothing on a press, where the browser has no recognition', async () => {
    vi.stubGlobal('SpeechRecognition', undefined)
    vi.stubGlobal('webkitSpeechRecognition', undefined)
    const hook = mountHook(useAskVoice, options())
    await expect.poll(() => hook.current.vendor).toBe('Google')
    expect(hook.current.supported).toBe(false)
    hook.current.press()
    expect(hook.current.turn.phase).toBe('idle')
    expect(player.readAloud.aside?.hush).not.toHaveBeenCalled()
  })

  it("listens in the book's language on a press, and sends what it heard", async () => {
    const made = stubRecognition()
    const send = vi.fn()
    const hook = mountHook(useAskVoice, options({ send }))
    hook.current.press()
    await expect.poll(() => hook.current.turn.phase).toBe('listening')
    const recognition = made[0]
    expect(recognition?.lang).toBe('fr')
    expect(recognition?.processLocally).toBe(true)
    expect(recognition?.start).toHaveBeenCalledOnce()
    recognition?.onresult?.(heard('what is this'))
    await expect.poll(() => hook.current.turn.heard).toBe('what is this')
    recognition?.onend?.()
    await expect.poll(() => hook.current.turn.phase).toBe('sending')
    expect(send).toHaveBeenCalledExactlyOnceWith('what is this', false)
  })

  it('sends with the send it was given last', async () => {
    const made = stubRecognition()
    const first = vi.fn()
    const latest = vi.fn()
    const hook = mountHook(useAskVoice, options({ send: first }))
    hook.current.press()
    await expect.poll(() => hook.current.turn.phase).toBe('listening')
    hook.rerender(options({ send: latest }))
    made[0]?.onresult?.(heard('who wrote it'))
    made[0]?.onend?.()
    await expect.poll(() => hook.current.turn.phase).toBe('sending')
    expect(first).not.toHaveBeenCalled()
    expect(latest).toHaveBeenCalledExactlyOnceWith('who wrote it', false)
  })

  it('fails the spoken question at once when an answer is still coming', async () => {
    const made = stubRecognition()
    const send = vi.fn()
    const hook = mountHook(useAskVoice, options({ send, ask: askState({ busy: true }) }))
    hook.current.press()
    await expect.poll(() => hook.current.turn.phase).toBe('listening')
    made[0]?.onresult?.(heard('and then'))
    made[0]?.onend?.()
    await expect.poll(() => hook.current.turn.phase).toBe('idle')
    expect(send).not.toHaveBeenCalled()
  })

  it('goes back to idle when the answer it sent for fails', async () => {
    const made = stubRecognition()
    const ask = askState()
    const hook = mountHook(useAskVoice, options({ ask }))
    hook.current.press()
    await expect.poll(() => hook.current.turn.phase).toBe('listening')
    made[0]?.onresult?.(heard('what next'))
    made[0]?.onend?.()
    await expect.poll(() => hook.current.turn.phase).toBe('sending')
    const failure = {
      problem: 'failed' as const,
      question: 'what next',
      quote: null,
      highlights: false,
      action: null,
      prompt: null,
    }
    hook.rerender(options({ ask: { ...ask, failure } }))
    await expect.poll(() => hook.current.turn.phase).toBe('idle')
  })

  it('stops listening on Escape, and leaves Escape alone when it is not listening', async () => {
    const made = stubRecognition()
    const hook = mountHook(useAskVoice, options())
    expect(pressEscape()).toBe(false)
    hook.current.press()
    await expect.poll(() => hook.current.turn.phase).toBe('listening')
    expect(pressEscape()).toBe(true)
    await expect.poll(() => hook.current.turn.phase).toBe('idle')
    expect(made[0]?.abort).toHaveBeenCalledOnce()
    expect(pressEscape()).toBe(false)
  })

  it('stops listening when the Ask panel is no longer active', async () => {
    const made = stubRecognition()
    const hook = mountHook(useAskVoice, options())
    hook.current.press()
    await expect.poll(() => hook.current.turn.phase).toBe('listening')
    hook.rerender(options({ active: false }))
    await expect.poll(() => hook.current.turn.phase).toBe('idle')
    expect(made[0]?.abort).toHaveBeenCalledOnce()
  })

  it("starts over for a new book, in that book's language", async () => {
    const made = stubRecognition()
    const hook = mountHook(useAskVoice, options())
    hook.current.press()
    await expect.poll(() => hook.current.turn.phase).toBe('listening')
    await expect.poll(() => hook.current.mode).toBe('local')
    hook.rerender(options({ lang: 'de' }))
    await expect.poll(() => hook.current.turn.phase).toBe('idle')
    expect(made[0]?.abort).toHaveBeenCalledOnce()
    expect(hook.current.mode).toBe(null)
    expect(hook.current.language).toBe('German')
    hook.current.press()
    await expect.poll(() => made[1]?.lang).toBe('de')
  })

  it('stops listening, and stops taking Escape, when it unmounts', async () => {
    const made = stubRecognition()
    const hook = mountHook(useAskVoice, options())
    hook.current.press()
    await expect.poll(() => hook.current.turn.phase).toBe('listening')
    hook.unmount()
    expect(made[0]?.abort).toHaveBeenCalledOnce()
    expect(pressEscape()).toBe(false)
  })

  describe('in a conversation', () => {
    /**
     * CI's Chromium has no microphone, so the real one fails there with `audio-capture` and ends each conversation before
     * it listens. Each test gets a stand-in that opens, unless it stubs its own.
     */
    beforeEach(() => {
      const track = { readyState: 'live', stop: () => {} }
      vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockResolvedValue({
        getAudioTracks: () => [track],
      } as unknown as MediaStream)
    })

    const turn = (hook: ReturnType<typeof mountHook<AskVoiceOptions, ReturnType<typeof useAskVoice>>>) =>
      hook.current.turn
    /** Mounts the hook and starts a conversation, up to the microphone opening. */
    const talking = async (patch: Partial<AskVoiceOptions> = {}) => {
      const made = stubRecognition()
      const hook = mountHook(useAskVoice, options(patch))
      hook.current.converse()
      await expect.poll(() => made.length).toBe(1)
      expect(turn(hook)).toMatchObject({ phase: 'listening', talking: true })
      return { made, hook }
    }

    afterEach(() => vi.restoreAllMocks())

    it('can start where the browser both recognises and speaks', async () => {
      stubRecognition()
      const hook = mountHook(useAskVoice, options())
      await expect.poll(() => hook.current.canConverse).toBe(true)
      player.readAloud = { ...player.readAloud, supported: false }
      hook.rerender(options())
      expect(hook.current.canConverse).toBe(false)
    })

    it('says that its question is part of a conversation', async () => {
      const send = vi.fn()
      const { made } = await talking({ send })
      made[0]?.onresult?.(heard('who is he'))
      made[0]?.onend?.()
      expect(send).toHaveBeenCalledExactlyOnceWith('who is he', true)
    })

    it('ends on Escape wherever it is, not only while it listens', async () => {
      const { made, hook } = await talking()
      made[0]?.onresult?.(heard('who is he'))
      made[0]?.onend?.()
      await expect.poll(() => turn(hook).phase).toBe('sending')
      expect(pressEscape()).toBe(true)
      await expect.poll(() => turn(hook)).toMatchObject({ phase: 'idle', talking: false })
      expect(hook.current.ended).toBe('ended')
      expect(pressEscape()).toBe(false)
    })

    it('leaves Escape to a menu or dialog open over the panel', async () => {
      const { hook } = await talking()
      const menu = document.createElement('div')
      menu.setAttribute('role', 'dialog')
      const item = document.createElement('button')
      menu.append(item)
      document.body.append(menu)
      item.focus()
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      item.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(turn(hook).talking).toBe(true)
      menu.remove()
    })

    it('ends on Escape in a dialog that holds the conversation, such as the player’s Ask sheet', async () => {
      const { hook } = await talking()
      const sheet = document.createElement('div')
      sheet.setAttribute('role', 'dialog')
      sheet.innerHTML = '<div data-testid="ask-conversation-bar"><button>End conversation</button></div>'
      document.body.append(sheet)
      const button = sheet.querySelector('button') as HTMLButtonElement
      button.focus()
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      button.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      await expect.poll(() => turn(hook).talking).toBe(false)
      sheet.remove()
    })

    it('closes the microphone and ends when the page is hidden', async () => {
      const { made, hook } = await talking()
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
      await expect.poll(() => turn(hook).talking).toBe(false)
      expect(made[0]?.abort).toHaveBeenCalledOnce()
    })

    it('goes on when the page is shown', async () => {
      const { hook } = await talking()
      document.dispatchEvent(new Event('visibilitychange'))
      expect(turn(hook).talking).toBe(true)
    })

    it('closes the microphone and ends when the book starts to play, not when its own press pauses it', async () => {
      player.now = audiobook(true)
      const { made, hook } = await talking()
      player.now = audiobook(false)
      hook.rerender(options())
      expect(turn(hook).talking).toBe(true)
      player.now = audiobook(true)
      hook.rerender(options())
      await expect.poll(() => turn(hook).talking).toBe(false)
      expect(made[0]?.abort).toHaveBeenCalledOnce()
    })

    it('holds a whole conversation: asks, hears the reader over its answer, asks again, and ends on Escape', async () => {
      const made = stubRecognition()
      const track = { readyState: 'live', stop: vi.fn() }
      const getUserMedia = vi
        .spyOn(navigator.mediaDevices, 'getUserMedia')
        .mockResolvedValue({ getAudioTracks: () => [track] } as unknown as MediaStream)
      const send = vi.fn()
      const carryOn = vi.fn(() => true)
      const aside = player.readAloud.aside as Aside
      vi.mocked(aside.hush).mockReturnValue(carryOn)
      const hook = mountHook(useAskVoice, options({ send }))
      hook.current.converse()
      await expect.poll(() => made.length).toBe(1)
      expect(getUserMedia).toHaveBeenCalledOnce()
      expect(made[0]?.start).toHaveBeenCalledWith(track)
      made[0]?.onresult?.(heard('who is Darcy'))
      made[0]?.onend?.()
      expect(send).toHaveBeenLastCalledWith('who is Darcy', true)

      const pending = { question: 'who is Darcy', quote: null, action: null, citations: [] }
      const stop = vi.fn()
      hook.rerender(
        options({ send, ask: askState({ busy: true, stop, pending: { ...pending, text: 'He is proud. He' } }) }),
      )
      await expect.poll(() => turn(hook).phase).toBe('speaking')
      const said = vi.mocked(aside.say).mock.calls[0]
      expect(said?.[0]).toEqual(['He is proud.'])
      said?.[2].onSay?.('He is proud.')
      await expect.poll(() => made.length).toBe(2)
      expect(made[1]?.continuous).toBe(true)
      expect(hook.current.micOpen).toBe(true)
      made[1]?.onresult?.(heard('he is proud why is he'))
      await expect.poll(() => turn(hook)).toMatchObject({ phase: 'listening', heard: 'why is he' })
      expect(stop).toHaveBeenCalledOnce()
      expect(aside.stop).toHaveBeenCalled()
      /** The answer stops at once, while the reader goes on talking. */
      hook.rerender(options({ send, ask: askState({ stop }) }))
      made[1]?.onresult?.(heard('he is proud why is he so proud'))
      made[1]?.onend?.()
      expect(send).toHaveBeenLastCalledWith('why is he so proud', true)
      expect(made).toHaveLength(2)

      expect(pressEscape()).toBe(true)
      await expect.poll(() => hook.current.ended).toBe('carried-on')
      expect(carryOn).toHaveBeenCalledOnce()
      expect(track.stop).toHaveBeenCalledOnce()
      expect(hook.current.micOpen).toBe(false)
    })

    it('ends when the panel closes, and when the player takes the conversation over', async () => {
      const closed = await talking()
      closed.hook.rerender(options({ active: false }))
      await expect.poll(() => turn(closed.hook).talking).toBe(false)
      const lent = await talking()
      lent.hook.rerender(options({ ask: askState({ lent: true }) }))
      await expect.poll(() => turn(lent.hook).talking).toBe(false)
      expect(lent.made[0]?.abort).toHaveBeenCalledOnce()
    })
  })
})
