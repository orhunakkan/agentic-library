import { describe, expect, it, vi } from 'vitest'
import { citationMarker as cite } from '~/client/features/ask/answer-format'
import type { OpenedMicrophone } from '~/client/features/ask-voice/microphone'
import {
  CONVERSATION_SILENCE_MS,
  type ListenHandlers,
  type Mode,
  type Recognition,
} from '~/client/features/ask-voice/recognition'
import { ELEVENLABS_SEEN_KEY, INTERRUPT_KEY, ONLINE_KEY, SPEAK_KEY } from '~/client/features/ask-voice/voice-prefs'
import { createVoiceSession, type VoiceState } from '~/client/features/ask-voice/voice-session'
import { MAX_QUESTIONS } from '~/client/features/ask-voice/voice-turn'
import type { Aside, AsideHandlers } from '~/client/features/read-aloud/aside'
import { memoryStorage } from '../../../../fixtures/cache-storage'

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}

function fakeRecognition(options: { mode?: Mode; online?: boolean; install?: Promise<boolean> } = {}) {
  const listens: {
    lang: string
    local: boolean
    giveUpAfterMs: number | undefined
    track: MediaStreamTrack | undefined
    standby: boolean
    handlers: ListenHandlers
    stop: ReturnType<typeof vi.fn>
    abort: ReturnType<typeof vi.fn>
    take: ReturnType<typeof vi.fn>
  }[] = []
  const recognition: Recognition = {
    mode: vi.fn(async () => options.mode ?? 'local'),
    online: vi.fn(async () => options.online ?? true),
    install: vi.fn(() => options.install ?? Promise.resolve(true)),
    listen: (lang, { local, giveUpAfterMs, track, standby, ...handlers }) => {
      const entry = {
        lang,
        local,
        giveUpAfterMs,
        track,
        standby: standby === true,
        handlers,
        stop: vi.fn(),
        abort: vi.fn(),
        take: vi.fn(),
      }
      listens.push(entry)
      return { stop: entry.stop, abort: entry.abort, take: entry.take }
    },
  }
  return { recognition, listens, last: () => listens.at(-1) }
}

function fakeAside(options: { skippedCloud?: boolean } = {}) {
  const said: string[][] = []
  let handlers: AsideHandlers | null = null
  const book = { playing: false }
  const aside: Aside = {
    voiceFor: vi.fn(async () => ({ voice: null, skippedCloud: options.skippedCloud ?? false })),
    hush: vi.fn(() => {
      const wasPlaying = book.playing
      book.playing = false
      return () => {
        book.playing = wasPlaying
        return wasPlaying
      }
    }),
    say: vi.fn((utterances, _book, h) => {
      said.push([...utterances])
      handlers = h
    }),
    append: vi.fn((utterances) => said.at(-1)?.push(...utterances)),
    stop: vi.fn(),
    interrupt: vi.fn(),
    active: () => handlers !== null,
  }
  return {
    aside,
    said,
    /** The book behind the aside, which a hush pauses and its answer plays on. */
    book,
    idle: () => handlers?.onIdle(),
    failed: () => handlers?.onFailed(),
    interrupted: () => handlers?.onInterrupted(),
    /** Starts saying a sentence, as the voice does. */
    saying: (text: string) => handlers?.onSay?.(text),
  }
}

/** A microphone track, live until stopped. */
function fakeTrack() {
  const track = {
    readyState: 'live' as MediaStreamTrackState,
    stop: vi.fn(() => {
      track.readyState = 'ended'
    }),
  }
  return track
}

/** The microphone, opened as `answer` says: a new live track by default. */
function fakeMicrophone(answer?: () => Promise<OpenedMicrophone>) {
  const tracks: ReturnType<typeof fakeTrack>[] = []
  const open = vi.fn(
    answer ??
      (async () => {
        const track = fakeTrack()
        tracks.push(track)
        return { track: track as unknown as MediaStreamTrack }
      }),
  )
  return { open, tracks }
}

/** The tone, which each play waits on when `held`, until `finish`. */
function fakeCue(held: boolean) {
  const tones: (() => void)[] = []
  const cue = {
    play: vi.fn(() => (held ? new Promise<void>((resolve) => tones.push(resolve)) : Promise.resolve())),
    close: vi.fn(),
  }
  return { make: vi.fn(() => cue), cue, finish: () => tones.shift()?.() }
}

function setup(
  options: Parameters<typeof fakeRecognition>[0] & {
    skippedCloud?: boolean
    none?: boolean
    holdTone?: boolean
    microphone?: () => Promise<OpenedMicrophone>
  } = {},
) {
  const recognizer = fakeRecognition(options)
  const speech = fakeAside(options)
  const storage = memoryStorage()
  const send = vi.fn()
  const stopAnswer = vi.fn()
  const tone = fakeCue(options.holdTone ?? false)
  const microphone = fakeMicrophone(options.microphone)
  const sleep = vi.fn()
  const keepAwake = vi.fn(() => sleep)
  const states: VoiceState[] = []
  let busy = false
  const session = createVoiceSession({
    recognition: options.none ? null : recognizer.recognition,
    aside: () => speech.aside,
    storage,
    send,
    stopAnswer,
    busy: () => busy,
    cue: tone.make,
    keepAwake,
    openMicrophone: microphone.open,
    onState: (state) => states.push(state),
  })
  session.setBook('en-GB', false)
  return {
    session,
    recognizer,
    speech,
    storage,
    send,
    stopAnswer,
    tone,
    microphone,
    /** Whether the screen is kept on. */
    awake: () => keepAwake.mock.calls.length > sleep.mock.calls.length,
    states,
    setBusy: (b: boolean) => {
      busy = b
    },
    phase: () => session.state().turn.phase,
  }
}

