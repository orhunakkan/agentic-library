import { describe, expect, it } from 'vitest'
import {
  type Effect,
  IDLE,
  MAX_QUESTIONS,
  type Phase,
  statusOf,
  step,
  type VoiceEvent,
  type VoiceTurn,
} from '~/client/features/ask-voice/voice-turn'

function run(from: VoiceTurn, ...events: VoiceEvent[]): { turn: VoiceTurn; effects: Effect[] } {
  let turn = from
  const effects: Effect[] = []
  for (const event of events) {
    const next = step(turn, event)
    turn = next.turn
    effects.push(...next.effects)
  }
  return { turn, effects }
}

const press = (mode: 'local' | 'downloadable' | 'online' | 'none' = 'local', consented = false): VoiceEvent => ({
  type: 'press',
  mode,
  consented,
})
const types = (effects: Effect[]) => effects.map((e) => e.type)

const listening = run(IDLE, press('local')).turn
const sending = run(listening, { type: 'final', text: 'Who is Mr Darcy?' }).turn
const speaking = run(sending, { type: 'answer-text', utterances: ['One.'], speak: true }).turn
const listened = run(IDLE, { type: 'listen-answer', index: 3, utterances: ['One.'] }).turn

const EVERY: Record<Phase, VoiceTurn> = {
  idle: IDLE,
  offer: run(IDLE, press('downloadable')).turn,
  downloading: run(IDLE, press('downloadable'), { type: 'download' }).turn,
  consent: run(IDLE, press('online')).turn,
  listening,
  sending,
  speaking,
  error: run(IDLE, press('none')).turn,
}

describe('the first press', () => {
  it('listens at once on the device, holding the book first', () => {
    const { turn, effects } = run(IDLE, press('local'))
    expect(turn.phase).toBe('listening')
    expect(effects).toEqual([{ type: 'hush' }, { type: 'listen', local: true }])
  })

  it('offers the download; Download installs, then listens on the device with the ready note', () => {
    const offered = run(IDLE, press('downloadable'))
    expect(offered.turn.phase).toBe('offer')
    expect(offered.effects).toEqual([])
    const downloading = run(offered.turn, { type: 'download' })
    expect(downloading.turn.phase).toBe('downloading')
    expect(downloading.effects).toEqual([{ type: 'install' }])
    expect(run(downloading.turn, press('downloadable')).turn.phase).toBe('downloading')
    const done = run(downloading.turn, { type: 'installed', ok: true })
    expect(done.turn).toMatchObject({ phase: 'listening', ready: true })
    expect(done.effects).toEqual([{ type: 'hush' }, { type: 'listen', local: true }])
  })

  it('a failed download brings the offer back with the failure; Use online recognition asks first', () => {
    const failed = run(EVERY.downloading, { type: 'installed', ok: false }).turn
    expect(failed).toMatchObject({ phase: 'offer', failed: true })
    expect(run(failed, { type: 'use-online', consented: false }).turn.phase).toBe('consent')
    expect(run(failed, { type: 'use-online', consented: true }).effects).toEqual([
      { type: 'hush' },
      { type: 'listen', local: false },
    ])
  })

  it('Not now and Cancel put the offer and the download away; a late install is ignored', () => {
    expect(run(EVERY.offer, { type: 'not-now' }).turn).toEqual(IDLE)
    const cancelled = run(EVERY.downloading, { type: 'cancel' }).turn
    expect(cancelled).toEqual(IDLE)
    expect(run(cancelled, { type: 'installed', ok: true })).toEqual({ turn: IDLE, effects: [] })
  })

  it('online asks for consent once: Use voice remembers it and listens, Cancel does nothing', () => {
    expect(EVERY.consent.phase).toBe('consent')
    expect(run(EVERY.consent, { type: 'consent' }).effects).toEqual([
      { type: 'consented' },
      { type: 'hush' },
      { type: 'listen', local: false },
    ])
    expect(run(EVERY.consent, { type: 'decline' }).turn).toEqual(IDLE)
    expect(run(IDLE, press('online', true)).effects).toEqual([{ type: 'hush' }, { type: 'listen', local: false }])
  })

  it('says the browser can’t recognise the language when nothing can', () => {
    expect(EVERY.error).toMatchObject({ phase: 'error', error: 'unsupported' })
  })

  it('the next press clears a notice and the ready note', () => {
    expect(run(EVERY.error, press('local')).turn).toMatchObject({ phase: 'listening', error: null })
    const ready = run(EVERY.downloading, { type: 'installed', ok: true }, { type: 'final', text: 'Hi' }).turn
    expect(ready.ready).toBe(true)
    expect(run(ready, { type: 'answer-end', outcome: 'done', utterances: [], speak: true }, press()).turn.ready).toBe(
      false,
    )
  })
})

