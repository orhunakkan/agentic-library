import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { LOCAL_NOTE } from '~/client/features/read-aloud/messages'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, testI18n, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import {
  deviceVoice,
  type FakeSpeech,
  fakeSpeech,
  mountReadAloud,
  openSheet,
  openSheetIn,
  readAloudSheet as sheet,
} from '../../../../support/client/read-aloud'

/**
 * Real speech can't run in a test: audio, the Folio voice's Piper WASM and the browser's `speechSynthesis`. This is
 * the module that hands the player the browser's speakers and voices, so it alone is faked, with speakers that
 * record what they're asked to say. The player, the read-aloud controller and the components are the app's own.
 */
const speech = vi.hoisted(() => ({ current: null as FakeSpeech | null }))
vi.mock('~/client/features/read-aloud/browser-read-aloud', () => ({
  browserReadAloud: () => () => speech.current?.parts ?? null,
}))
/** The listening bookmarks load from a server function, which imports TanStack Start; signed out, none is called. */
vi.mock('~/server/account-functions', () => ({ getAudioBookmarks: vi.fn() }))

const SAMANTHA = deviceVoice('Samantha', 'en-US')
const DANIEL = deviceVoice('Daniel', 'en-GB')
const ARIA = deviceVoice('Microsoft Aria Online (Natural)', 'en-US', { localService: false })

beforeEach(() => {
  localStorage.clear()
  speech.current = fakeSpeech({ voices: [SAMANTHA, DANIEL] })
})

/**
 * A voice's name is followed by its details in its item, and the Voice button by the voice reading. The app's CSS puts
 * each on a line or in a box of its own, so a screen reader hears them apart; without it, which these tests don't
 * load, the browser runs them together, so these match a name by how it starts.
 */
const startsWith = (name: string) => new RegExp(`^${name.replace(/[()]/g, '\\$&')}`)
const voiceButton = sheet.getByRole('button', { name: /^Voice/ })
const voiceReading = sheet.getByTestId('voice-current')
const menu = page.getByRole('menu', { name: 'Voice' })
const option = (name: string) => menu.getByRole('menuitemradio', { name: startsWith(name) })
const download = (name: string) => menu.getByRole('menuitem', { name: startsWith(name) })

async function openMenu() {
  await voiceButton.click()
  await expect.element(menu).toBeVisible()
}