const ANSWER = `It is his rank${cite(0)}. He says so. And more`

describe('asking by voice', () => {
  it('listens on the device after the first press, shows what is heard, and sends it', async () => {
    const t = setup()
    t.session.press()
    expect(t.speech.aside.hush).toHaveBeenCalled()
    await flush()
    expect(t.recognizer.recognition.mode).toHaveBeenCalledWith('en-GB')
    expect(t.phase()).toBe('listening')
    expect(t.recognizer.last()).toMatchObject({ lang: 'en-GB', local: true })
    t.recognizer.last()?.handlers.onInterim('Who is')
    expect(t.session.state().turn.heard).toBe('Who is')
    t.recognizer.last()?.handlers.onFinal('Who is Mr Darcy?')
    expect(t.send).toHaveBeenCalledWith('Who is Mr Darcy?', false)
    expect(t.phase()).toBe('sending')
  })

  it('a second press is Stop and send; Cancel aborts', async () => {
    const t = setup({ mode: 'local' })
    t.session.probe()
    await flush()
    t.session.press()
    expect(t.phase()).toBe('listening')
    t.session.press()
    expect(t.recognizer.last()?.stop).toHaveBeenCalled()
    t.session.dispatch({ type: 'cancel' })
    expect(t.recognizer.last()?.abort).toHaveBeenCalled()
    expect(t.phase()).toBe('idle')
  })

  it('passes on a recognition error', async () => {
    const t = setup()
    t.session.press()
    await flush()
    t.recognizer.last()?.handlers.onError('not-allowed')
    expect(t.session.state().turn).toMatchObject({ phase: 'error', error: 'not-allowed' })
  })

  it('downloads the language inside the press, then listens with the mode now local', async () => {
    let finish: (ok: boolean) => void = () => {}
    const t = setup({ mode: 'downloadable', install: new Promise((r) => (finish = r)) })
    t.session.press()
    await flush()
    expect(t.phase()).toBe('offer')
    t.session.dispatch({ type: 'download' })
    expect(t.recognizer.recognition.install).toHaveBeenCalledWith('en-GB')
    expect(t.phase()).toBe('downloading')
    finish(true)
    await flush()
    expect(t.session.state()).toMatchObject({ mode: 'local', turn: { phase: 'listening', ready: true } })
  })

  it('a download that ends after the book changed is ignored', async () => {
    let finish: (ok: boolean) => void = () => {}
    const t = setup({ mode: 'downloadable', install: new Promise((r) => (finish = r)) })
    t.session.press()
    await flush()
    t.session.dispatch({ type: 'download' })
    t.session.setBook('fr', false)
    finish(true)
    await flush()
    expect(t.session.state()).toMatchObject({ mode: null, turn: { phase: 'idle' } })
  })

  it('remembers online consent, and the menu’s switch withdraws it', async () => {
    const t = setup({ mode: 'online' })
    t.session.press()
    await flush()
    expect(t.phase()).toBe('consent')
    t.session.dispatch({ type: 'consent' })
    expect(t.storage.getItem(ONLINE_KEY)).toBe('yes')
    expect(t.session.state().consented).toBe(true)
    expect(t.recognizer.last()?.local).toBe(false)
    t.session.setConsented(false)
    expect(t.storage.getItem(ONLINE_KEY)).toBeNull()
    expect(t.session.state().consented).toBe(false)
  })

  it('asks the browser once per language, only when reached for', async () => {
    const t = setup({ online: false })
    expect(t.recognizer.recognition.mode).not.toHaveBeenCalled()
    t.session.probe()
    t.session.probe()
    await flush()
    expect(t.recognizer.recognition.mode).toHaveBeenCalledTimes(1)
    expect(t.session.state()).toMatchObject({ mode: 'local', online: false })
    t.session.setBook('en-GB', false)
    t.session.setBook('fr', true)
    expect(t.session.state().mode).toBeNull()
    t.session.probe()
    await flush()
    expect(t.recognizer.recognition.mode).toHaveBeenLastCalledWith('fr')
  })

  it('without recognition there is no microphone to press, but Listen still reads', () => {
    const t = setup({ none: true })
    t.session.press()
    t.session.probe()
    t.session.dispatch({ type: 'download' })
    expect(t.phase()).toBe('idle')
    t.session.listen(2, 'One. Two.')
    expect(t.speech.said).toEqual([['One.', 'Two.']])
  })

  it('asks for online consent once on this device: a later turn listens at once', async () => {
    const t = setup({ mode: 'online' })
    t.session.press()
    await flush()
    t.session.consent()
    t.session.cancel()
    t.session.press()
    expect(t.phase()).toBe('listening')
    expect(t.recognizer.listens.map((l) => l.local)).toEqual([false, false])
  })

  it('the same book again changes nothing, so a turn in progress goes on', async () => {
    const t = setup()
    t.session.press()
    await flush()
    t.session.setBook('en-GB', false)
    expect(t.phase()).toBe('listening')
    expect(t.recognizer.last()?.abort).not.toHaveBeenCalled()
    expect(t.session.state().mode).toBe('local')
  })

  it('a send while the last answer is still stopping ends the turn instead of hanging', async () => {
    const t = setup()
    t.session.press()
    await flush()
    t.setBusy(true)
    t.recognizer.last()?.handlers.onFinal('Again?')
    expect(t.send).not.toHaveBeenCalled()
    expect(t.phase()).toBe('idle')
  })
})

