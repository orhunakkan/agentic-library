import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { MicButton } from '~/client/features/ask-voice/MicButton'
import type { AskVoice } from '~/client/features/ask-voice/use-ask-voice'
import { voiceAt } from '../../../../support/client/ask-voice'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

/** Opens the voice settings beside the microphone. */
async function openMenu() {
  await page.getByTestId('ask-voice-menu').click()
  await expect.element(page.getByRole('dialog')).toBeVisible()
}

/** The microphone idle and listening, and its settings with online recognition and with recognition on the device. */
const STATES: [string, AskVoice, boolean][] = [
  ['idle', voiceAt({}), false],
  ['idle, where a conversation can start', voiceAt({}, { canConverse: true }), false],
  ['listening', voiceAt({ phase: 'listening' }), false],
  ['answering in a conversation', voiceAt({ phase: 'speaking', talking: true }, { canConverse: true }), false],
  ['its settings, recognised online', voiceAt({}, { mode: 'online' }), true],
  ['its settings, recognised on the device', voiceAt({}, { mode: 'local', online: false }), true],
  ['its settings, without interrupting by talking', voiceAt({}, { mode: 'local', interrupt: false }), true],
]

async function show(voice: AskVoice, menu: boolean, locale: TestLocale) {
  mount(<MicButton voice={voice} busy={false} />, { locale })
  if (menu) await openMenu()
}

describe('the microphone’s settings', () => {
  it('has no accessibility problems with the settings open', async () => {
    mount(<MicButton voice={voiceAt({}, { mode: 'local' })} busy={false} />)
    await openMenu()
    /** The settings fade in from transparent, so axe would read their colours part-way through the fade. */
    await expect.poll(() => getComputedStyle(page.getByRole('dialog').element()).opacity).toBe('1')
    await expectNoAxeViolations(document.body)
  })
})

describe('the microphone’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_state, voice, menu) => {
    await show(voice, menu, 'en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, voice, menu) => {
    await show(voice, menu, 'en-XA')
    expect(untranslatedWords(visibleText(document.body), ['Google'])).toEqual([])
  })
})

describe('talking with the book', () => {
  const start = page.getByRole('button', { name: 'Talk with the book' })

  it('starts a conversation by keyboard, where the browser can hear and speak', async () => {
    const converse = vi.fn()
    mount(<MicButton voice={voiceAt({}, { canConverse: true, converse })} busy={false} />)
    await expect.element(start).toBeVisible()
    await userEvent.tab()
    expect(document.activeElement).toBe(start.element())
    await userEvent.keyboard('{Enter}')
    expect(converse).toHaveBeenCalledOnce()
    await expectNoAxeViolations(document.body)
  })

  it('isn’t offered where the browser can’t, or while a conversation is on', async () => {
    mount(<MicButton voice={voiceAt({}, { canConverse: false })} busy={false} />)
    mount(<MicButton voice={voiceAt({ phase: 'listening', talking: true }, { canConverse: true })} busy={false} />)
    await expect.element(page.getByTestId('ask-voice').first()).toBeVisible()
    expect(page.getByTestId('ask-conversation').elements()).toEqual([])
  })

  it('waits while Ask answers', async () => {
    mount(<MicButton voice={voiceAt({}, { canConverse: true })} busy />)
    await expect.element(start).toBeDisabled()
  })

  it('names the microphone for interrupting while an answer comes, and leaves Cancel to End conversation', async () => {
    mount(<MicButton voice={voiceAt({ phase: 'sending', talking: true })} busy />)
    await expect.element(page.getByRole('button', { name: 'Interrupt and ask' })).toBeEnabled()
    mount(<MicButton voice={voiceAt({ phase: 'listening', talking: true })} busy={false} />)
    await expect.element(page.getByRole('button', { name: 'Stop and send' })).toBeVisible()
    expect(page.getByTestId('ask-voice-cancel').elements()).toEqual([])
  })
})

describe('interrupting by talking', () => {
  const setting = page.getByRole('switch', { name: 'Interrupt by talking' })

  it('is offered where speech is recognised on the device, and turned off and on there', async () => {
    const setInterrupt = vi.fn()
    mount(<MicButton voice={voiceAt({}, { mode: 'local', interrupt: true, setInterrupt })} busy={false} />)
    await openMenu()
    await expect.element(setting).toBeChecked()
    await expect
      .element(page.getByText('Turn this off if a screen reader or other sound in the room keeps interrupting.'))
      .toBeVisible()
    await setting.click()
    expect(setInterrupt).toHaveBeenCalledOnce()
    expect(setInterrupt.mock.calls[0]?.[0]).toBe(false)
  })

  it('isn’t offered online', async () => {
    mount(<MicButton voice={voiceAt({}, { mode: 'online' })} busy={false} />)
    await openMenu()
    expect(setting.elements()).toEqual([])
  })
})
