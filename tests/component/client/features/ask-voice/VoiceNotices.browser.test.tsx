import '~/client/styles/app.css'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { AskVoice } from '~/client/features/ask-voice/use-ask-voice'
import { VoiceNotices } from '~/client/features/ask-voice/VoiceNotices'
import { voiceAt } from '../../../../support/client/ask-voice'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { useForcedColors } from '../../../../support/client/forced-colors'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

/**
 * Each notice Ask's voice shows above the question box: the offer to download recognition, and after it failed, the
 * download, the note before online recognition, an error, recognition ready, the note about an online voice, and the
 * status while listening, sending and speaking. The book's language is accented, as data.
 */
const STATES: [string, AskVoice][] = [
  ['the offer to download recognition', voiceAt({ phase: 'offer' })],
  ['the offer, after a download failed', voiceAt({ phase: 'offer', failed: true })],
  ['downloading', voiceAt({ phase: 'downloading' })],
  ['the note before online recognition', voiceAt({ phase: 'consent' })],
  ['the note, from a browser of unknown make', voiceAt({ phase: 'consent' }, { vendor: null })],
  ['an error', voiceAt({ phase: 'error', error: 'not-allowed' })],
  ['a question too long', voiceAt({ phase: 'error', error: 'too-long' })],
  ['the book’s language not recognised', voiceAt({ phase: 'error', error: 'language-not-supported' })],
  ['recognition ready, with the online voice note', voiceAt({ ready: true }, { elevenLabsNote: true })],
  ['listening', voiceAt({ phase: 'listening' })],
  ['sending', voiceAt({ phase: 'sending' })],
  ['speaking', voiceAt({ phase: 'speaking' })],
  ['the note before online recognition, in a conversation', voiceAt({ phase: 'consent', talking: true })],
  [
    'online recognition refused by Apple',
    voiceAt({ phase: 'error', error: 'service-not-allowed' }, { vendor: 'Apple' }),
  ],
  ['online recognition refused by Google', voiceAt({ phase: 'error', error: 'service-not-allowed' })],
  ['a conversation listening', voiceAt({ phase: 'listening', talking: true }, { micOpen: true })],
  ['a conversation thinking', voiceAt({ phase: 'sending', talking: true })],
  ['a conversation answering, the microphone on', voiceAt({ phase: 'speaking', talking: true }, { micOpen: true })],
  ['a conversation answering, the microphone off', voiceAt({ phase: 'speaking', talking: true })],
  ['a conversation ended', voiceAt({}, { ended: 'ended' })],
  ['a conversation ended, the book playing on', voiceAt({}, { ended: 'carried-on' })],
  ['a conversation ended after 20 questions', voiceAt({}, { ended: 'limit' })],
]

const show = (voice: AskVoice, locale: TestLocale) => mount(<VoiceNotices voice={voice} />, { locale })

describe('the voice notices’ text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', (_state, voice) => {
    show(voice, 'en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', (_state, voice) => {
    show(voice, 'en-XA')
    expect(untranslatedWords(visibleText(document.body), ['Folio', 'Google'])).toEqual([])
  })
})

/** A start button and the notices, as the panel has them: the button goes while talking, and comes back after. */
function Talk() {
  const [talking, setTalking] = useState(false)
  const voice = voiceAt(
    { phase: talking ? 'listening' : 'idle', talking },
    { end: () => setTalking(false), ended: talking ? null : 'ended' },
  )
  return (
    <>
      {!talking && (
        <button type="button" data-testid="ask-conversation" onClick={() => setTalking(true)}>
          Talk with the book
        </button>
      )}
      <VoiceNotices voice={voice} />
    </>
  )
}