describe('hearing the answer', () => {
  const asked = async () => {
    const t = setup()
    t.session.press()
    await flush()
    t.recognizer.last()?.handlers.onFinal('Why?')
    return t
  }

  it('says complete sentences as the answer streams, then the rest once done', async () => {
    const t = await asked()
    t.session.answer('', 'done', null)
    expect(t.speech.said).toEqual([])
    t.session.answer(ANSWER, 'done', null)
    expect(t.speech.said).toEqual([['It is his rank.', 'He says so.']])
    expect(t.phase()).toBe('speaking')
    t.speech.idle()
    t.session.answer(null, 'done', ANSWER)
    expect(t.speech.said).toEqual([['It is his rank.', 'He says so.', 'And more']])
    t.speech.idle()
    expect(t.phase()).toBe('idle')
  })

  it('ignores answers it didn’t ask for, and an end before the answer showed up', async () => {
    const t = setup()
    t.session.answer('Typed question’s answer. More.', 'done', null)
    t.session.answer(null, 'done', 'Typed question’s answer. More.')
    expect(t.speech.said).toEqual([])
  })

  it('an answer that arrives and ends within one render is still said, whole', async () => {
    const t = await asked()
    t.session.answer(null, 'done', ANSWER)
    expect(t.speech.said).toEqual([['It is his rank.', 'He says so.', 'And more']])
    expect(t.phase()).toBe('speaking')
  })

  it('the end says what streamed past the last render, from the stored answer', async () => {
    const t = await asked()
    t.session.answer('It is his rank', 'done', null)
    expect(t.speech.said).toEqual([])
    t.session.answer(null, 'done', ANSWER)
    expect(t.speech.said).toEqual([['It is his rank.', 'He says so.', 'And more']])
  })

  it('the panel’s Stop stops the speaking too; a failed stream says only what was complete', async () => {
    const t = await asked()
    t.session.answer(ANSWER, 'done', null)
    t.session.answer(null, 'stopped', ANSWER)
    expect(t.speech.aside.stop).toHaveBeenCalled()
    expect(t.phase()).toBe('idle')

    const u = await asked()
    u.session.answer(ANSWER, 'done', null)
    u.session.answer(null, 'failed', null)
    expect(u.speech.said).toEqual([['It is his rank.', 'He says so.']])
    u.speech.idle()
    expect(u.phase()).toBe('idle')
  })

  it('a stream that fails says nothing of the answer before it', async () => {
    const t = await asked()
    t.session.answer('It is his rank. He says so. And mo', 'done', null)
    t.session.answer(null, 'failed', 'An earlier answer. About something. Else entirely. And more.')
    expect(t.speech.said).toEqual([['It is his rank.', 'He says so.']])
  })

  it('keeps Read answers aloud off on this device, for the next page', () => {
    const storage = memoryStorage()
    storage.setItem(SPEAK_KEY, 'off')
    const session = createVoiceSession({
      recognition: null,
      aside: () => fakeAside().aside,
      storage,
      send: () => {},
      stopAnswer: () => {},
      busy: () => false,
      cue: fakeCue(false).make,
      keepAwake: () => () => {},
      openMicrophone: fakeMicrophone().open,
      onState: () => {},
    })
    expect(session.state().speak).toBe(false)
  })

  it('with Read answers aloud off, nothing is said, and the setting is kept', async () => {
    const t = setup()
    t.session.setSpeak(false)
    expect(t.storage.getItem(SPEAK_KEY)).toBe('off')
    t.session.press()
    await flush()
    t.recognizer.last()?.handlers.onFinal('Why?')
    t.session.answer(ANSWER, 'done', null)
    t.session.answer(null, 'done', ANSWER)
    expect(t.speech.said).toEqual([])
    expect(t.phase()).toBe('idle')
    t.session.setSpeak(true)
    expect(t.session.state().speak).toBe(true)
  })

  it('barge-in stops the answer and the speech, and listens again', async () => {
    const t = await asked()
    t.session.answer(ANSWER, 'done', null)
    t.session.press()
    await flush()
    expect(t.stopAnswer).toHaveBeenCalled()
    expect(t.speech.aside.stop).toHaveBeenCalled()
    expect(t.phase()).toBe('listening')
  })

  it('a voice that fails, or the book taking the speaker back, ends the speaking', async () => {
    const t = await asked()
    t.session.answer(ANSWER, 'done', null)
    t.speech.failed()
    expect(t.session.state().turn.error).toBe('voice-failed')
    const u = await asked()
    u.session.answer(ANSWER, 'done', null)
    u.speech.interrupted()
    expect(u.phase()).toBe('idle')
  })

  it('says once per device that the online voice reads only the book, until the next press', async () => {
    const t = setup({ skippedCloud: true })
    t.session.listen(0, 'One.')
    await flush()
    expect(t.session.state().elevenLabsNote).toBe(true)
    expect(t.storage.getItem(ELEVENLABS_SEEN_KEY)).toBe('yes')
    t.session.press()
    expect(t.session.state().elevenLabsNote).toBe(false)
    t.session.reset()
    t.session.listen(0, 'One.')
    await flush()
    expect(t.session.state().elevenLabsNote).toBe(false)
    expect(t.speech.aside.voiceFor).toHaveBeenCalledTimes(1)
  })

  it('says nothing about ElevenLabs when no ElevenLabs voice was passed over', async () => {
    const t = setup({ skippedCloud: false })
    t.session.listen(0, 'One.')
    await flush()
    expect(t.session.state().elevenLabsNote).toBe(false)
    expect(t.storage.getItem(ELEVENLABS_SEEN_KEY)).toBeNull()
  })

  it('reset hides the note and stops what is going on', async () => {
    const t = setup({ skippedCloud: true })
    t.session.listen(0, 'One.')
    await flush()
    t.session.reset()
    expect(t.session.state().elevenLabsNote).toBe(false)
    expect(t.speech.aside.stop).toHaveBeenCalled()
    expect(t.phase()).toBe('idle')
  })
})

