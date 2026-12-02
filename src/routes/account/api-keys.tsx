import { createFileRoute, redirect } from '@tanstack/react-router'
import { KeyRound } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  API_KEY_STATUS_TEXT,
  type ApiKeysSearch,
  apiKeyErrorText,
  apiKeysSearch,
  isKeyError,
  readwiseProblemText,
  readwiseSentText,
  readwiseWaitingText,
  speechUsageText,
} from '~/client/features/account/account-messages'
import { AccountPage, Button, DateTime, Notice, Section, TextField } from '~/client/features/account/ui'
import { handleApiKeys } from '~/server/account-actions'
import { getApiKeysPage } from '~/server/account-functions'
import type { Provider } from '~/server/api-keys'
import { AI_MODELS, type AiModelId, type AiProvider, DEFAULT_AI_MODEL, providerName } from '~/shared/lib/ai-models'
import { SITE_NAME } from '~/shared/lib/site'
import {
  DEFAULT_SPEECH_MODEL,
  SPEECH_MODELS,
  type SpeechModelId,
  speechModelDescription,
} from '~/shared/lib/speech-models'

const PROVIDER_NAMES: Record<Provider, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  elevenlabs: 'ElevenLabs',
  readwise: 'Readwise',
}

/** What each provider calls the secret a reader pastes: Readwise calls it an access token. */
const KEY_NOUN: Record<Provider, string> = {
  anthropic: 'API key',
  openai: 'API key',
  elevenlabs: 'API key',
  readwise: 'access token',
}

const SAVE_LABEL: Record<Provider, string> = {
  anthropic: 'Save',
  openai: 'Save',
  elevenlabs: 'Save key',
  readwise: 'Save token',
}

type PageData = Awaited<ReturnType<typeof getApiKeysPage>>
type KeyEntry = PageData['keys'][number]

export const Route = createFileRoute('/account/api-keys')({
  validateSearch: apiKeysSearch,
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/api-keys' } })
  },
  loader: () => getApiKeysPage(),
  head: () => ({ meta: [{ title: `API keys | ${SITE_NAME}` }, { name: 'robots', content: 'noindex' }] }),
  server: { handlers: { POST: ({ request }) => handleApiKeys(request) } },
  component: ApiKeysScreen,
})

function ApiKeysScreen() {
  const page = Route.useLoaderData()
  const { status, error, provider } = Route.useSearch()
  const anthropic = page.keys.find((k) => k.provider === 'anthropic')
  const openai = page.keys.find((k) => k.provider === 'openai')
  const elevenlabs = page.keys.find((k) => k.provider === 'elevenlabs')
  const readwise = page.keys.find((k) => k.provider === 'readwise')
  const saved = new Set(page.keys.filter((k) => k.saved).map((k) => k.provider))
  const notices = (here: Provider | undefined) =>
    provider === here ? <Notices status={status} error={error} provider={here} /> : null
  const invalid = (here: Provider) => provider === here && isKeyError(error)
  return (
    <AccountPage
      eyebrow="Account"
      title="API keys"
      titleTestId="api-keys-title"
      lead="Save your own API keys for the agent features and for read aloud’s voices, and a Readwise token to send your highlights there. Each is checked with the provider, stored encrypted, and never shown again in full."
      nav
    >
      {notices(undefined)}
      {anthropic && (
        <ProviderKey entry={anthropic} invalid={invalid('anthropic')}>
          {notices('anthropic')}
        </ProviderKey>
      )}
      {openai && (
        <ProviderKey entry={openai} invalid={invalid('openai')}>
          {notices('openai')}
        </ProviderKey>
      )}
      <Section id="model" title="Model for agent features">
        <ModelForm current={page.model} saved={saved} />
      </Section>
      {elevenlabs && (
        <ProviderKey
          entry={elevenlabs}
          invalid={invalid('elevenlabs')}
          after={
            <>
              {elevenlabs.saved && <UsageLine usage={page.speechUsage} model={page.speechModel} />}
              <SpeechModelForm current={page.speechModel} />
            </>
          }
        >
          {notices('elevenlabs')}
        </ProviderKey>
      )}
      {readwise && (
        <ProviderKey
          entry={readwise}
          invalid={invalid('readwise')}
          after={readwise.saved && page.readwise && <ReadwiseSending status={page.readwise} />}
        >
          {notices('readwise')}
        </ProviderKey>
      )}
    </AccountPage>
  )
}

