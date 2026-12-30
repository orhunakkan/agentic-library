import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { API_KEY_ERRORS, API_KEY_STATUSES, ENDPOINT_ERRORS } from '~/client/features/account/account-messages'
import { Route } from '~/routes/account/api-keys'
import type { AiChoice } from '~/shared/lib/ai-models'
import type { SpeechModelId } from '~/shared/lib/speech-models'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { pageText, shownText } from '../../../support/client/page-text'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'

/** What getApiKeysPage sends: the chosen models, read aloud's usage, and each provider's saved key, if any. */
interface ApiKeysPage {
  model: AiChoice
  speechModel: SpeechModelId
  speechUsage: { characters: number; cost: number }
  readwise: {
    sent: number
    lastSentAt: string | null
    waiting: number
    paused: boolean
    lastError: 'busy' | 'unavailable' | null
    nextAttemptAt: string | null
  } | null
  keys: {
    provider: 'anthropic' | 'openai' | 'gemini' | 'elevenlabs' | 'readwise'
    saved: { last4: string; createdAt: string; lastUsedAt: string | null } | null
  }[]
  /** The reader's own endpoint, if saved, with its key's last four characters, or null when it has none. */
  endpoint: {
    baseUrl: string
    model: string
    contextTokens: number
    speechModel: string | null
    speechVoices: string[]
    keyLast4: string | null
    savedAt: string
  } | null
  /** Whether this server lets endpoints be on private addresses. */
  endpointPrivate: boolean
}