describe('VoiceMenu', () => {
  it('names the voice reading, and lists the device’s voices with where they’re from', async () => {
    speech.current = fakeSpeech({ voices: [SAMANTHA, DANIEL, ARIA] })
    await mountReadAloud()
    await openSheet()
    /** The voice reading is plain text in the Voice button. */
    /** Read aloud picks a natural online voice first where the device has one. */
    await expect.element(voiceReading).toHaveTextContent('Microsoft Aria Online (Natural)')
    await openMenu()
    await expect.element(menu.getByText('On this device')).toBeVisible()
    await expect.element(option('Microsoft Aria Online (Natural)')).toHaveAttribute('aria-checked', 'true')
    await expect.element(option('Daniel')).toHaveAttribute('aria-checked', 'false')
    /** Each voice's details are plain text inside its item. */
    await expect.element(option('Daniel').getByText('United Kingdom')).toBeVisible()
    await expect
      .element(
        option('Microsoft Aria Online (Natural)').getByText(
          'United States · Online: the text is sent to Microsoft to be spoken',
        ),
      )
      .toBeVisible()
  })

  it('reads on in the voice the reader chooses, and remembers it', async () => {
    await mountReadAloud()
    await openSheet()
    await vi.waitFor(() => expect(speech.current?.lastVoice()).toBe('Samantha'))
    await openMenu()
    await option('Daniel').click()
    await expect.element(menu).not.toBeInTheDocument()
    await expect.element(voiceReading).toHaveTextContent('Daniel')
    await vi.waitFor(() => expect(speech.current?.lastVoice()).toBe('Daniel'))
    await openMenu()
    await expect.element(option('Daniel')).toHaveAttribute('aria-checked', 'true')
  })

  it('offers the browser’s default voice when the device lists none', async () => {
    speech.current = fakeSpeech({ voices: [] })
    await mountReadAloud()
    await openSheet()
    await expect.element(voiceButton).toHaveAccessibleName('Voice')
    await expect.element(voiceReading).not.toBeInTheDocument()
    await openMenu()
    /** With no voices listed there is nothing to choose, only a line saying what will read. */
    await expect.element(menu.getByText('The browser’s default voice')).toBeVisible()
    await expect.element(menu.getByRole('menuitemradio')).not.toBeInTheDocument()
  })

  it('offers the Folio voices to download, where the device can run them', async () => {
    speech.current = fakeSpeech({ voices: [SAMANTHA], folio: true })
    await mountReadAloud()
    await openSheet()
    await openMenu()
    await expect.element(menu.getByText('Folio voice', { exact: true })).toBeVisible()
    await expect.element(menu.getByText(startsWith(testI18n('en')._(LOCAL_NOTE)))).toBeVisible()
    await expect.element(menu.getByRole('menuitem', { name: 'Credits' })).toBeVisible()
    const cori = download('Cori')
    await expect.element(cori.getByText(/^Download · About \d+ MB$/)).toBeVisible()
    for (const name of ['Heart', 'Michael', 'Emma', 'George']) {
      const item = download(name)
      await expect.element(item.getByText(/^Download · About \d+ MB$/)).toBeVisible()
      await expect.element(item.getByText('Kokoro · larger download, for faster devices')).toBeVisible()
    }
    await cori.click()
    expect(speech.current?.downloads.map((d) => d.id)).toEqual(['en_GB-cori-medium'])
  })

  it('links a signed-in reader to the Pronunciation page', async () => {
    await mountReadAloud(undefined, { viewer: { username: 'ada' } })
    await openSheet()
    await openMenu()
    await expect
      .element(menu.getByRole('menuitem', { name: 'Pronunciation' }))
      .toHaveAttribute('href', '/account/pronunciation')
  })

  it('has no link to it for a signed-out reader', async () => {
    await mountReadAloud(undefined, { viewer: null })
    await openSheet()
    await openMenu()
    await expect.element(menu.getByRole('menuitem', { name: 'Pronunciation' })).not.toBeInTheDocument()
  })

  it('says a Folio voice can’t be downloaded offline', async () => {
    speech.current = fakeSpeech({ voices: [SAMANTHA], folio: true })
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await mountReadAloud()
    await openSheet()
    await openMenu()
    const cori = download('Cori')
    await expect.element(cori).toHaveAttribute('aria-disabled', 'true')
    await expect.element(cori.getByText('Connect to the internet to download it.')).toBeVisible()
  })

  it('reads with a downloaded Folio voice, and offers to remove the Folio voices', async () => {
    speech.current = fakeSpeech({ voices: [SAMANTHA], folio: true, downloaded: ['en_GB-cori-medium'] })
    await mountReadAloud()
    await openSheet()
    await openMenu()
    const cori = option('Cori')
    await expect.element(cori.getByText(/On this device$/)).toBeVisible()
    await cori.click()
    await expect.element(voiceReading).toHaveTextContent('Cori')
    await openMenu()
    const remove = menu.getByRole('menuitem', { name: /^Remove Folio voices from this device/ })
    await remove.click()
    await vi.waitFor(() => expect(speech.current?.voiceStore.remove).toHaveBeenCalledOnce())
  })

  it('lists OpenAI’s voices and the endpoint’s in groups of their own, saying where the text goes', async () => {
    speech.current = fakeSpeech({
      voices: [SAMANTHA],
      keys: {
        state: 'ready',
        openai: ['alloy', 'marin'],
        endpoint: { host: 'kokoro.example:8880', voices: ['af_heart'] },
      },
    })
    await mountReadAloud()
    await openSheet()
    await openMenu()
    const openai = menu.getByTestId('voice-group-openai')
    await expect.element(openai.getByText('OpenAI', { exact: true })).toBeVisible()
    await expect.element(openai.getByRole('menuitemradio', { name: startsWith('Alloy') })).toBeVisible()
    await expect.element(openai.getByRole('menuitemradio', { name: startsWith('Marin') })).toBeVisible()
    await expect.element(openai.getByText('Online: sent to OpenAI on your key, and billed by OpenAI')).toBeVisible()
    const endpoint = menu.getByTestId('voice-group-endpoint')
    await expect.element(endpoint.getByText('Your endpoint', { exact: true })).toBeVisible()
    await expect.element(endpoint.getByText('Online: sent to kokoro.example:8880')).toBeVisible()
    await expect
      .element(endpoint.getByRole('menuitemradio', { name: startsWith('af_heart') }))
      .toHaveAttribute('data-key', 'endpoint:af_heart')
  })

  it('reads on in an endpoint voice once the reader picks it', async () => {
    speech.current = fakeSpeech({
      voices: [SAMANTHA],
      keys: { state: 'ready', openai: null, endpoint: { host: 'kokoro.example', voices: ['af_heart'] } },
    })
    await mountReadAloud()
    await openSheet()
    await vi.waitFor(() => expect(speech.current?.lastVoice()).toBe('Samantha'))
    await openMenu()
    await option('af_heart').click()
    await vi.waitFor(() => expect(speech.current?.lastVoice()).toBe('af_heart'))
    await expect.element(voiceReading).toHaveTextContent('af_heart')
    expect(JSON.parse(localStorage.getItem('read-aloud-voice') ?? '{}')).toEqual({ en: 'endpoint:af_heart' })
  })

  it('has no accessibility problems with the menu open, offering every group of voices', async () => {
    speech.current = fakeSpeech({
      voices: [SAMANTHA, DANIEL, ARIA],
      folio: true,
      downloaded: ['en_GB-cori-medium'],
      keys: {
        state: 'ready',
        openai: ['alloy', 'marin'],
        endpoint: { host: 'kokoro.example:8880', voices: ['af_heart'] },
      },
    })
    await mountReadAloud()
    await openSheet()
    await openMenu()
    await expect.element(menu.getByTestId('voice-group-endpoint')).toBeVisible()
    await expectNoAxeViolations(document.body)
  })

  it('shows neither group when the reader has no OpenAI key and no speech model', async () => {
    speech.current = fakeSpeech({ voices: [SAMANTHA], keys: { state: 'ready', openai: null, endpoint: null } })
    await mountReadAloud()
    await openSheet()
    await openMenu()
    await expect.element(option('Samantha')).toBeVisible()
    await expect.element(menu.getByTestId('voice-group-openai')).not.toBeInTheDocument()
    await expect.element(menu.getByTestId('voice-group-endpoint')).not.toBeInTheDocument()
  })
})