function Notices({
  status,
  error,
  provider,
}: {
  status: ApiKeysSearch['status']
  error: ApiKeysSearch['error']
  provider: Provider | undefined
}) {
  return (
    <>
      {status && (
        <Notice kind="success" data-testid="api-keys-saved">
          {API_KEY_STATUS_TEXT[status]}
        </Notice>
      )}
      {error && (
        <Notice kind="error" id={`${provider ?? 'page'}-key-error`} data-testid="api-keys-error">
          {apiKeyErrorText(error, provider)}
        </Notice>
      )}
    </>
  )
}

function ModelForm({ current, saved }: { current: AiModelId; saved: ReadonlySet<Provider> }) {
  return (
    <form method="post" action="/account/api-keys" className="space-y-4">
      <input type="hidden" name="intent" value="model" />
      <fieldset>
        <legend className="text-[14.5px] leading-relaxed text-muted">
          Ask the book and Translate use this model with your key for its provider, and that provider bills you for it.
          Quizzes and flashcards need a Claude model. Costs are rough.
        </legend>
        <div className="mt-3 space-y-2">
          {AI_MODELS.map((model) => (
            <ModelChoice
              key={model.id}
              testId="api-keys-model"
              id={model.id}
              name={model.name}
              provider={providerName(model.provider)}
              description={model.description}
              note={saved.has(model.provider) ? undefined : noKeyNote(model.provider)}
              checked={model.id === current}
              isDefault={model.id === DEFAULT_AI_MODEL}
            />
          ))}
        </div>
      </fieldset>
      <Button data-testid="api-keys-save-model">Save model</Button>
    </form>
  )
}

function SpeechModelForm({ current }: { current: SpeechModelId }) {
  return (
    <form
      id="speech-model"
      method="post"
      action="/account/api-keys"
      className="mt-6 space-y-4 border-t border-line pt-6"
    >
      <input type="hidden" name="intent" value="speech-model" />
      <fieldset>
        <legend className="text-[15px] font-medium text-ink">Voice model</legend>
        <p className="mt-1 text-[14.5px] leading-relaxed text-muted">
          Prices are ElevenLabs’ pay-as-you-go rates; a subscription’s included characters cost less.
        </p>
        <div className="mt-3 space-y-2">
          {SPEECH_MODELS.map((speechModel) => (
            <ModelChoice
              key={speechModel.id}
              testId="api-keys-speech-model"
              id={speechModel.id}
              name={speechModel.name}
              description={speechModelDescription(speechModel.id)}
              checked={speechModel.id === current}
              isDefault={speechModel.id === DEFAULT_SPEECH_MODEL}
            />
          ))}
        </div>
      </fieldset>
      <Button data-testid="api-keys-save-speech-model">Save voice model</Button>
    </form>
  )
}

const noKeyNote = (provider: AiProvider) => `No ${providerName(provider)} key saved yet.`

