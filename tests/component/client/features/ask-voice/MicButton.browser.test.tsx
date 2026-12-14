import '~/client/styles/app.css'
import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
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
  ['listening', voiceAt({ phase: 'listening' }), false],
  ['its settings, recognised online', voiceAt({}, { mode: 'online' }), true],
  ['its settings, recognised on the device', voiceAt({}, { mode: 'local', online: false }), true],
]

async function show(voice: AskVoice, menu: boolean, locale: TestLocale) {
  mount(<MicButton voice={voice} />, { locale })
  if (menu) await openMenu()
}

describe('the microphone’s settings', () => {
  it('has no accessibility problems with the settings open', async () => {
    mount(<MicButton voice={voiceAt({}, { mode: 'local' })} />)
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