const server = vi.hoisted(() => ({ getApiKeysPage: vi.fn<() => Promise<ApiKeysPage>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/account-actions', () => ({ handleApiKeys: vi.fn() }))

const SIGNED_IN: TestRouteContext = { viewer: { username: 'ada' } }

const NO_KEYS: ApiKeysPage = {
  model: 'claude-opus-5-5',
  speechModel: 'eleven_v4_turbo',
  speechUsage: { characters: 0, cost: 0 },
  readwise: null,
  keys: [
    { provider: 'anthropic', saved: null },
    { provider: 'openai', saved: null },
    { provider: 'gemini', saved: null },
    { provider: 'elevenlabs', saved: null },
    { provider: 'readwise', saved: null },
  ],
  endpoint: null,
  endpointPrivate: false,
}

const SAVED = { last4: 'abcd', createdAt: '2026-03-14T09:30:00Z', lastUsedAt: null }

/** The page with `saved` keys for the providers named, and `rest` of the answer changed. */
function withKeys(
  saved: Partial<
    Record<'anthropic' | 'openai' | 'gemini' | 'elevenlabs' | 'readwise', ApiKeysPage['keys'][number]['saved']>
  >,
  rest: Partial<ApiKeysPage> = {},
): ApiKeysPage {
  return { ...NO_KEYS, ...rest, keys: NO_KEYS.keys.map((k) => ({ ...k, saved: saved[k.provider] ?? null })) }
}

beforeEach(() => {
  server.getApiKeysPage.mockResolvedValue(NO_KEYS)
})

const openPage = (query = '', context: TestRouteContext = SIGNED_IN) =>
  mountRoute(Route, '/account/api-keys', { sourceUrl: null }, { url: `/account/api-keys${query}`, context })

const section = (name: string) => page.getByRole('region', { name, exact: true })
const anthropic = section('Anthropic')
const openai = section('OpenAI')
const gemini = section('Gemini')
const elevenlabs = section('ElevenLabs')
const readwise = section('Readwise')
const modelSection = section('Model for agent features')
const endpointSection = section('Your own endpoint')

describe('the API keys page', () => {
  it('sends a visitor who is signed out to sign in, and back here after', async () => {
    const router = await openPage('', { viewer: null })
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ next: '/account/api-keys' })
    expect(server.getApiKeysPage).not.toHaveBeenCalled()
  })

  it('offers a field for each provider’s key when none is saved', async () => {
    await openPage()
    await expect.element(page.getByRole('heading', { level: 1, name: 'API keys' })).toBeVisible()
    await expect.element(page.getByRole('navigation', { name: 'Account' })).toBeVisible()
    const anthropicKey = anthropic.getByLabelText('Anthropic API key')
    await expect.element(anthropicKey).toHaveAttribute('type', 'password')
    await expect.element(anthropicKey).toHaveAttribute('placeholder', 'sk-ant-…')
    await expect.element(anthropic.getByRole('button', { name: 'Save' })).toBeVisible()
    await expect.element(openai.getByLabelText('OpenAI API key')).toHaveAttribute('placeholder', 'sk-…')
    await expect.element(openai.getByText(/runs Ask the book and Translate/)).toBeVisible()
    await expect.element(gemini.getByLabelText('Gemini API key')).toHaveAttribute('placeholder', 'AQ.…')
    await expect.element(gemini.getByText(/runs Ask the book, Translate, X-Ray/)).toBeVisible()
    await expect.element(elevenlabs.getByLabelText('ElevenLabs API key')).toBeVisible()
    await expect.element(elevenlabs.getByRole('button', { name: 'Save key' })).toBeVisible()
    expect(elevenlabs.getByText(/^Read aloud (used|hasn’t used)/).query()).toBeNull()
    expect(page.getByRole('button', { name: 'Delete' }).query()).toBeNull()
  })

  it('lists the models, with the chosen one checked and a note for each provider with no key', async () => {
    await openPage()
    const opus = modelSection.getByRole('radio', { name: /Claude Opus 5\.5/ })
    await expect.element(opus).toBeChecked()
    await expect.element(opus).toHaveAccessibleDescription(/No Anthropic key saved yet\.$/)
    await expect
      .element(modelSection.getByRole('radio', { name: /GPT-6\.2 Astra/ }))
      .toHaveAccessibleDescription(/No OpenAI key saved yet\.$/)
    await expect
      .element(modelSection.getByRole('radio', { name: /Gemini 4 Carbon/ }))
      .toHaveAccessibleDescription(/No Gemini key saved yet\.$/)
    await expect.element(modelSection.getByRole('radio')).toHaveLength(10)
    await expect.element(modelSection.getByRole('button', { name: 'Save model' })).toBeVisible()
  })

  it('names each model choice by its name and provider alone, and describes it with the rest', async () => {
    server.getApiKeysPage.mockResolvedValue(withKeys({ elevenlabs: SAVED }))
    await openPage()
    const opus = modelSection.getByRole('radio', { name: /Claude Opus 5\.5/ })
    await expect.element(opus).toHaveAccessibleName('Claude Opus 5.5 (default) · Anthropic')
    await expect
      .element(opus)
      .toHaveAccessibleDescription(
        'The most capable. A first question on a long book costs about $1–2, follow-ups a few cents. No Anthropic key saved yet.',
      )
    await expect
      .element(elevenlabs.getByRole('radio', { name: /^Eleven v4(?! Turbo)/ }))
      .toHaveAccessibleName('Eleven v4')
  })

  it('shows a saved key by its last four characters, with when it was saved and used', async () => {
    server.getApiKeysPage.mockResolvedValue(
      withKeys({ anthropic: SAVED, openai: { ...SAVED, last4: 'wxyz', lastUsedAt: '2026-03-15T10:00:00Z' } }),
    )
    await openPage()
    await expect.element(anthropic.getByText('sk-ant-…abcd')).toBeVisible()
    await expect.element(anthropic.getByText(/^Saved .* · not used yet$/)).toBeVisible()
    await expect.element(openai.getByText('sk-…wxyz')).toBeVisible()
    await expect.element(openai.getByText(/· last used 15 Mar 2026/)).toBeVisible()
    await expect.element(anthropic.getByRole('button', { name: 'Delete' })).toBeVisible()
    expect(anthropic.getByLabelText('Anthropic API key').query()).toBeNull()
    await expect
      .element(modelSection.getByRole('radio', { name: /Claude Opus 5\.5/ }))
      .not.toHaveAccessibleDescription(/No Anthropic key/)
  })

  it('opens a field for a new key under Replace', async () => {
    server.getApiKeysPage.mockResolvedValue(withKeys({ anthropic: SAVED }))
    await openPage()
    const field = anthropic.getByLabelText('New Anthropic API key')
    await expect.element(field).not.toBeVisible()
    await userEvent.click(anthropic.getByText('Replace'))
    await expect.element(field).toBeVisible()
  })

  it('shows read aloud’s use of a saved ElevenLabs key, and the voice models', async () => {
    server.getApiKeysPage.mockResolvedValue(
      withKeys({ elevenlabs: SAVED }, { speechModel: 'eleven_v4', speechUsage: { characters: 54_000, cost: 4.32 } }),
    )
    await openPage()
    await expect
      .element(elevenlabs.getByText(/^Read aloud used 54,000 characters/))
      .toHaveTextContent(
        'Read aloud used 54,000 characters on this key in the last 30 days (about $4.32 at Eleven v4’s pay-as-you-go price).',
      )
    await expect.element(elevenlabs.getByRole('radio', { name: /^Eleven v4(?! Turbo)/ })).toBeChecked()
    await expect.element(elevenlabs.getByRole('radio', { name: /^Eleven v4 Turbo/ })).not.toBeChecked()
    await expect.element(elevenlabs.getByRole('button', { name: 'Save voice model' })).toBeVisible()
  })

  it('says read aloud hasn’t used a saved ElevenLabs key', async () => {
    server.getApiKeysPage.mockResolvedValue(withKeys({ elevenlabs: SAVED }))
    await openPage()
    await expect.element(elevenlabs.getByText('Read aloud hasn’t used this key in the last 30 days.')).toBeVisible()
  })

  it('has no accessibility problems with no key saved', async () => {
    await openPage()
    await expect.element(page.getByRole('heading', { level: 1, name: 'API keys' })).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has no accessibility problems with keys, a Readwise token and an endpoint saved', async () => {
    server.getApiKeysPage.mockResolvedValue(
      withKeys(
        { anthropic: SAVED, openai: { ...SAVED, last4: 'wxyz' }, elevenlabs: SAVED, readwise: SAVED },
        {
          speechUsage: { characters: 54_000, cost: 4.32 },
          readwise: {
            sent: 250,
            lastSentAt: '2026-03-15T10:00:00Z',
            waiting: 3,
            paused: false,
            lastError: null,
            nextAttemptAt: null,
          },
          endpoint: {
            baseUrl: 'https://openrouter.ai/api/v1',
            model: 'llama3.3',
            contextTokens: 64000,
            speechModel: null,
            speechVoices: [],
            keyLast4: 'efgh',
            savedAt: '2026-03-14T09:30:00Z',
          },
        },
      ),
    )
    await openPage()
    await expect.element(page.getByRole('heading', { level: 1, name: 'API keys' })).toBeVisible()
    await expect.element(readwise.getByRole('button', { name: 'Send now' })).toBeVisible()
    await expectNoAxeViolations()
  })
})

describe('the OpenAI section', () => {
  it('says the key also reads aloud and transcribes, billed by OpenAI', async () => {
    await openPage()
    await expect
      .element(
        openai.getByText(
          'Your OpenAI key also reads aloud, with OpenAI’s voices, and transcribes an audiobook when you ask for it on the audiobook’s page. OpenAI bills you for both.',
        ),
      )
      .toBeVisible()
  })
})

describe('the endpoint section', () => {
  const ENDPOINT: NonNullable<ApiKeysPage['endpoint']> = {
    baseUrl: 'http://localhost:11434/v1',
    model: 'llama3.3',
    contextTokens: 64000,
    speechModel: null,
    speechVoices: [],
    keyLast4: null,
    savedAt: '2026-03-14T09:30:00Z',
  }

  it('comes after Gemini and before the models, with a field for each setting and no Remove', async () => {
    await openPage()
    const sections = [...document.querySelectorAll('section[id]')].map((s) => s.id)
    expect(sections.slice(0, 5)).toEqual(['anthropic', 'openai', 'gemini', 'compatible', 'model'])
    await expect.element(endpointSection.getByLabelText('Base URL')).toHaveAttribute('type', 'url')
    await expect.element(endpointSection.getByLabelText('Base URL')).toBeRequired()
    await expect.element(endpointSection.getByLabelText('Model name')).toBeRequired()
    const key = endpointSection.getByLabelText('API key (optional)')
    await expect.element(key).toHaveAttribute('type', 'password')
    await expect.element(key).not.toBeRequired()
    const context = endpointSection.getByLabelText('Context size, in tokens')
    await expect.element(context).toHaveValue(32000)
    await expect.element(context).toHaveAttribute('min', '4000')
    await expect.element(context).toHaveAttribute('max', '2000000')
    await expect.element(endpointSection.getByRole('button', { name: 'Save' })).toBeVisible()
    expect(endpointSection.getByRole('button', { name: 'Remove' }).query()).toBeNull()
  })

  it('gives the base URLs of OpenRouter, Ollama, LM Studio and vLLM', async () => {
    await openPage()
    for (const example of [
      'https://openrouter.ai/api/v1',
      'http://localhost:11434/v1',
      'http://localhost:1234/v1',
      'http://localhost:8000/v1',
    ])
      await expect.element(endpointSection.getByText(example, { exact: true })).toBeVisible()
  })

  const HOSTED_LINE =
    'This server can only reach public HTTPS endpoints, so a model on your own computer needs a self-hosted Folio.'

  it('says a hosted server reaches only public HTTPS endpoints', async () => {
    await openPage()
    await expect.element(endpointSection.getByText(HOSTED_LINE)).toBeVisible()
  })

  it('says nothing of it on a server that allows private addresses', async () => {
    server.getApiKeysPage.mockResolvedValue({ ...NO_KEYS, endpointPrivate: true })
    await openPage()
    await expect.element(endpointSection.getByLabelText('Base URL')).toBeVisible()
    expect(endpointSection.getByText(HOSTED_LINE).query()).toBeNull()
  })

  it('shows a saved endpoint, its settings in the form, and Remove', async () => {
    server.getApiKeysPage.mockResolvedValue({ ...NO_KEYS, endpoint: ENDPOINT })
    await openPage()
    await expect
      .element(endpointSection.getByTestId('saved-endpoint'))
      .toHaveTextContent('llama3.3 at http://localhost:11434/v1 · 64,000 tokens · no key')
    await expect.element(endpointSection.getByLabelText('Base URL')).toHaveValue('http://localhost:11434/v1')
    await expect.element(endpointSection.getByLabelText('Model name')).toHaveValue('llama3.3')
    await expect.element(endpointSection.getByLabelText('Context size, in tokens')).toHaveValue(64000)
    await expect.element(endpointSection.getByLabelText('API key (optional)')).toHaveValue('')
    await expect.element(endpointSection.getByRole('button', { name: 'Remove' })).toBeVisible()
    expect(endpointSection.getByRole('checkbox', { name: 'Remove the saved key' }).query()).toBeNull()
  })

  it('shows a saved key by its last four characters', async () => {
    server.getApiKeysPage.mockResolvedValue({ ...NO_KEYS, endpoint: { ...ENDPOINT, keyLast4: 'wxyz' } })
    await openPage()
    await expect
      .element(endpointSection.getByLabelText('API key (optional)'))
      .toHaveAccessibleDescription(
        'Leave it empty to keep the key you saved, or for a server that needs none, such as Ollama.',
      )
    await expect.element(endpointSection.getByRole('checkbox', { name: 'Remove the saved key' })).not.toBeChecked()
    await expect
      .element(endpointSection.getByTestId('saved-endpoint'))
      .toHaveTextContent('llama3.3 at http://localhost:11434/v1 · 64,000 tokens · key …wxyz')
  })

  it('offers the endpoint as a model only once saved', async () => {
    await openPage()
    const none = modelSection.getByRole('radio', { name: /^Your endpoint/ })
    await expect.element(none).toBeDisabled()
    await expect.element(none).toHaveAccessibleDescription(/Save your endpoint above first\.$/)
  })

  it('offers a saved endpoint as a model by its model’s name', async () => {
    server.getApiKeysPage.mockResolvedValue({ ...NO_KEYS, endpoint: ENDPOINT, model: 'compatible' })
    await openPage()
    const saved = modelSection.getByRole('radio', { name: 'Your endpoint: llama3.3' })
    await expect.element(saved).toBeEnabled()
    await expect.element(saved).toBeChecked()
    await expect.element(saved).toHaveAttribute('value', 'compatible')
  })

  it('says what was saved, in its section', async () => {
    server.getApiKeysPage.mockResolvedValue({ ...NO_KEYS, endpoint: ENDPOINT })
    await openPage('?status=endpoint-unlisted&provider=compatible')
    await expect
      .element(endpointSection.getByRole('status').getByText(/^Endpoint saved\. Its list of models/))
      .toBeVisible()
  })

  it('marks the field an error is about, and explains it', async () => {
    await openPage('?error=endpoint-address&provider=compatible')
    const message = 'Folio won’t call that address: it is on a private, local or reserved network.'
    await expect.element(endpointSection.getByRole('alert')).toHaveTextContent(message)
    const url = endpointSection.getByLabelText('Base URL')
    await expect.element(url).toHaveAttribute('aria-invalid', 'true')
    await expect.element(url).toHaveAccessibleDescription(message)
    await expect.element(endpointSection.getByLabelText('Model name')).not.toHaveAttribute('aria-invalid')
  })

  it('has optional fields for read aloud’s speech model and voices, with Kokoro-FastAPI as the example', async () => {
    await openPage()
    const model = endpointSection.getByLabelText('Speech model')
    await expect.element(model).toHaveAttribute('id', 'compatible-speech-model')
    await expect.element(model).toHaveAttribute('name', 'speech_model')
    await expect.element(model).not.toBeRequired()
    await expect.element(model).toHaveAccessibleDescription('Such as kokoro or tts-1.')
    const voices = endpointSection.getByLabelText('Voices')
    await expect.element(voices).toHaveAttribute('id', 'compatible-speech-voices')
    await expect.element(voices).toHaveAttribute('name', 'speech_voices')
    await expect.element(voices).not.toBeRequired()
    await expect
      .element(voices)
      .toHaveAccessibleDescription(
        'Separated by commas, such as af_heart, am_michael. Leave it empty to use the list a Kokoro-FastAPI server gives.',
      )
    await expect
      .element(
        endpointSection.getByText(
          'For read aloud, give the speech model and its voices. Kokoro-FastAPI, for example, is http://localhost:8880/v1 with the model kokoro. A server that only speaks still needs a model in the first field: use its speech model, and keep your chosen model for Ask as it is.',
        ),
      )
      .toBeVisible()
  })

  it('shows the saved speech model and voices in the form and the summary', async () => {
    server.getApiKeysPage.mockResolvedValue({
      ...NO_KEYS,
      endpoint: { ...ENDPOINT, speechModel: 'kokoro', speechVoices: ['af_heart', 'am_michael'] },
    })
    await openPage()
    await expect.element(endpointSection.getByLabelText('Speech model')).toHaveValue('kokoro')
    await expect.element(endpointSection.getByLabelText('Voices')).toHaveValue('af_heart, am_michael')
    await expect
      .element(endpointSection.getByTestId('saved-endpoint'))
      .toHaveTextContent(
        'llama3.3 at http://localhost:11434/v1 · 64,000 tokens · no key · reads aloud with kokoro, 2 voices',
      )
  })

  it('marks the voices field when no voice was named or found', async () => {
    await openPage('?error=endpoint-voices&provider=compatible')
    await expect
      .element(endpointSection.getByRole('alert'))
      .toHaveTextContent('Name at least one voice for read aloud.')
    await expect.element(endpointSection.getByLabelText('Voices')).toHaveAttribute('aria-invalid', 'true')
    await expect.element(endpointSection.getByLabelText('Speech model')).not.toHaveAttribute('aria-invalid')
  })

  it('marks the speech model field for one it can’t take', async () => {
    await openPage('?error=endpoint-speech-model&provider=compatible')
    await expect.element(endpointSection.getByLabelText('Speech model')).toHaveAttribute('aria-invalid', 'true')
  })

  it('marks the key field for a key the endpoint refused', async () => {
    await openPage('?error=rejected&provider=compatible')
    await expect.element(endpointSection.getByRole('alert')).toHaveTextContent('Your endpoint refused this key.')
    await expect.element(endpointSection.getByLabelText('API key (optional)')).toHaveAttribute('aria-invalid', 'true')
    await expect.element(endpointSection.getByLabelText('Base URL')).not.toHaveAttribute('aria-invalid')
  })
})

describe('the Readwise section', () => {
  it('comes after ElevenLabs, says what Folio sends and where the token comes from', async () => {
    await openPage()
    const sections = [...document.querySelectorAll('section[id]')].map((s) => s.id)
    expect(sections.indexOf('readwise')).toBe(sections.indexOf('elevenlabs') + 1)
    const field = readwise.getByLabelText('Readwise access token')
    await expect.element(field).toHaveAttribute('type', 'password')
    await expect
      .element(readwise.getByRole('link', { name: 'readwise.io/access_token' }))
      .toHaveAttribute('href', 'https://readwise.io/access_token')
    await expect
      .element(readwise.getByText(/sends your highlights and their notes to your Readwise account/))
      .toBeVisible()
    await expect.element(readwise.getByText(/Removing the token stops it/)).toBeVisible()
    await expect.element(readwise.getByRole('button', { name: 'Save token' })).toBeVisible()
  })

  it('isn’t offered as a model’s provider', async () => {
    await openPage()
    await expect.element(modelSection.getByText(/Readwise/)).not.toBeInTheDocument()
  })

  it('shows a saved token by its last four characters, with Replace and Delete', async () => {
    server.getApiKeysPage.mockResolvedValue(withKeys({ readwise: SAVED }))
    await openPage()
    await expect.element(readwise.getByText('…abcd')).toBeVisible()
    await expect.element(readwise.getByRole('button', { name: 'Delete' })).toBeVisible()
    await userEvent.click(readwise.getByText('Replace'))
    await expect.element(readwise.getByLabelText('New Readwise access token')).toBeVisible()
  })

  const SYNC = {
    sent: 250,
    lastSentAt: '2026-03-15T10:00:00Z',
    waiting: 3,
    paused: false,
    lastError: null,
    nextAttemptAt: null,
  } as const

  it('says how many highlights went and when, how many wait, and offers Send now', async () => {
    server.getApiKeysPage.mockResolvedValue(withKeys({ readwise: SAVED }, { readwise: SYNC }))
    await openPage()
    const status = readwise.getByTestId('readwise-status')
    await expect
      .element(status.getByText(/^250 highlights sent to Readwise, last 15 Mar 2026, \d\d:\d\d\.$/))
      .toBeVisible()
    await expect.element(status.getByText('3 highlights are waiting to be sent.')).toBeVisible()
    await expect.element(readwise.getByRole('button', { name: 'Send now' })).toBeVisible()
  })

  it('says nothing has gone yet, and nothing about waiting when nothing is', async () => {
    server.getApiKeysPage.mockResolvedValue(
      withKeys({ readwise: SAVED }, { readwise: { ...SYNC, sent: 0, lastSentAt: null, waiting: 0 } }),
    )
    await openPage()
    await expect
      .element(readwise.getByTestId('readwise-status'))
      .toHaveTextContent('No highlights sent to Readwise yet.')
  })

  it('says a refused token stopped sending', async () => {
    server.getApiKeysPage.mockResolvedValue(withKeys({ readwise: SAVED }, { readwise: { ...SYNC, paused: true } }))
    await openPage()
    await expect.element(readwise.getByText('Readwise refused your token. Save a new one.')).toBeVisible()
  })

  it('says when Folio tries again after Readwise was busy or didn’t answer', async () => {
    server.getApiKeysPage.mockResolvedValue(
      withKeys(
        { readwise: SAVED },
        { readwise: { ...SYNC, lastError: 'busy', nextAttemptAt: '2026-03-15T10:05:00Z' } },
      ),
    )
    await openPage()
    await expect
      .element(
        readwise.getByText(
          /^Readwise is busy\. Folio can send again after 15 Mar 2026, \d\d:\d\d, with your next highlight or when you send now\.$/,
        ),
      )
      .toBeVisible()
  })

  it('says Folio tries again with the next highlight once a wait is over', async () => {
    server.getApiKeysPage.mockResolvedValue(
      withKeys({ readwise: SAVED }, { readwise: { ...SYNC, lastError: 'unavailable' } }),
    )
    await openPage()
    await expect
      .element(readwise.getByText(/^Readwise didn’t answer\./))
      .toHaveTextContent('Readwise didn’t answer. Folio will try again with your next highlight, or when you send now.')
  })

  it('shows no status line or Send now without a token', async () => {
    await openPage()
    expect(readwise.getByTestId('readwise-status').query()).toBeNull()
    expect(readwise.getByRole('button', { name: 'Send now' }).query()).toBeNull()
  })

  it('says what Send now did, in the Readwise section', async () => {
    server.getApiKeysPage.mockResolvedValue(withKeys({ readwise: SAVED }, { readwise: SYNC }))
    await openPage('?status=readwise-sent&provider=readwise')
    await expect
      .element(readwise.getByRole('status'))
      .toHaveTextContent('Your waiting highlights were sent to Readwise.')
  })

  it('says why Send now couldn’t send, without marking the token field', async () => {
    server.getApiKeysPage.mockResolvedValue(withKeys({ readwise: SAVED }, { readwise: SYNC }))
    await openPage('?error=readwise-busy&provider=readwise')
    await expect
      .element(readwise.getByRole('alert'))
      .toHaveTextContent('Readwise isn’t taking highlights right now. Folio will try again later.')
    await userEvent.click(readwise.getByText('Replace'))
    await expect.element(readwise.getByLabelText('New Readwise access token')).not.toHaveAttribute('aria-invalid')
  })

  it('explains a token that doesn’t look right, or that Readwise refused', async () => {
    await openPage('?error=shape&provider=readwise')
    await expect
      .element(readwise.getByRole('alert'))
      .toHaveTextContent('That doesn’t look like a Readwise access token. Copy it from readwise.io/access_token.')
    await expect.element(readwise.getByLabelText('Readwise access token')).toHaveAttribute('aria-invalid', 'true')
  })

  it('says Readwise refused a token', async () => {
    await openPage('?error=rejected&provider=readwise')
    await expect
      .element(readwise.getByRole('alert'))
      .toHaveTextContent('Readwise refused this token. Copy a new one from readwise.io/access_token.')
  })
})

describe('the API keys page’s notices', () => {
  it('says a key was saved in its own section', async () => {
    server.getApiKeysPage.mockResolvedValue(withKeys({ openai: SAVED }))
    await openPage('?status=saved&provider=openai')
    await expect.element(openai.getByRole('status')).toHaveTextContent('Key saved.')
    expect(anthropic.getByRole('status').query()).toBeNull()
  })

  it('says the model was saved at the top of the page', async () => {
    await openPage('?status=model-saved')
    await expect.element(page.getByRole('status')).toHaveTextContent('Model saved.')
    expect(anthropic.getByRole('status').query()).toBeNull()
  })

  it('marks the key field and explains a key that was refused, in its section', async () => {
    await openPage('?error=openai&provider=anthropic')
    const alert = anthropic.getByRole('alert')
    await expect.element(alert).toHaveTextContent('That’s an OpenAI key. Paste it in the OpenAI section below.')
    const field = anthropic.getByLabelText('Anthropic API key')
    await expect.element(field).toHaveAttribute('aria-invalid', 'true')
    await expect
      .element(field)
      .toHaveAccessibleDescription('That’s an OpenAI key. Paste it in the OpenAI section below.')
    await expect.element(openai.getByLabelText('OpenAI API key')).not.toHaveAttribute('aria-invalid')
  })

  it('marks the Replace field of a saved key that was refused', async () => {
    server.getApiKeysPage.mockResolvedValue(withKeys({ elevenlabs: SAVED }))
    await openPage('?error=permission&provider=elevenlabs')
    await expect
      .element(elevenlabs.getByRole('alert'))
      .toHaveTextContent('This key can’t read your voices. In ElevenLabs, allow it Voices (read) and Text to Speech.')
    await expect.element(elevenlabs.getByLabelText('New ElevenLabs API key')).toHaveAttribute('aria-invalid', 'true')
  })

  it('shows an error that isn’t about the key without marking the field', async () => {
    await openPage('?error=limit&provider=openai')
    await expect
      .element(openai.getByRole('alert'))
      .toHaveTextContent('Too many key changes in the last hour. Try again later.')
    await expect.element(openai.getByLabelText('OpenAI API key')).not.toHaveAttribute('aria-invalid')
  })

  it('shows an error with no section at the top of the page', async () => {
    await openPage('?error=failed')
    await expect.element(page.getByRole('alert')).toHaveTextContent('Something went wrong. Try again in a few minutes.')
    expect(anthropic.getByRole('alert').query()).toBeNull()
  })
})

/** Every key saved, Readwise waiting out a busy spell, and an endpoint that reads aloud, its data accented. */
const EVERYTHING = withKeys(
  {
    anthropic: { ...SAVED, createdAt: '2026-03-14T10:30:00Z' },
    openai: { last4: 'wxyz', createdAt: '2026-03-14T10:30:00Z', lastUsedAt: '2026-03-15T10:30:00Z' },
    elevenlabs: { ...SAVED, createdAt: '2026-03-14T10:30:00Z' },
    readwise: { ...SAVED, createdAt: '2026-03-14T10:30:00Z' },
  },
  {
    model: 'compatible',
    speechModel: 'eleven_v4',
    speechUsage: { characters: 54_000, cost: 4.32 },
    readwise: {
      sent: 1250,
      lastSentAt: '2026-03-15T10:00:00Z',
      waiting: 3,
      paused: false,
      lastError: 'busy',
      nextAttemptAt: '2026-03-15T11:00:00Z',
    },
    endpoint: {
      baseUrl: 'https://ƒóļíó.éxámƥļé/v1',
      model: 'ļļáḿá',
      contextTokens: 64000,
      speechModel: 'ķóķóŕó',
      speechVoices: ['áƒ_ĥéáŕţ', 'áḿ_ḿíçĥáéļ'],
      keyLast4: 'éƒĝĥ',
      savedAt: '2026-03-14T10:30:00Z',
    },
  },
)

/** The page's states, each as what getApiKeysPage sends. */
const PAGE_STATES: [state: string, answer: ApiKeysPage][] = [
  ['no keys', NO_KEYS],
  ['every key and an endpoint', EVERYTHING],
  ['private endpoints allowed', { ...NO_KEYS, endpointPrivate: true }],
  [
    'Readwise paused, one waiting',
    {
      ...EVERYTHING,
      readwise: { sent: 1, lastSentAt: null, waiting: 1, paused: true, lastError: null, nextAttemptAt: null },
    },
  ],
  [
    'Readwise unanswered, nothing sent',
    {
      ...EVERYTHING,
      speechUsage: { characters: 0, cost: 0 },
      readwise: { sent: 0, lastSentAt: null, waiting: 0, paused: false, lastError: 'unavailable', nextAttemptAt: null },
      endpoint: EVERYTHING.endpoint && {
        ...EVERYTHING.endpoint,
        keyLast4: null,
        speechModel: 'ķóķóŕó',
        speechVoices: ['áƒ_ĥéáŕţ'],
      },
    },
  ],
  [
    'an endpoint with no key or voice',
    {
      ...NO_KEYS,
      endpoint: EVERYTHING.endpoint && { ...EVERYTHING.endpoint, keyLast4: null, speechModel: null, speechVoices: [] },
    },
  ],
]

/** Each status, and each error said in each section and at the top of the page. */
const NOTICE_QUERIES = [
  ...API_KEY_STATUSES.map((status) => `?status=${status}`),
  ...['endpoint-saved', 'endpoint-unlisted', 'endpoint-removed'].map(
    (status) => `?status=${status}&provider=compatible`,
  ),
  ...[undefined, 'anthropic', 'openai', 'gemini', 'elevenlabs', 'readwise', 'compatible'].flatMap((provider) =>
    [...API_KEY_ERRORS, ...ENDPOINT_ERRORS].map((error) => `?error=${error}${provider ? `&provider=${provider}` : ''}`),
  ),
]

const noticeText = () =>
  [...document.querySelectorAll<HTMLElement>('[role="status"], [role="alert"]')].flatMap((notice) => shownText(notice))

describe('the API keys page’s text', () => {
  it.each(PAGE_STATES)('reads in English as it did before translation: %s', async (_state, answer) => {
    server.getApiKeysPage.mockResolvedValue(answer)
    const router = await openPage()
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(NOTICE_QUERIES)('says each notice in English as before: %s', async (query) => {
    server.getApiKeysPage.mockResolvedValue(EVERYTHING)
    await openPage(query)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(noticeText()).toMatchSnapshot()
  })
})

/**
 * Names that stay as they are in every language: the providers, their models, the example servers, addresses, models
 * and voices the fields hold as placeholders, and the saved keys' last characters.
 */
const NAMES = [
  ...[
    'Folio',
    'Anthropic',
    'OpenAI',
    'Gemini',
    'Google',
    'AI',
    'ElevenLabs',
    'Readwise',
    'Claude',
    'Opus',
    'Sonnet',
    'Haiku',
    'GPT',
  ],
  ...[
    'Astra',
    'Terra',
    'Luna',
    'Carbon',
    'Neon',
    'Helium',
    'Eleven',
    'Turbo',
    'OpenRouter',
    'Ollama',
    'LM',
    'Studio',
    'vLLM',
  ],
  ...['https', 'http', 'openrouter', 'ai', 'api', 'localhost', 'sk', 'ant', 'AQ', 'AIza'],
  ...['llama', 'kokoro', 'af', 'heart', 'am', 'michael', 'abcd', 'wxyz'],
]

const pseudoPage = (query = '') => openPage(query, { viewer: { username: 'ádá' }, locale: 'en-XA' })

describe('the API keys page in the pseudo-locale', () => {
  it.each(PAGE_STATES)('leaves no English: %s', async (_state, answer) => {
    server.getApiKeysPage.mockResolvedValue(answer)
    const router = await pseudoPage()
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    for (const summary of document.querySelectorAll('summary')) summary.click()
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], NAMES)).toEqual([])
  })

  it.each(NOTICE_QUERIES)('leaves no English in a notice: %s', async (query) => {
    server.getApiKeysPage.mockResolvedValue(EVERYTHING)
    await pseudoPage(query)
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    expect(untranslatedWords(noticeText(), NAMES)).toEqual([])
  })
})