/** The device's voices, accented as data is: one from the United States, one British, one online from Microsoft. */
const ACCENTED_VOICES = [
  deviceVoice('Śàḿàńţĥà', 'en-US'),
  deviceVoice('Đàńĩéĺ', 'en-GB'),
  deviceVoice('Ḿĩćŕőśőƒţ Àŕĩà', 'en-US', { localService: false, voiceURI: 'Microsoft Aria' }),
]

/**
 * Words in the menu that aren't its own: the Folio voices' names, as their makers named them; Folio, ElevenLabs,
 * OpenAI and Microsoft, which are names; "about", in the price of an hour of ElevenLabs, which the API keys page
 * shares and translates; and region names, which Intl writes in the page's language but, having no data for the
 * pseudo-locale, writes in English there. Without the app's CSS, which puts a voice's details on a line of their own,
 * Cori's name runs into its region.
 */
const NOT_THE_MENUS = [
  ...['Folio', 'Kokoro', 'ElevenLabs', 'OpenAI', 'Microsoft'],
  ...['LJSpeech', 'Mike', 'Cori', 'Alba', 'Heart', 'Michael', 'Emma', 'George'],
  ...['United', 'States', 'Kingdom', 'CoriUnited'],
]

/** A voice from ElevenLabs, as the server lists it, with an accented name, accent and gender, as data. */
const ELEVENLABS_VOICE = { id: 'v1', name: 'Ŕàćĥéĺ', accent: 'àḿéŕĩćàń', gender: 'ƒéḿàĺé', languages: ['en'] }