describe('listening', () => {
  it('shows what is heard, then sends the question when it ends', () => {
    const heard = run(listening, { type: 'interim', text: 'Who  is' }, { type: 'interim', text: 'Who is Mr Darcy' })
    expect(heard.turn.heard).toBe('Who is Mr Darcy')
    const sent = run(heard.turn, { type: 'final', text: '  Who is   Mr Darcy? ' })
    expect(sent.turn.phase).toBe('sending')
    expect(sent.effects).toEqual([{ type: 'send', text: 'Who is Mr Darcy?' }])
  })

  it('a second press is Stop and send: it stops once, then the final result sends', () => {
    const stopping = run(listening, press())
    expect(stopping.turn.stopping).toBe(true)
    expect(stopping.effects).toEqual([{ type: 'stop-listening' }])
    expect(run(stopping.turn, press()).effects).toEqual([])
    expect(run(stopping.turn, { type: 'final', text: 'So far' }).effects).toEqual([{ type: 'send', text: 'So far' }])
  })

  it('Esc or Cancel aborts and sends nothing', () => {
    const { turn, effects } = run(listening, { type: 'interim', text: 'Never' }, { type: 'cancel' })
    expect(turn).toEqual(IDLE)
    expect(effects).toEqual([{ type: 'abort-listening' }])
  })

  it('nothing heard, or too much, sends nothing and says why', () => {
    expect(run(listening, { type: 'final', text: '   ' })).toEqual({
      turn: { ...IDLE, phase: 'error', error: 'empty' },
      effects: [],
    })
    expect(run(listening, { type: 'final', text: 'a'.repeat(2_001) }).turn.error).toBe('too-long')
    expect(run(listening, { type: 'final', text: 'a'.repeat(2_000) }).turn.phase).toBe('sending')
  })

  it('passes on recognition errors, and the browser’s own abort shows nothing', () => {
    expect(run(listening, { type: 'recognition-error', code: 'not-allowed' }).turn.error).toBe('not-allowed')
    expect(run(listening, { type: 'recognition-error', code: 'phrases-not-supported' }).turn.error).toBe('failed')
    expect(run(listening, { type: 'recognition-error', code: 'aborted' }).turn).toEqual(IDLE)
  })

  it('a typed send while listening aborts it', () => {
    expect(run(listening, { type: 'typed-send' })).toEqual({ turn: IDLE, effects: [{ type: 'abort-listening' }] })
    expect(run(IDLE, { type: 'typed-send' })).toEqual({ turn: IDLE, effects: [] })
    expect(run(EVERY.offer, { type: 'typed-send' }).turn).toEqual(IDLE)
  })

  it('a typed send while the spoken question’s answer is on its way leaves it to be said', () => {
    expect(run(sending, { type: 'typed-send' })).toEqual({ turn: sending, effects: [] })
  })

  it('ignores recognition events outside listening', () => {
    for (const event of [
      { type: 'interim', text: 'x' },
      { type: 'final', text: 'x' },
      { type: 'recognition-error', code: 'network' },
    ] as VoiceEvent[]) {
      expect(run(IDLE, event)).toEqual({ turn: IDLE, effects: [] })
    }
  })
})