describe('the notices’ buttons', () => {
  it('Download, Use online recognition, Not now, Use voice and Cancel move the turn', async () => {
    const t = setup({ mode: 'downloadable' })
    t.session.press()
    await flush()
    t.session.notNow()
    expect(t.phase()).toBe('idle')
    t.session.press()
    await flush()
    t.session.useOnline()
    expect(t.phase()).toBe('consent')
    t.session.decline()
    expect(t.phase()).toBe('idle')
    t.session.press()
    await flush()
    t.session.useOnline()
    t.session.consent()
    expect(t.phase()).toBe('listening')
    t.session.typedSend()
    expect(t.phase()).toBe('idle')
    t.session.press()
    await flush()
    t.session.download()
    expect(t.phase()).toBe('downloading')
    t.session.cancel()
    expect(t.phase()).toBe('idle')
  })

  it('Stop speaking ends the speech', () => {
    const t = setup()
    t.session.listen(0, 'One.')
    t.session.stopSpeaking()
    expect(t.phase()).toBe('idle')
    expect(t.speech.aside.stop).toHaveBeenCalled()
  })
})

describe('Listen', () => {
  it('reads a finished answer, holding the book, and pressing it again stops it', () => {
    const t = setup()
    t.session.listen(3, `It is his rank${cite(0)}. He says so.`)
    expect(t.speech.aside.hush).toHaveBeenCalled()
    expect(t.speech.said).toEqual([['It is his rank.', 'He says so.']])
    expect(t.session.state().turn).toMatchObject({ phase: 'speaking', listen: 3 })
    t.session.listen(3, 'ignored')
    expect(t.phase()).toBe('idle')
    expect(t.speech.aside.stop).toHaveBeenCalled()
  })

  it('another answer’s Listen reads that one instead', () => {
    const t = setup()
    t.session.listen(3, 'One.')
    t.session.listen(5, 'Five.')
    expect(t.session.state().turn).toMatchObject({ phase: 'speaking', listen: 5 })
    expect(t.speech.said).toEqual([['One.'], ['Five.']])
  })
})

