import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Route } from '~/routes/account/api-keys'
import type { AiModelId } from '~/shared/lib/ai-models'
import type { SpeechModelId } from '~/shared/lib/speech-models'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'

/** What getApiKeysPage sends: the chosen models, read aloud's usage, and each provider's saved key, if any. */
interface ApiKeysPage {
  model: AiModelId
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
    provider: 'anthropic' | 'openai' | 'elevenlabs' | 'readwise'
    saved: { last4: string; createdAt: string; lastUsedAt: string | null } | null
  }[]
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
    { provider: 'elevenlabs', saved: null },
    { provider: 'readwise', saved: null },
  ],
}

const SAVED = { last4: 'abcd', createdAt: '2026-03-14T09:30:00Z', lastUsedAt: null }

/** The page with `saved` keys for the providers named, and `rest` of the answer changed. */
function withKeys(
  saved: Partial<Record<'anthropic' | 'openai' | 'elevenlabs' | 'readwise', ApiKeysPage['keys'][number]['saved']>>,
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
const elevenlabs = section('ElevenLabs')
const readwise = section('Readwise')
const modelSection = section('Model for agent features')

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
    await expect.element(modelSection.getByRole('radio')).toHaveLength(6)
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