describe('hearing the answer', () => {
  it('speaks sentences as they complete while it streams, then finishes when all is said', () => {
    expect(run(sending, { type: 'answer-text', utterances: [], speak: true }).turn.phase).toBe('sending')
    const first = run(sending, { type: 'answer-text', utterances: ['One.'], speak: true })
    expect(first.turn).toMatchObject({ phase: 'speaking', streaming: true })
    expect(first.effects).toEqual([{ type: 'say', utterances: ['One.'] }])
    const more = run(first.turn, { type: 'answer-text', utterances: ['Two.'], speak: true })
    expect(more.effects).toEqual([{ type: 'append', utterances: ['Two.'] }])
    expect(run(more.turn, { type: 'answer-text', utterances: [], speak: true }).effects).toEqual([])
    const waiting = run(more.turn, { type: 'speech-idle' }).turn
    expect(waiting).toMatchObject({ phase: 'speaking', drained: true })
    const ended = run(waiting, { type: 'answer-end', outcome: 'done', utterances: ['Three.'], speak: true })
    expect(ended.effects).toEqual([{ type: 'append', utterances: ['Three.'] }])
    expect(ended.turn).toMatchObject({ phase: 'speaking', streaming: false, drained: false })
    expect(run(ended.turn, { type: 'speech-idle' }).turn).toEqual(IDLE)
  })

  it('more text after everything so far was said is still to be said when the answer ends', () => {
    const drained = run(speaking, { type: 'speech-idle' }).turn
    const more = run(drained, { type: 'answer-text', utterances: ['Two.'], speak: true })
    expect(more.effects).toEqual([{ type: 'append', utterances: ['Two.'] }])
    const ended = run(more.turn, { type: 'answer-end', outcome: 'done', utterances: [], speak: true }).turn
    expect(ended).toMatchObject({ phase: 'speaking', streaming: false })
    expect(run(ended, { type: 'speech-idle' }).turn).toEqual(IDLE)
  })

  it('an answer done with nothing left to say, once all was said, is idle', () => {
    const drained = run(speaking, { type: 'speech-idle' }).turn
    expect(run(drained, { type: 'answer-end', outcome: 'done', utterances: [], speak: true }).turn).toEqual(IDLE)
    const still = run(speaking, { type: 'answer-end', outcome: 'done', utterances: [], speak: true }).turn
    expect(still).toMatchObject({ phase: 'speaking', streaming: false })
    expect(run(still, { type: 'speech-idle' }).turn).toEqual(IDLE)
  })

  it('a short answer all in its end is said whole; an answer with nothing to say is idle', () => {
    const whole = run(sending, { type: 'answer-end', outcome: 'done', utterances: ['All.'], speak: true })
    expect(whole.turn).toMatchObject({ phase: 'speaking', streaming: false })
    expect(whole.effects).toEqual([{ type: 'say', utterances: ['All.'] }])
    expect(run(sending, { type: 'answer-end', outcome: 'done', utterances: [], speak: true }).turn).toEqual(IDLE)
  })

  it('with Read answers aloud off, nothing is said', () => {
    expect(run(sending, { type: 'answer-text', utterances: ['One.'], speak: false })).toEqual({
      turn: IDLE,
      effects: [],
    })
    expect(run(sending, { type: 'answer-end', outcome: 'done', utterances: ['One.'], speak: false }).turn).toEqual(IDLE)
  })

  it('a stream that fails partway says what was complete, then is idle', () => {
    const failed = run(speaking, { type: 'answer-end', outcome: 'failed', utterances: [], speak: true })
    expect(failed.effects).toEqual([])
    expect(failed.turn).toMatchObject({ phase: 'speaking', streaming: false })
    expect(run(failed.turn, { type: 'speech-idle' }).turn).toEqual(IDLE)
    expect(run(sending, { type: 'answer-end', outcome: 'failed', utterances: [], speak: true }).turn).toEqual(IDLE)
  })

  it('the panel’s Stop stops the stream and the speaking', () => {
    expect(run(speaking, { type: 'answer-end', outcome: 'stopped', utterances: [], speak: true })).toEqual({
      turn: IDLE,
      effects: [{ type: 'stop-speaking' }],
    })
    expect(run(sending, { type: 'answer-end', outcome: 'stopped', utterances: [], speak: true }).turn).toEqual(IDLE)
  })

  it('Stop speaking stops only the speech', () => {
    expect(run(speaking, { type: 'stop-speaking' })).toEqual({ turn: IDLE, effects: [{ type: 'stop-speaking' }] })
    expect(run(IDLE, { type: 'stop-speaking' })).toEqual({ turn: IDLE, effects: [] })
  })

  it('a voice that fails three times says so; the book taking the speaker back ends it', () => {
    expect(run(speaking, { type: 'speech-failed' }).turn).toMatchObject({ phase: 'error', error: 'voice-failed' })
    expect(run(speaking, { type: 'speech-interrupted' }).turn).toEqual(IDLE)
    expect(run(IDLE, { type: 'speech-failed' }).turn).toEqual(IDLE)
    expect(run(IDLE, { type: 'speech-interrupted' }).turn).toEqual(IDLE)
    expect(run(IDLE, { type: 'speech-idle' }).turn).toEqual(IDLE)
  })

  it('ignores answer events that aren’t a spoken question’s', () => {
    expect(run(IDLE, { type: 'answer-text', utterances: ['x'], speak: true }).turn).toEqual(IDLE)
    expect(run(listened, { type: 'answer-text', utterances: ['x'], speak: true }).effects).toEqual([])
    expect(run(listened, { type: 'answer-end', outcome: 'done', utterances: ['x'], speak: true }).effects).toEqual([])
  })
})