describe('the conversation bar', () => {
  const bar = page.getByTestId('ask-conversation-bar')
  const end = page.getByRole('button', { name: 'End conversation' })
  const live = page.getByTestId('ask-conversation-status')

  it('says what is going on, and whether the microphone is on, in words', async () => {
    const on = mount(<VoiceNotices voice={voiceAt({ phase: 'speaking', talking: true }, { micOpen: true })} />)
    await expect.element(bar.getByText('Answering. The microphone is on: talk to interrupt.')).toBeVisible()
    await expect.element(bar.getByRole('img', { name: 'Microphone on' })).toBeInTheDocument()
    on.unmount()
    mount(<VoiceNotices voice={voiceAt({ phase: 'speaking', talking: true })} />)
    await expect.element(bar.getByText('Answering. The microphone is off: press it to interrupt.')).toBeVisible()
    await expect.element(bar.getByRole('img', { name: 'Microphone off' })).toBeInTheDocument()
  })

  it('isn’t a live region, which would talk over the answer or into the microphone', async () => {
    mount(<VoiceNotices voice={voiceAt({ phase: 'listening', talking: true }, { micOpen: true })} />)
    await expect.element(bar).toBeVisible()
    expect(bar.element().closest('[aria-live],[role="status"],[role="alert"]')).toBeNull()
    await expect.element(page.getByTestId('ask-voice-status')).toHaveTextContent('')
  })

  it('keeps Stop speaking while it answers', async () => {
    mount(<VoiceNotices voice={voiceAt({ phase: 'speaking', talking: true })} />)
    await expect.element(page.getByRole('button', { name: 'Stop speaking' })).toBeVisible()
    await expect.element(page.getByTestId('ask-voice-status')).toHaveTextContent('')
  })

  it('isn’t shown while the download is offered or online recognition is asked about', () => {
    for (const phase of ['offer', 'downloading', 'consent'] as const)
      mount(<VoiceNotices voice={voiceAt({ phase, talking: true })} />)
    expect(bar.elements()).toEqual([])
  })

  it('ends the conversation by keyboard, from the focus it takes when nothing has it', async () => {
    const endConversation = vi.fn()
    mount(<VoiceNotices voice={voiceAt({ phase: 'listening', talking: true }, { end: endConversation })} />)
    await expect.poll(() => document.activeElement).toBe(end.element())
    await userEvent.keyboard('{Enter}')
    expect(endConversation).toHaveBeenCalledExactlyOnceWith('reader')
    await expectNoAxeViolations(document.body)
  })

  it('tells a screen reader only that it started, how to end it, and how it ended', async () => {
    mount(<VoiceNotices voice={voiceAt({ phase: 'sending', talking: true })} />)
    await expect.element(live).toHaveTextContent('Conversation started. Press Escape to end it.')
    expect(live.element().getAttribute('role')).toBe('status')
    mount(<VoiceNotices voice={voiceAt({}, { ended: 'carried-on' })} />)
    await expect.element(live.nth(1)).toHaveTextContent('Conversation ended. Your book plays on.')
  })

  it.each([
    ['consent', 'Use voice'],
    ['offer', 'Download'],
  ] as const)(
    'starting at the %s card, puts the focus the start button had on it, and says nothing yet',
    async (phase, name) => {
      mount(<VoiceNotices voice={voiceAt({ phase, talking: true })} />)
      await expect.poll(() => document.activeElement).toBe(page.getByRole('button', { name }).element())
      await expect.element(live).toHaveTextContent('')
    },
  )

  it('leaves the focus where the reader put it', async () => {
    const elsewhere = document.createElement('button')
    document.body.append(elsewhere)
    elsewhere.focus()
    mount(<VoiceNotices voice={voiceAt({ phase: 'listening', talking: true })} />)
    await expect.element(end).toBeVisible()
    expect(document.activeElement).toBe(elsewhere)
    elsewhere.remove()
  })

  it('keeps its edge and its button’s in forced colours', async () => {
    mount(<VoiceNotices voice={voiceAt({ phase: 'listening', talking: true })} />)
    await useForcedColors()
    expect(getComputedStyle(bar.element()).borderTopStyle).toBe('solid')
    expect(getComputedStyle(end.element()).borderTopStyle).toBe('solid')
  })

  it('takes the focus the start button had, and gives it back at the end', async () => {
    mount(<Talk />)
    const start = page.getByTestId('ask-conversation')
    await start.click()
    await expect.poll(() => document.activeElement).toBe(end.element())
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => document.activeElement).toBe(start.element())
  })
})