/** Every state the menu shows, for its text in English and in the pseudo-locale, and how to set up speech for it. */
const TEXT_STATES: [string, () => Parameters<typeof fakeSpeech>[0]][] = [
  ['with the device’s voices, one of them online', () => ({ voices: ACCENTED_VOICES })],
  ['with no voice listed', () => ({ voices: [] })],
  [
    'offering the Folio voices, OpenAI’s and the endpoint’s',
    () => ({
      voices: ACCENTED_VOICES.slice(0, 1),
      folio: true,
      keys: { state: 'ready', openai: ['ḿàŕĩń'], endpoint: { host: 'ķőķőŕő.éxàḿƥĺé', voices: ['àƒ_ĥéàŕţ'] } },
    }),
  ],
  [
    'offering the Folio voices offline',
    () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      return { voices: ACCENTED_VOICES.slice(0, 1), folio: true }
    },
  ],
  [
    'with a Folio voice downloaded',
    () => ({ voices: ACCENTED_VOICES.slice(0, 1), folio: true, downloaded: ['en_GB-cori-medium'] }),
  ],
  ['with no ElevenLabs key', () => ({ voices: ACCENTED_VOICES.slice(0, 1), cloud: { state: 'no_key' } })],
  ['loading the ElevenLabs voices', () => ({ voices: ACCENTED_VOICES.slice(0, 1), cloud: 'loading' })],
  [
    'when the ElevenLabs voices can’t load',
    () => ({ voices: ACCENTED_VOICES.slice(0, 1), cloud: { state: 'unavailable' } }),
  ],
  [
    'when the ElevenLabs key can’t read voices',
    () => ({ voices: ACCENTED_VOICES.slice(0, 1), cloud: { state: 'permission' } }),
  ],
  [
    'with no ElevenLabs voices',
    () => ({ voices: ACCENTED_VOICES.slice(0, 1), cloud: { state: 'ready', voices: [], model: 'eleven_flash_v2_5' } }),
  ],
  [
    'with the ElevenLabs voices',
    () => ({
      voices: ACCENTED_VOICES.slice(0, 1),
      cloud: { state: 'ready', voices: [ELEVENLABS_VOICE], model: 'eleven_flash_v2_5' },
    }),
  ],
]

describe('VoiceMenu’s text', () => {
  async function reach(locale: TestLocale, setUp: (typeof TEXT_STATES)[number][1]) {
    const fake = fakeSpeech({ accented: true, ...setUp() })
    speech.current = fake
    await mountReadAloud('/library/emerson/essays', { locale })
    await openSheetIn(fake)
    await page.getByTestId('voice-menu').click()
    await expect.element(page.getByRole('menu')).toBeVisible()
  }

  /** The Voice button and its menu: the rest of the sheet is SpeechSheet's to check. */
  const menuText = () => [
    ...visibleText(page.getByTestId('voice-menu').element() as HTMLElement),
    ...visibleText(page.getByRole('menu').element() as HTMLElement),
  ]

  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (_state, setUp) => {
    await reach('en', setUp)
    expect(menuText()).toMatchSnapshot()
  })

  it.each(TEXT_STATES)('leaves no English in the pseudo-locale: %s', async (_state, setUp) => {
    await reach('en-XA', setUp)
    expect(untranslatedWords(menuText(), NOT_THE_MENUS)).toEqual([])
  })
})