describe('barge-in', () => {
  it('pressing the microphone while an answer is said stops the answer and the speech, and listens', () => {
    const { turn, effects } = run(speaking, press())
    expect(turn.phase).toBe('listening')
    expect(effects).toEqual([
      { type: 'stop-answer' },
      { type: 'stop-speaking' },
      { type: 'hush' },
      { type: 'listen', local: true },
    ])
  })

  it('while the answer streams before any speech, it stops the answer', () => {
    expect(types(run(sending, press()).effects)).toEqual(['stop-answer', 'hush', 'listen'])
  })

  it('while a finished answer is said, it stops only the speech', () => {
    expect(types(run(listened, press()).effects)).toEqual(['stop-speaking', 'hush', 'listen'])
  })
})

describe('Listen', () => {
  it('reads a finished answer from the start, holding the book, and Stop ends it', () => {
    const { turn, effects } = run(IDLE, { type: 'listen-answer', index: 3, utterances: ['One.', 'Two.'] })
    expect(turn).toMatchObject({ phase: 'speaking', listen: 3, streaming: false })
    expect(effects).toEqual([{ type: 'hush' }, { type: 'say', utterances: ['One.', 'Two.'] }])
    expect(run(turn, { type: 'speech-idle' }).turn).toEqual(IDLE)
  })

  it('while listening, it aborts listening first; with nothing to say it says nothing', () => {
    expect(types(run(listening, { type: 'listen-answer', index: 0, utterances: ['A.'] }).effects)).toEqual([
      'abort-listening',
      'hush',
      'say',
    ])
    expect(run(listening, { type: 'listen-answer', index: 0, utterances: [] })).toEqual({
      turn: IDLE,
      effects: [{ type: 'abort-listening' }],
    })
    expect(run(IDLE, { type: 'listen-answer', index: 0, utterances: [] })).toEqual({ turn: IDLE, effects: [] })
  })

  it('another answer’s Listen replaces the one playing', () => {
    expect(run(listened, { type: 'listen-answer', index: 5, utterances: ['B.'] }).turn.listen).toBe(5)
  })
})