describe('a conversation', () => {
  /**
   * A conversation that listens for its first question, with a book that was playing unless told otherwise. Interrupting
   * by talking is off, so only its questions listen: the next describe tests it.
   */
  const talking = async (options: Parameters<typeof setup>[0] & { playing?: boolean } = {}) => {
    const t = setup(options)
    t.session.setInterrupt(false)
    t.speech.book.playing = options.playing ?? true
    t.session.converse()
    await flush()
    return t
  }
  type Talk = Awaited<ReturnType<typeof talking>>
  const ask = (t: Talk, question = 'Why?') => t.recognizer.last()?.handlers.onFinal(question)
  /** Answers the question asked last, and says all of it. */
  const answer = async (t: Talk, text = ANSWER) => {
    t.session.answer(null, 'done', text)
    t.speech.idle()
    await flush()
  }
  const ended = (t: Talk) => t.session.state().ended

  it('asks two questions with one press, and carries the book on when it falls silent', async () => {
    const t = await talking()
    expect(t.phase()).toBe('listening')
    expect(t.speech.book.playing).toBe(false)
    expect(t.recognizer.last()).toMatchObject({ local: true, giveUpAfterMs: CONVERSATION_SILENCE_MS })
    ask(t, 'Who is he?')
    expect(t.send).toHaveBeenLastCalledWith('Who is he?', true)
    await answer(t)
    expect(t.recognizer.listens).toHaveLength(2)
    ask(t, 'And she?')
    expect(t.send).toHaveBeenLastCalledWith('And she?', true)
    await answer(t)
    expect(t.recognizer.listens).toHaveLength(3)
    expect(t.tone.cue.play).toHaveBeenCalledTimes(3)
    expect(ended(t)).toBeNull()
    t.recognizer.last()?.handlers.onError('no-speech')
    expect(t.phase()).toBe('idle')
    expect(t.speech.book.playing).toBe(true)
    expect(ended(t)).toBe('carried-on')
  })

  it('says only that it ended when no book was playing', async () => {
    const t = await talking({ playing: false })
    t.recognizer.last()?.handlers.onError('no-speech')
    expect(t.speech.book.playing).toBe(false)
    expect(ended(t)).toBe('ended')
  })

  it('leaves the book paused after an error, which says why itself', async () => {
    const t = await talking()
    t.recognizer.last()?.handlers.onError('network')
    expect(t.session.state()).toMatchObject({ ended: null, turn: { phase: 'error', error: 'network', talking: false } })
    expect(t.speech.book.playing).toBe(false)
    const u = await talking()
    ask(u)
    u.session.answer(null, 'failed', null)
    expect(u.session.state()).toMatchObject({ ended: null, turn: { phase: 'idle' } })
    expect(u.speech.book.playing).toBe(false)
  })

  it('a browser that takes the microphone away ends it', async () => {
    const t = await talking()
    t.recognizer.last()?.handlers.onAborted?.()
    expect(t.phase()).toBe('idle')
    expect(ended(t)).toBe('ended')
    expect(t.speech.book.playing).toBe(false)
  })

  it('a single question the browser aborts goes back to idle too', async () => {
    const t = setup()
    t.session.press()
    await flush()
    t.recognizer.last()?.handlers.onAborted?.()
    expect(t.phase()).toBe('idle')
    expect(ended(t)).toBeNull()
  })

  it('speaks its answers with Read answers aloud off', async () => {
    const t = setup()
    t.session.setSpeak(false)
    t.session.converse()
    await flush()
    ask(t)
    t.session.answer(ANSWER, 'done', null)
    expect(t.speech.said).toEqual([['It is his rank.', 'He says so.']])
  })

  it('reads an answer under way to its end when the page is hidden, whatever Read answers aloud says', async () => {
    const t = setup()
    t.session.setSpeak(false)
    t.session.converse()
    await flush()
    ask(t)
    t.session.end('hidden')
    expect(t.session.state()).toMatchObject({ ended: 'ended', turn: { phase: 'sending', talking: false } })
    expect(t.awake()).toBe(false)
    await answer(t)
    expect(t.speech.said).toEqual([['It is his rank.', 'He says so.', 'And more']])
    expect(t.recognizer.listens).toHaveLength(1)
    expect(t.phase()).toBe('idle')
  })

  it('never opens the microphone when it ends during the tone', async () => {
    const t = await talking({ holdTone: true })
    expect(t.session.state().turn).toMatchObject({ phase: 'listening', talking: true })
    expect(t.recognizer.listens).toEqual([])
    t.session.end('reader')
    t.tone.finish()
    await flush()
    expect(t.recognizer.listens).toEqual([])
    expect(t.speech.book.playing).toBe(true)
  })

  it('a press during the tone, with nothing to stop yet, ends it as silence does', async () => {
    const t = await talking({ holdTone: true })
    t.session.press()
    expect(t.phase()).toBe('idle')
    expect(ended(t)).toBe('carried-on')
    t.tone.finish()
    await flush()
    expect(t.recognizer.listens).toEqual([])
  })

  it('an opening left over from the conversation before doesn’t open a second microphone', async () => {
    const t = await talking({ holdTone: true })
    t.session.end('reader')
    t.session.converse()
    t.tone.finish()
    await flush()
    expect(t.recognizer.listens).toEqual([])
    t.tone.finish()
    await flush()
    expect(t.recognizer.listens).toHaveLength(1)
  })

  it('interrupts an answer by a press, and listens again', async () => {
    const t = await talking()
    ask(t)
    t.session.answer(ANSWER, 'done', null)
    t.session.press()
    await flush()
    expect(t.stopAnswer).toHaveBeenCalledOnce()
    expect(t.speech.aside.stop).toHaveBeenCalled()
    expect(t.session.state().turn).toMatchObject({ phase: 'listening', talking: true })
    expect(t.recognizer.listens).toHaveLength(2)
    t.session.end('reader')
    expect(t.speech.book.playing).toBe(true)
  })

  it('carries on what the first press paused, also after consent and a download', async () => {
    const online = await talking({ mode: 'online' })
    online.session.consent()
    await flush()
    expect(online.recognizer.last()?.local).toBe(false)
    online.session.end('reader')
    expect(online.speech.book.playing).toBe(true)
    const loaded = await talking({ mode: 'downloadable' })
    loaded.session.download()
    await flush()
    expect(loaded.phase()).toBe('listening')
    loaded.session.end('reader')
    expect(ended(loaded)).toBe('carried-on')
  })

  it('hears nothing before the reader agrees to online recognition, and ends when they take it back', async () => {
    const t = await talking({ mode: 'online' })
    expect(t.phase()).toBe('consent')
    expect(t.recognizer.listens).toEqual([])
    t.session.consent()
    await flush()
    t.session.setConsented(false)
    expect(t.phase()).toBe('idle')
    expect(t.recognizer.last()?.abort).toHaveBeenCalled()
    expect(t.session.state().ended).toBe('ended')
    expect(t.speech.book.playing).toBe(false)
    const local = await talking()
    local.session.setConsented(false)
    expect(local.phase()).toBe('listening')
  })

  it('asks to keep the screen on inside the press, before the browser has said how it recognises speech', () => {
    const t = setup()
    t.session.converse()
    expect(t.awake()).toBe(true)
    expect(t.tone.make).toHaveBeenCalledOnce()
  })

  it('keeps the screen on and the tone ready only while it lasts', async () => {
    const t = await talking()
    expect(t.tone.make).toHaveBeenCalledOnce()
    expect(t.awake()).toBe(true)
    expect(t.tone.cue.close).not.toHaveBeenCalled()
    t.session.end('reader')
    expect(t.awake()).toBe(false)
    expect(t.tone.cue.close).toHaveBeenCalledOnce()
    const asked = await talking({ mode: 'online' })
    asked.session.decline()
    expect(asked.awake()).toBe(false)
    expect(asked.tone.cue.close).toHaveBeenCalledOnce()
  })

  it('goes on after Stop speaking, and after the panel’s Stop', async () => {
    const t = await talking()
    ask(t)
    t.session.answer(ANSWER, 'done', null)
    t.session.stopSpeaking()
    t.session.answer(null, 'stopped', ANSWER)
    await flush()
    expect(t.recognizer.listens).toHaveLength(2)
    ask(t)
    t.session.answer(ANSWER, 'done', null)
    t.session.answer(null, 'stopped', ANSWER)
    await flush()
    expect(t.recognizer.listens).toHaveLength(3)
    expect(t.session.state().turn.talking).toBe(true)
  })

  it('stops after 20 questions and says so', async () => {
    const t = await talking()
    for (let n = 0; n < MAX_QUESTIONS; n++) {
      expect(t.recognizer.listens).toHaveLength(n + 1)
      ask(t)
      await answer(t)
    }
    expect(t.recognizer.listens).toHaveLength(MAX_QUESTIONS)
    expect(ended(t)).toBe('limit')
    expect(t.speech.book.playing).toBe(true)
    expect(t.awake()).toBe(false)
  })

  it('ends when another question was asked, by a prompt or a suggestion, and not by its own', async () => {
    const t = await talking()
    ask(t)
    t.session.answer('', 'done', null)
    expect(t.session.state().turn.talking).toBe(true)
    await answer(t)
    t.session.answer('', 'done', null)
    expect(t.phase()).toBe('idle')
    expect(t.recognizer.last()?.abort).toHaveBeenCalled()
    expect(t.speech.book.playing).toBe(false)
    expect(t.session.state().ended).toBeNull()
  })

  it('forgets how the last one ended at the next press, question, Listen or reset', async () => {
    const over = async () => {
      const t = await talking()
      t.session.end('reader')
      expect(ended(t)).toBe('carried-on')
      return t
    }
    for (const next of [
      (t: Talk) => t.session.press(),
      (t: Talk) => t.session.converse(),
      (t: Talk) => t.session.typedSend(),
      (t: Talk) => t.session.answer('', 'done', null),
      (t: Talk) => t.session.listen(0, 'One.'),
      (t: Talk) => t.session.reset(),
    ]) {
      const t = await over()
      next(t)
      expect(ended(t)).toBeNull()
    }
  })

  it('doesn’t start once the panel has closed, when the browser answers late what it recognises', async () => {
    const t = setup()
    t.speech.book.playing = true
    t.session.converse()
    t.session.reset()
    await flush()
    expect(t.phase()).toBe('idle')
    expect(t.recognizer.listens).toEqual([])
    expect(t.tone.cue.close).toHaveBeenCalledOnce()
    expect(t.awake()).toBe(false)
  })

  it('starts once for two quick presses, remembering the book the first one paused', async () => {
    const t = setup()
    t.speech.book.playing = true
    t.session.converse()
    t.session.converse()
    await flush()
    expect(t.tone.make).toHaveBeenCalledOnce()
    expect(t.recognizer.listens).toHaveLength(1)
    t.session.end('reader')
    expect(t.speech.book.playing).toBe(true)
  })

  it('a microphone press before the browser has answered asks a single question instead', async () => {
    const t = setup()
    t.session.converse()
    t.session.press()
    await flush()
    expect(t.session.state().turn).toMatchObject({ phase: 'listening', talking: false })
    expect(t.recognizer.listens).toHaveLength(1)
    expect(t.tone.cue.close).toHaveBeenCalledOnce()
  })

  it('does nothing where nothing recognises speech, or while a language downloads', async () => {
    const none = setup({ none: true })
    none.session.converse()
    expect(none.speech.aside.hush).not.toHaveBeenCalled()
    const t = setup({ mode: 'downloadable', install: new Promise(() => {}) })
    t.session.press()
    await flush()
    t.session.download()
    t.session.converse()
    await flush()
    expect(t.session.state().turn).toMatchObject({ phase: 'downloading', talking: false })
    expect(t.tone.make).not.toHaveBeenCalled()
  })

  it('leaves the book paused, and no microphone open, where nothing recognises the language', async () => {
    const t = await talking({ mode: 'none' })
    expect(t.session.state().turn).toMatchObject({ phase: 'error', error: 'unsupported', talking: false })
    expect(t.awake()).toBe(false)
    expect(t.tone.cue.close).toHaveBeenCalledOnce()
  })
})