function ModelChoice({
  testId,
  id,
  name,
  provider,
  description,
  note,
  checked,
  isDefault,
}: {
  testId: string
  id: string
  name: string
  provider?: string
  description: string
  note?: string
  checked: boolean
  isDefault: boolean
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-page px-4 py-3 transition has-[:checked]:border-accent has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-accent/15">
      <input
        type="radio"
        name="model"
        value={id}
        data-testid={testId}
        data-key={id}
        defaultChecked={checked}
        aria-labelledby={`model-${id}-name`}
        aria-describedby={`model-${id}-about`}
        className="mt-1 size-4 shrink-0 accent-accent"
      />
      <span className="min-w-0">
        <span id={`model-${id}-name`} className="block text-[15px] font-medium text-ink">
          {name}
          {isDefault && <span className="font-normal text-muted"> (default)</span>}
          {provider && (
            <span className="font-normal text-muted" data-testid="api-keys-model-provider" data-key={id}>
              {' '}
              · {provider}
            </span>
          )}
        </span>
        <span id={`model-${id}-about`} className="block text-[13.5px] leading-relaxed text-muted">
          {description}
          {note && ' '}
          {note && (
            <span className="block text-ink" data-testid="api-keys-model-no-key" data-key={id}>
              {note}
            </span>
          )}
        </span>
      </span>
    </label>
  )
}

function UsageLine({ usage, model }: { usage: PageData['speechUsage']; model: SpeechModelId }) {
  return (
    <p className="mt-5 text-[14.5px] leading-relaxed text-muted" data-testid="speech-usage">
      {speechUsageText(usage, model)}
    </p>
  )
}

/** The Readwise section's status line, from the last pushes, and Send now, which pushes at once. */
function ReadwiseSending({ status }: { status: NonNullable<PageData['readwise']> }) {
  const waiting = readwiseWaitingText(status.waiting)
  const problem = readwiseProblemText(status)
  return (
    <div className="mt-6 space-y-4 border-t border-line pt-6">
      <div className="space-y-1 text-[14.5px] leading-relaxed text-muted" data-testid="readwise-status">
        <p>
          {readwiseSentText(status.sent)}
          {status.lastSentAt && (
            <>
              , last <DateTime iso={status.lastSentAt} />
            </>
          )}
          {status.sent > 0 && '.'}
        </p>
        {waiting && <p>{waiting}</p>}
        {problem && (
          <p className="text-ink">
            {problem}
            {!status.paused &&
              (status.nextAttemptAt ? (
                <>
                  {' '}
                  Folio can send again after <DateTime iso={status.nextAttemptAt} />, with your next highlight or when
                  you send now.
                </>
              ) : (
                ' Folio will try again with your next highlight, or when you send now.'
              ))}
          </p>
        )}
      </div>
      <form method="post" action="/account/api-keys">
        <input type="hidden" name="intent" value="readwise-send" />
        <input type="hidden" name="provider" value="readwise" />
        <Button variant="secondary" data-testid="api-keys-readwise-send">
          Send now
        </Button>
      </form>
    </div>
  )
}

const ABOUT: Record<Provider, ReactNode> = {
  anthropic: null,
  openai: (
    <p className="mb-4 text-[14.5px] leading-relaxed text-muted">
      An OpenAI key runs Ask the book and Translate when you choose a GPT model below. GPT answers don’t link to pages.
    </p>
  ),
  elevenlabs: (
    <p className="mb-4 text-[14.5px] leading-relaxed text-muted">
      ElevenLabs voices read books aloud in Read aloud, on your key.
    </p>
  ),
  readwise: (
    <p className="mb-4 text-[14.5px] leading-relaxed text-muted">
      With your Readwise token saved, Folio sends your highlights and their notes to your Readwise account: the ones you
      have now, then each new or edited one shortly after you save it. From Readwise they can go on to Obsidian, Notion
      and others. Removing the token stops it.
    </p>
  ),
}

const NOTE: Record<Provider, ReactNode> = {
  anthropic: null,
  openai: (
    <p className="text-[13.5px] leading-relaxed text-muted">
      Create a key on the OpenAI platform under API keys. OpenAI bills you for what Folio asks on it.
    </p>
  ),
  elevenlabs: (
    <p className="text-[13.5px] leading-relaxed text-muted">
      Create a key in ElevenLabs under Developers → API keys. It needs Text to Speech and Voices (read). On ElevenLabs’
      free plan, what it speaks is for your own non-commercial use.
    </p>
  ),
  readwise: (
    <p className="text-[13.5px] leading-relaxed text-muted">
      Copy your token from{' '}
      <a
        href="https://readwise.io/access_token"
        rel="noopener noreferrer"
        target="_blank"
        className="font-medium text-accent underline-offset-2 hover:underline"
        data-testid="api-keys-readwise-token-link"
      >
        readwise.io/access_token
      </a>{' '}
      while signed in to Readwise.
    </p>
  ),
}