describe('Clear, closing or leaving', () => {
  it.each(Object.entries(EVERY))('from %s resets, undoing what it must', (phase, turn) => {
    const { turn: next, effects } = run(turn, { type: 'reset' })
    expect(next).toEqual(IDLE)
    const undo = phase === 'listening' ? ['abort-listening'] : phase === 'speaking' ? ['stop-speaking'] : []
    expect(types(effects)).toEqual(undo)
  })

  it('cancel does nothing while sending or speaking', () => {
    expect(run(sending, { type: 'cancel' }).turn).toBe(sending)
    expect(run(speaking, { type: 'cancel' }).turn).toBe(speaking)
    expect(run(EVERY.error, { type: 'cancel' }).turn).toEqual(IDLE)
  })

  it('events for other phases change nothing', () => {
    for (const event of [
      { type: 'download' },
      { type: 'use-online', consented: true },
      { type: 'not-now' },
      { type: 'consent' },
      { type: 'decline' },
    ] as VoiceEvent[]) {
      expect(run(IDLE, event)).toEqual({ turn: IDLE, effects: [] })
    }
  })
})

describe('a conversation', () => {
  const converse = (mode: 'local' | 'downloadable' | 'online' | 'none' = 'local', consented = false): VoiceEvent => ({
    type: 'converse',
    mode,
    consented,
  })
  const asking: VoiceEvent = { type: 'final', text: 'Who is Mr Darcy?' }
  const said: VoiceEvent = { type: 'answer-text', utterances: ['One.'], speak: true }
  const done: VoiceEvent = { type: 'answer-end', outcome: 'done', utterances: [], speak: true }

  const opened = run(IDLE, converse()).turn
  const waiting = run(opened, asking).turn
  const answered = run(waiting, said).turn
  const offered = run(IDLE, converse('downloadable')).turn
  const loading = run(offered, { type: 'download' }).turn
  const asked = run(IDLE, converse('online')).turn
  const TALKING: [string, VoiceTurn][] = [
    ['offer', offered],
    ['downloading', loading],
    ['consent', asked],
    ['listening', opened],
    ['sending', waiting],
    ['speaking', answered],
  ]
  const cue = { type: 'cue-listen', local: true }
  const carryOn = { type: 'carry-on', limit: false }
  const nth = (turn: VoiceTurn, n: number): VoiceTurn => ({ ...turn, asked: n })

  describe('starting', () => {
    it('holds the book, then plays the tone and listens', () => {
      const { turn, effects } = run(IDLE, converse())
      expect(turn).toMatchObject({ phase: 'listening', talking: true, asked: 0 })
      expect(effects).toEqual([{ type: 'hush' }, cue])
    })

    it('asks what a press asks first, and goes on as a conversation once that is settled', () => {
      expect(offered).toMatchObject({ phase: 'offer', talking: true })
      expect(loading).toMatchObject({ phase: 'downloading', talking: true })
      const failed = run(loading, { type: 'installed', ok: false }).turn
      expect(failed).toMatchObject({ phase: 'offer', failed: true, talking: true })
      const installed = run(loading, { type: 'installed', ok: true })
      expect(installed.turn).toMatchObject({ phase: 'listening', talking: true, ready: true })
      expect(installed.effects).toEqual([{ type: 'hush' }, cue])
      expect(run(offered, { type: 'use-online', consented: false }).turn).toMatchObject({
        phase: 'consent',
        talking: true,
      })
      const online = { type: 'cue-listen', local: false }
      expect(run(offered, { type: 'use-online', consented: true }).effects).toEqual([{ type: 'hush' }, online])
      const agreed = run(asked, { type: 'consent' })
      expect(agreed.turn).toMatchObject({ phase: 'listening', talking: true })
      expect(agreed.effects).toEqual([{ type: 'consented' }, { type: 'hush' }, online])
    })

    it('ends when the download or online recognition is declined, without playing the book', () => {
      expect(run(offered, { type: 'not-now' })).toEqual({ turn: IDLE, effects: [] })
      expect(run(asked, { type: 'decline' })).toEqual({ turn: IDLE, effects: [] })
      expect(run(loading, { type: 'cancel' })).toEqual({ turn: IDLE, effects: [] })
    })

    it('stays a conversation when the microphone is pressed at the offer, which asks again', () => {
      expect(run(offered, press('downloadable')).turn).toMatchObject({ phase: 'offer', talking: true })
    })

    it('doesn’t start where nothing recognises the language', () => {
      expect(run(IDLE, converse('none')).turn).toEqual({ ...IDLE, phase: 'error', error: 'unsupported' })
    })

    it('takes the place of a single question, stopping what it was doing', () => {
      expect(types(run(listening, converse()).effects)).toEqual(['abort-listening', 'hush', 'cue-listen'])
      expect(types(run(speaking, converse()).effects)).toEqual(['stop-answer', 'stop-speaking', 'hush', 'cue-listen'])
      expect(run(EVERY.downloading, converse())).toEqual({ turn: EVERY.downloading, effects: [] })
    })

    it('doesn’t start again while one is on', () => {
      for (const [, turn] of TALKING) expect(run(turn, converse())).toEqual({ turn, effects: [] })
    })
  })

  describe('listening', () => {
    it('sends a question and counts it', () => {
      const { turn, effects } = run(opened, asking)
      expect(turn).toMatchObject({ phase: 'sending', talking: true, asked: 1 })
      expect(effects).toEqual([{ type: 'send', text: 'Who is Mr Darcy?' }])
    })

    it('stops and sends on a press, as a single question does', () => {
      const { turn, effects } = run(opened, press())
      expect(turn).toMatchObject({ phase: 'listening', stopping: true, talking: true })
      expect(effects).toEqual([{ type: 'stop-listening' }])
    })

    it.each([
      ['no-speech', { type: 'recognition-error', code: 'no-speech' }],
      ['an empty result', { type: 'final', text: '  ' }],
    ] as [string, VoiceEvent][])('is ended by silence, and the book carries on: %s', (_, event) => {
      expect(run(opened, event)).toEqual({ turn: IDLE, effects: [carryOn] })
    })

    it.each([
      ['any other error', { type: 'recognition-error', code: 'network' }, 'network'],
      ['a question that is too long', { type: 'final', text: 'a'.repeat(2_001) }, 'too-long'],
    ] as [string, VoiceEvent, string][])(
      'is ended by %s, which says why and leaves the book paused',
      (_, event, error) => {
        expect(run(opened, event)).toEqual({ turn: { ...IDLE, phase: 'error', error }, effects: [] })
      },
    )

    it('is ended when the browser itself aborts, leaving the book paused', () => {
      expect(run(opened, { type: 'recognition-error', code: 'aborted' })).toEqual({
        turn: IDLE,
        effects: [{ type: 'ended' }],
      })
    })
  })

  describe('once the answer is over', () => {
    it('opens the microphone again, with the tone and no press', () => {
      const ended = run(answered, done, { type: 'speech-idle' })
      expect(ended.turn).toMatchObject({ phase: 'listening', talking: true, asked: 1 })
      expect(ended.effects).toEqual([cue])
      const drained = run(answered, { type: 'speech-idle' })
      expect(drained.turn.phase).toBe('speaking')
      expect(run(drained.turn, done)).toEqual({ turn: ended.turn, effects: [cue] })
      expect(run(waiting, done)).toEqual({ turn: ended.turn, effects: [cue] })
    })

    it('listens online again where the conversation does', () => {
      const online = run(asked, { type: 'consent' }, asking, said, done, { type: 'speech-idle' })
      expect(online.effects.at(-1)).toEqual({ type: 'cue-listen', local: false })
    })

    it('stays a conversation through all the sentences of an answer', () => {
      const more = run(answered, { type: 'answer-text', utterances: ['Two.'], speak: true }).turn
      expect(more).toMatchObject({ talking: true, asked: 1 })
      const rest = run(more, { type: 'answer-end', outcome: 'done', utterances: ['Three.'], speak: true })
      expect(rest.turn).toMatchObject({ phase: 'speaking', talking: true, asked: 1 })
      const whole = run(waiting, { type: 'answer-end', outcome: 'done', utterances: ['All.'], speak: true })
      expect(whole.turn).toMatchObject({ phase: 'speaking', talking: true, asked: 1 })
    })
  })

  describe('interrupting by hand', () => {
    const both = ['stop-answer', 'stop-speaking', 'hush', 'cue-listen']

    it('stops the answer and the speech and listens, whichever control is pressed', () => {
      const pressed = run(answered, press())
      expect(pressed.turn).toMatchObject({ phase: 'listening', talking: true, asked: 1 })
      expect(types(pressed.effects)).toEqual(both)
      const silenced = run(answered, { type: 'stop-speaking' })
      expect(silenced.turn).toEqual(pressed.turn)
      expect(types(silenced.effects)).toEqual(both)
      const stopped = run(answered, { type: 'answer-end', outcome: 'stopped', utterances: [], speak: true })
      expect(stopped.turn).toEqual(pressed.turn)
      expect(types(stopped.effects)).toEqual(['stop-speaking', 'hush', 'cue-listen'])
    })

    it('works while the answer is still on its way', () => {
      expect(types(run(waiting, press()).effects)).toEqual(['stop-answer', 'hush', 'cue-listen'])
      const stopped = run(waiting, { type: 'answer-end', outcome: 'stopped', utterances: [], speak: true })
      expect(types(stopped.effects)).toEqual(['hush', 'cue-listen'])
      expect(stopped.turn.phase).toBe('listening')
    })

    it('listens as the conversation does, whatever the browser offers now', () => {
      const online = run(offered, { type: 'use-online', consented: true }, asking, said).turn
      expect(run(online, press('downloadable')).effects.at(-1)).toEqual({ type: 'cue-listen', local: false })
    })
  })

  describe('interrupting by talking', () => {
    const spoke: VoiceEvent = { type: 'reader-spoke', text: '  wait  who is ' }

    it('stops the answer and the speech, and listens on with the words already heard, with no tone', () => {
      const { turn, effects } = run(answered, spoke)
      expect(turn).toMatchObject({ phase: 'listening', talking: true, asked: 1, heard: 'wait who is' })
      expect(effects).toEqual([{ type: 'stop-answer' }, { type: 'stop-speaking' }])
      const sent = run(turn, { type: 'final', text: 'wait who is she' })
      expect(sent.turn).toMatchObject({ phase: 'sending', asked: 2 })
    })

    it('is nothing outside a conversation’s answer, and during the last one', () => {
      for (const turn of [speaking, opened, waiting, nth(answered, MAX_QUESTIONS)])
        expect(run(turn, spoke)).toEqual({ turn, effects: [] })
    })
  })

  describe('failing', () => {
    it('ends when Ask fails, saying what was complete, with no carrying on', () => {
      const failed: VoiceEvent = { type: 'answer-end', outcome: 'failed', utterances: [], speak: true }
      expect(run(waiting, failed)).toEqual({ turn: IDLE, effects: [] })
      const partly = run(answered, failed)
      expect(partly).toEqual({ turn: { ...IDLE, phase: 'speaking' }, effects: [] })
      expect(run(partly.turn, { type: 'speech-idle' })).toEqual({ turn: IDLE, effects: [] })
    })

    it('ends when the voice fails', () => {
      expect(run(answered, { type: 'speech-failed' })).toEqual({
        turn: { ...IDLE, phase: 'error', error: 'voice-failed' },
        effects: [],
      })
    })
  })

  describe('the limit', () => {
    const limit = { type: 'carry-on', limit: true }

    it('is 20 questions: the book carries on after the last answer, heard out or interrupted', () => {
      expect(MAX_QUESTIONS).toBe(20)
      const last = nth(answered, MAX_QUESTIONS)
      expect(run(last, done, { type: 'speech-idle' })).toEqual({ turn: IDLE, effects: [limit] })
      const stops = [{ type: 'stop-answer' }, { type: 'stop-speaking' }]
      expect(run(last, press())).toEqual({ turn: IDLE, effects: [...stops, limit] })
      expect(run(last, { type: 'stop-speaking' })).toEqual({ turn: IDLE, effects: [...stops, limit] })
      expect(run(nth(waiting, MAX_QUESTIONS), done)).toEqual({ turn: IDLE, effects: [limit] })
    })

    it('leaves the question before it alone', () => {
      expect(run(nth(answered, MAX_QUESTIONS - 1), press()).turn).toMatchObject({ phase: 'listening', asked: 19 })
    })
  })

  describe('ending', () => {
    const leaving: Record<string, string[]> = { listening: ['abort-listening'], speaking: ['stop-speaking'] }

    it.each(TALKING)('the reader ends it from %s, and the book carries on', (phase, turn) => {
      const ended = run(turn, { type: 'end', reason: 'reader' })
      expect(ended.turn).toEqual(IDLE)
      expect(types(ended.effects)).toEqual([...(leaving[phase] ?? []), 'carry-on'])
      expect(run(turn, { type: 'end', reason: 'reader' }).effects.at(-1)).toEqual(carryOn)
    })

    it('Cancel while it listens ends it as the reader does', () => {
      expect(types(run(opened, { type: 'cancel' }).effects)).toEqual(['abort-listening', 'carry-on'])
    })

    it.each(TALKING)('the book starting ends it from %s, with nothing to carry on', (phase, turn) => {
      const ended = run(turn, { type: 'end', reason: 'book' })
      expect(ended.turn).toEqual(IDLE)
      expect(types(ended.effects)).toEqual([...(leaving[phase] ?? []), 'ended'])
    })

    it('the book taking the speaker from an answer ends it', () => {
      expect(run(answered, { type: 'speech-interrupted' })).toEqual({ turn: IDLE, effects: [{ type: 'ended' }] })
    })

    it('a hidden page ends it: the microphone closes, and an answer under way is read to its end', () => {
      const hidden: VoiceEvent = { type: 'end', reason: 'hidden' }
      expect(run(opened, hidden)).toEqual({ turn: IDLE, effects: [{ type: 'abort-listening' }, { type: 'ended' }] })
      expect(run(waiting, hidden)).toEqual({ turn: { ...IDLE, phase: 'sending' }, effects: [{ type: 'ended' }] })
      const reading = run(answered, hidden)
      expect(reading).toEqual({
        turn: { ...IDLE, phase: 'speaking', streaming: true },
        effects: [{ type: 'ended' }],
      })
      expect(run(reading.turn, done, { type: 'speech-idle' })).toEqual({ turn: IDLE, effects: [] })
    })

    it('is nothing when none is on', () => {
      for (const reason of ['reader', 'hidden', 'book'] as const)
        for (const turn of Object.values(EVERY))
          expect(run(turn, { type: 'end', reason })).toEqual({ turn, effects: [] })
    })

    it('another question, New, Clear, another book or leaving the panel ends it, without the book', () => {
      expect(run(opened, { type: 'typed-send' })).toEqual({ turn: IDLE, effects: [{ type: 'abort-listening' }] })
      expect(run(answered, { type: 'typed-send' })).toEqual({ turn: IDLE, effects: [{ type: 'stop-speaking' }] })
      for (const [phase, turn] of TALKING) {
        const { turn: next, effects } = run(turn, { type: 'reset' })
        expect(next).toEqual(IDLE)
        expect(types(effects)).toEqual(leaving[phase] ?? [])
      }
    })

    it('Listen on an answer ends it and reads that one', () => {
      const { turn, effects } = run(opened, { type: 'listen-answer', index: 1, utterances: ['One.'] })
      expect(turn).toEqual({ ...IDLE, phase: 'speaking', listen: 1 })
      expect(types(effects)).toEqual(['abort-listening', 'hush', 'say'])
      for (const during of [waiting, answered])
        expect(run(during, { type: 'listen-answer', index: 1, utterances: [] }).turn.talking).toBe(false)
    })
  })
})

describe('statusOf', () => {
  it('says listening, sending or reading the answer', () => {
    expect(statusOf(listening)).toBe('listening')
    expect(statusOf(sending)).toBe('sending')
    expect(statusOf(speaking)).toBe('speaking')
    expect(statusOf(IDLE)).toBeNull()
    expect(statusOf(EVERY.offer)).toBeNull()
  })
})