describe('interrupting by talking', () => {
  const SAID = 'It is his rank. He says so.'

  /** A conversation on the device, whose first answer is being said over a standby recognition. */
  const answering = async (options: Parameters<typeof setup>[0] = {}) => {
    const t = setup(options)
    t.session.converse()
    await flush()
    t.recognizer.last()?.handlers.onFinal('Why is he proud?')
    t.session.answer(ANSWER, 'done', null)
    t.speech.saying('It is his rank.')
    const standby = t.recognizer.last()
    return { ...t, standby }
  }

  it('opens one track for the conversation, and listens to it each time', async () => {
    const t = await answering()
    expect(t.microphone.open).toHaveBeenCalledOnce()
    const track = t.microphone.tracks[0]
    expect(t.recognizer.listens.map((l) => l.track)).toEqual([track, track])
    expect(t.standby).toMatchObject({ standby: true, local: true })
    expect(t.session.state().micOpen).toBe(true)
  })

  it('hears the reader over the answer, stops it, and sends their whole question', async () => {
    const t = await answering()
    t.standby?.handlers.onInterim('it is his rank')
    expect(t.phase()).toBe('speaking')
    t.standby?.handlers.onInterim('it is his rank wait why is')
    expect(t.session.state().turn).toMatchObject({ phase: 'listening', heard: 'wait why is', talking: true })
    expect(t.standby?.take).toHaveBeenCalledOnce()
    expect(t.stopAnswer).toHaveBeenCalledOnce()
    expect(t.speech.aside.stop).toHaveBeenCalled()
    t.standby?.handlers.onInterim('it is his rank wait why is he proud')
    expect(t.session.state().turn.heard).toBe('wait why is he proud')
    t.standby?.handlers.onFinal('it is his rank wait why is he proud')
    expect(t.send).toHaveBeenLastCalledWith('wait why is he proud', true)
    expect(t.recognizer.listens).toHaveLength(2)
    expect(t.tone.cue.play).toHaveBeenCalledOnce()
  })

  it('isn’t interrupted by its own voice, and listens on when the browser ends the standby', async () => {
    const t = await answering()
    t.speech.saying('He says so.')
    t.standby?.handlers.onInterim('it is his rank he says')
    t.standby?.handlers.onFinal('it is his rank he says')
    t.standby?.handlers.onError('network')
    expect(t.phase()).toBe('speaking')
    expect(t.session.state().turn.error).toBeNull()
    expect(t.recognizer.listens).toHaveLength(3)
    expect(t.recognizer.last()?.standby).toBe(true)
    t.recognizer.last()?.handlers.onError('network')
    expect(t.phase()).toBe('speaking')
  })

  it('stops the standby before the next opening', async () => {
    const t = await answering()
    t.session.answer(null, 'done', ANSWER)
    t.speech.idle()
    expect(t.standby?.abort).toHaveBeenCalled()
    await flush()
    expect(t.recognizer.last()).toMatchObject({ standby: false, giveUpAfterMs: CONVERSATION_SILENCE_MS })
  })

  it('opens another track when the last is no longer live', async () => {
    const t = await answering()
    t.microphone.tracks[0]?.stop()
    t.session.answer(null, 'done', ANSWER)
    t.speech.idle()
    await flush()
    expect(t.microphone.open).toHaveBeenCalledTimes(2)
    expect(t.recognizer.last()?.track).toBe(t.microphone.tracks[1])
  })

  it('doesn’t listen during the answer to the last question', async () => {
    const t = await answering()
    for (let n = 1; n < MAX_QUESTIONS; n++) {
      t.session.answer(null, 'done', ANSWER)
      t.speech.idle()
      await flush()
      t.recognizer.last()?.handlers.onFinal('And?')
    }
    const listens = t.recognizer.listens.length
    t.session.answer(ANSWER, 'done', null)
    expect(t.recognizer.listens).toHaveLength(listens)
  })

  it('isn’t done online, where the microphone would go to the browser’s maker for the whole answer', async () => {
    const t = setup({ mode: 'online' })
    t.session.setConsented(true)
    t.session.converse()
    await flush()
    t.recognizer.last()?.handlers.onFinal('Why?')
    t.session.answer(ANSWER, 'done', null)
    expect(t.microphone.open).not.toHaveBeenCalled()
    expect(t.recognizer.listens.map((l) => [l.standby, l.track])).toEqual([[false, undefined]])
    expect(t.session.state().micOpen).toBe(false)
  })

  it('isn’t done with the setting off, which closes the microphone between questions', async () => {
    const t = setup()
    t.session.setInterrupt(false)
    expect(t.storage.getItem(INTERRUPT_KEY)).toBe('off')
    t.session.converse()
    await flush()
    t.recognizer.last()?.handlers.onFinal('Why?')
    t.session.answer(ANSWER, 'done', null)
    expect(t.microphone.open).not.toHaveBeenCalled()
    expect(t.recognizer.listens).toHaveLength(1)
    expect(t.session.state()).toMatchObject({ interrupt: false, micOpen: false })
  })

  it('turning the setting off while it listens lets the question finish on the track, then stops it', async () => {
    const t = setup()
    t.session.converse()
    await flush()
    t.session.setInterrupt(false)
    expect(t.microphone.tracks[0]?.stop).not.toHaveBeenCalled()
    expect(t.session.state().turn.talking).toBe(true)
    t.recognizer.last()?.handlers.onFinal('Why?')
    expect(t.send).toHaveBeenLastCalledWith('Why?', true)
    expect(t.microphone.tracks[0]?.stop).toHaveBeenCalledOnce()
    t.session.answer(ANSWER, 'done', null)
    t.session.answer(null, 'done', ANSWER)
    t.speech.idle()
    await flush()
    expect(t.recognizer.last()?.track).toBeUndefined()
    expect(t.microphone.open).toHaveBeenCalledOnce()
  })

  it('closes the microphone once the last question is asked, as nothing can interrupt its answer', async () => {
    const t = await answering()
    for (let n = 1; n < MAX_QUESTIONS; n++) {
      t.session.answer(null, 'done', ANSWER)
      t.speech.idle()
      await flush()
      t.recognizer.last()?.handlers.onFinal('And?')
    }
    expect(t.microphone.tracks[0]?.stop).toHaveBeenCalledOnce()
    t.session.answer(ANSWER, 'done', null)
    expect(t.session.state()).toMatchObject({ micOpen: false, turn: { phase: 'speaking', talking: true } })
  })

  it('closes the microphone when the standby can’t be started again, so the bar doesn’t promise it', async () => {
    const t = await answering()
    for (let i = 0; i < 4; i++) t.recognizer.last()?.handlers.onError('network')
    expect(t.recognizer.listens.filter((l) => l.standby)).toHaveLength(4)
    expect(t.microphone.tracks[0]?.stop).toHaveBeenCalledOnce()
    expect(t.session.state().micOpen).toBe(false)
  })

  it('turning the setting off stops the track and the standby at once', async () => {
    const t = await answering()
    t.session.setInterrupt(false)
    expect(t.microphone.tracks[0]?.stop).toHaveBeenCalledOnce()
    expect(t.standby?.abort).toHaveBeenCalled()
    expect(t.session.state().micOpen).toBe(false)
    t.session.setInterrupt(true)
    expect(t.session.state().interrupt).toBe(true)
  })

  it.each([
    ['the reader ends it', (t: Awaited<ReturnType<typeof answering>>) => t.session.end('reader')],
    ['the page is hidden', (t: Awaited<ReturnType<typeof answering>>) => t.session.end('hidden')],
    ['the book starts', (t: Awaited<ReturnType<typeof answering>>) => t.session.end('book')],
    ['the panel closes', (t: Awaited<ReturnType<typeof answering>>) => t.session.reset()],
    ['the voice fails', (t: Awaited<ReturnType<typeof answering>>) => t.speech.failed()],
    ['Ask fails', (t: Awaited<ReturnType<typeof answering>>) => t.session.answer(null, 'failed', null)],
  ])('stops the track when %s', async (_, way) => {
    const t = await answering()
    way(t)
    expect(t.microphone.tracks[0]?.stop).toHaveBeenCalledOnce()
    expect(t.session.state().micOpen).toBe(false)
  })

  it('stops the track when the conversation ends in silence, or with an error', async () => {
    for (const code of ['no-speech', 'network']) {
      const t = setup()
      t.session.converse()
      await flush()
      t.recognizer.last()?.handlers.onError(code)
      expect(t.microphone.tracks[0]?.stop, code).toHaveBeenCalledOnce()
    }
  })

  it('stops a track that arrives after the conversation ended during the permission prompt, and listens to nothing', async () => {
    let grant: (opened: OpenedMicrophone) => void = () => {}
    const t = setup({ microphone: () => new Promise((resolve) => (grant = resolve)) })
    t.session.converse()
    await flush()
    t.session.end('reader')
    const track = fakeTrack()
    grant({ track: track as unknown as MediaStreamTrack })
    await flush()
    expect(track.stop).toHaveBeenCalledOnce()
    expect(t.recognizer.listens).toEqual([])
    expect(t.tone.cue.play).not.toHaveBeenCalled()
  })

  it.each([
    ['not-allowed', 'not-allowed'],
    ['audio-capture', 'audio-capture'],
  ] as const)('ends with %s when the microphone is refused that way', async (problem, error) => {
    const t = setup({ microphone: async () => ({ problem }) })
    t.session.converse()
    await flush()
    expect(t.session.state().turn).toMatchObject({ phase: 'error', error, talking: false })
    expect(t.recognizer.listens).toEqual([])
  })

  it('goes on without a track, and without interrupting by talking, when the microphone fails otherwise', async () => {
    const t = setup({ microphone: async () => ({ problem: 'failed' }) })
    t.session.converse()
    await flush()
    t.recognizer.last()?.handlers.onFinal('Why?')
    t.session.answer(ANSWER, 'done', null)
    t.session.answer(null, 'done', ANSWER)
    t.speech.idle()
    await flush()
    expect(t.recognizer.listens.map((l) => [l.track, l.standby])).toEqual([
      [undefined, false],
      [undefined, false],
    ])
    expect(t.microphone.open).toHaveBeenCalledOnce()
  })

  it('takes Folio’s own sentences from what it says, sentence by sentence', async () => {
    const t = await answering()
    t.speech.saying('He says so.')
    t.standby?.handlers.onInterim('his rank he says so')
    expect(t.phase()).toBe('speaking')
    expect(SAID).toContain('He says so.')
  })
})