function ProviderKey({
  entry,
  invalid,
  children,
  after,
}: {
  entry: KeyEntry
  invalid: boolean
  children?: ReactNode
  after?: ReactNode
}) {
  const name = PROVIDER_NAMES[entry.provider]
  return (
    <Section id={entry.provider} title={name}>
      {children && <div className="-mt-6 mb-5">{children}</div>}
      {entry.saved ? (
        <SavedKey provider={entry.provider} name={name} saved={entry.saved} invalid={invalid} />
      ) : (
        <>
          {ABOUT[entry.provider]}
          <KeyForm provider={entry.provider} label={`${name} ${KEY_NOUN[entry.provider]}`} invalid={invalid} />
        </>
      )}
      {after}
    </Section>
  )
}

function SavedKey({
  provider,
  name,
  saved,
  invalid,
}: {
  provider: Provider
  name: string
  saved: NonNullable<KeyEntry['saved']>
  invalid: boolean
}) {
  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <KeyRound className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
        <div className="min-w-0 flex-1 text-[14.5px]">
          <p className="font-mono text-ink" data-testid="saved-key">
            {KEY_PREFIX[provider]}…{saved.last4}
          </p>
          <p className="text-muted">
            Saved <DateTime iso={saved.createdAt} /> ·{' '}
            {saved.lastUsedAt ? (
              <>
                last used <DateTime iso={saved.lastUsedAt} />
              </>
            ) : (
              'not used yet'
            )}
          </p>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-start gap-2">
        <details className="group basis-full">
          <summary
            data-testid="api-keys-replace"
            data-key={provider}
            className="inline-flex h-11 cursor-pointer list-none items-center rounded-full border border-line px-5 text-[14.5px] font-medium text-ink transition hover:border-accent hover:text-accent group-open:hidden [&::-webkit-details-marker]:hidden"
          >
            Replace
          </summary>
          <KeyForm provider={provider} label={`New ${name} ${KEY_NOUN[provider]}`} invalid={invalid} />
        </details>
        <DeleteKeyForm provider={provider} />
      </div>
    </>
  )
}

const KEY_PREFIX: Record<Provider, string> = { anthropic: 'sk-ant-', openai: 'sk-', elevenlabs: '', readwise: '' }

function DeleteKeyForm({ provider }: { provider: Provider }) {
  return (
    <form method="post" action="/account/api-keys">
      <input type="hidden" name="intent" value="delete" />
      <input type="hidden" name="provider" value={provider} />
      <Button variant="danger" data-testid="api-keys-delete" data-key={provider}>
        Delete
      </Button>
    </form>
  )
}

const PLACEHOLDER: Record<Provider, string> = {
  anthropic: 'sk-ant-…',
  openai: 'sk-…',
  elevenlabs: 'Your ElevenLabs API key',
  readwise: 'Your Readwise access token',
}

function KeyForm({ provider, label, invalid }: { provider: Provider; label: string; invalid: boolean }) {
  return (
    <form method="post" action="/account/api-keys" className="space-y-4">
      <input type="hidden" name="intent" value="save" />
      <input type="hidden" name="provider" value={provider} />
      <TextField
        id={`${provider}-key`}
        label={label}
        name="key"
        data-testid="api-keys-key"
        data-key={provider}
        type="password"
        autoComplete="off"
        spellCheck={false}
        required
        maxLength={300}
        placeholder={PLACEHOLDER[provider]}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${provider}-key-error` : undefined}
      />
      {NOTE[provider]}
      <Button data-testid="api-keys-save" data-key={provider}>
        {SAVE_LABEL[provider]}
      </Button>
    </form>
  )
}
