import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { KeyRound } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  AI_MODEL_DESCRIPTIONS,
  type ApiKeysSearch,
  apiKeysErrorMessage,
  apiKeysSearch,
  apiKeysStatusMessage,
  type EndpointField,
  endpointErrorField,
  isKeyError,
  readwiseProblemMessage,
  readwiseSentMessage,
  readwiseWaitingMessage,
  speechModelMessage,
  speechUsageMessage,
} from '~/client/features/account/account-messages'
import { AccountPage, Button, DateTime, dateTimeText, Notice, Section, TextField } from '~/client/features/account/ui'
import { handleApiKeys } from '~/server/account-actions'
import { getApiKeysPage } from '~/server/account-functions'
import type { Provider } from '~/server/api-keys'
import { pageI18n } from '~/shared/i18n/catalogs'
import { formatCount } from '~/shared/i18n/intl-format'
import { AI_MODELS, type AiChoice, type AiProvider, DEFAULT_AI_MODEL, providerName } from '~/shared/lib/ai-models'
import { privateHead } from '~/shared/lib/site'
import { DEFAULT_SPEECH_MODEL, SPEECH_MODELS, type SpeechModelId } from '~/shared/lib/speech-models'

/** The providers with a key section of their own; the endpoint's key is part of its section. */
type KeyProvider = Exclude<Provider, 'compatible'>

interface KeyProviderConfig {
  name: string
  /** The key field's label, by what each provider calls the secret a reader pastes: Readwise calls it an access token. */
  keyLabel: MessageDescriptor
  /** The key field's label when it replaces a saved key. */
  newKeyLabel: MessageDescriptor
  saveLabel: MessageDescriptor
  prefix: string
  placeholder: MessageDescriptor | string
  about: ReactNode
  note: ReactNode
}

const KEY_PROVIDERS: Record<KeyProvider, KeyProviderConfig> = {
  anthropic: {
    name: 'Anthropic',
    keyLabel: msg`Anthropic API key`,
    newKeyLabel: msg`New Anthropic API key`,
    saveLabel: msg`Save`,
    prefix: 'sk-ant-',
    placeholder: 'sk-ant-…',
    about: null,
    note: null,
  },
  openai: {
    name: 'OpenAI',
    keyLabel: msg`OpenAI API key`,
    newKeyLabel: msg`New OpenAI API key`,
    saveLabel: msg`Save`,
    prefix: 'sk-',
    placeholder: 'sk-…',
    about: (
      <div className="mb-4 space-y-2 text-[14.5px] leading-relaxed text-muted">
        <p>
          <Trans>
            An OpenAI key runs Ask the book and Translate when you choose a GPT model below. GPT answers don’t link to
            pages.
          </Trans>
        </p>
        <p>
          <Trans>
            Your OpenAI key also reads aloud, with OpenAI’s voices, and transcribes an audiobook when you ask for it on
            the audiobook’s page. OpenAI bills you for both.
          </Trans>
        </p>
      </div>
    ),
    note: (
      <p className="text-[13.5px] leading-relaxed text-muted">
        <Trans>Create a key on the OpenAI platform under API keys. OpenAI bills you for what Folio asks on it.</Trans>
      </p>
    ),
  },
  gemini: {
    name: 'Gemini',
    keyLabel: msg`Gemini API key`,
    newKeyLabel: msg`New Gemini API key`,
    saveLabel: msg`Save`,
    prefix: '',
    placeholder: 'AQ.…',
    about: (
      <p className="mb-4 text-[14.5px] leading-relaxed text-muted">
        <Trans>
          A Gemini API key runs Ask the book, Translate, X-Ray, notes and other AI features when you choose a Gemini
          model below. Gemini answers don’t link to pages.
        </Trans>
      </p>
    ),
    note: (
      <p className="text-[13.5px] leading-relaxed text-muted">
        <Trans>Create a key in Google AI Studio under API keys. Google bills you for what Folio asks on it.</Trans>
      </p>
    ),
  },
  elevenlabs: {
    name: 'ElevenLabs',
    keyLabel: msg`ElevenLabs API key`,
    newKeyLabel: msg`New ElevenLabs API key`,
    saveLabel: msg`Save key`,
    prefix: '',
    placeholder: msg`Your ElevenLabs API key`,
    about: (
      <p className="mb-4 text-[14.5px] leading-relaxed text-muted">
        <Trans>ElevenLabs voices read books aloud in Read aloud, on your key.</Trans>
      </p>
    ),
    note: (
      <p className="text-[13.5px] leading-relaxed text-muted">
        <Trans>
          Create a key in ElevenLabs under Developers → API keys. It needs Text to Speech and Voices (read). On
          ElevenLabs’ free plan, what it speaks is for your own non-commercial use.
        </Trans>
      </p>
    ),
  },
  readwise: {
    name: 'Readwise',
    keyLabel: msg`Readwise access token`,
    newKeyLabel: msg`New Readwise access token`,
    saveLabel: msg`Save token`,
    prefix: '',
    placeholder: msg`Your Readwise access token`,
    about: (
      <p className="mb-4 text-[14.5px] leading-relaxed text-muted">
        <Trans>
          With your Readwise token saved, Folio sends your highlights and their notes to your Readwise account: the ones
          you have now, then each new or edited one shortly after you save it. From Readwise they can go on to Obsidian,
          Notion and others. Removing the token stops it.
        </Trans>
      </p>
    ),
    note: (
      <p className="text-[13.5px] leading-relaxed text-muted">
        <Trans>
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
        </Trans>
      </p>
    ),
  },
}

type PageData = Awaited<ReturnType<typeof getApiKeysPage>>
type KeyEntry = PageData['keys'][number]

export const Route = createFileRoute('/account/api-keys')({
  validateSearch: apiKeysSearch,
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/api-keys' } })
  },
  loader: () => getApiKeysPage(),
  head: ({ match }) => privateHead(pageI18n(match.context)._(msg`API keys`)),
  server: { handlers: { POST: ({ request }) => handleApiKeys(request) } },
  component: ApiKeysScreen,
})

function ApiKeysScreen() {
  const { t } = useLingui()
  const page = Route.useLoaderData()
  const { status, error, provider } = Route.useSearch()
  const keysByProvider = new Map(page.keys.map((entry) => [entry.provider, entry]))
  const anthropic = keysByProvider.get('anthropic')
  const openai = keysByProvider.get('openai')
  const gemini = keysByProvider.get('gemini')
  const elevenlabs = keysByProvider.get('elevenlabs')
  const readwise = keysByProvider.get('readwise')
  const saved = new Set(page.keys.filter((entry) => entry.saved).map((entry) => entry.provider))
  const notices = (here: Provider | undefined) =>
    provider === here ? <Notices status={status} error={error} provider={here} /> : null
  const invalid = (here: KeyProvider) => provider === here && isKeyError(error)
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`API keys`}
      titleTestId="api-keys-title"
      lead={t`Save your own API keys for the agent features, or your own OpenAI-compatible endpoint, and keys for read aloud’s voices and for sending your highlights to Readwise. Each is checked with the provider, stored encrypted, and never shown again in full. With your own endpoint, what you ask goes to the address you save, under that service’s own terms.`}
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
      {gemini && (
        <ProviderKey entry={gemini} invalid={invalid('gemini')}>
          {notices('gemini')}
        </ProviderKey>
      )}
      <EndpointSection
        endpoint={page.endpoint}
        allowsPrivate={page.endpointPrivate}
        invalid={provider === 'compatible' ? endpointErrorField(error) : null}
      >
        {notices('compatible')}
      </EndpointSection>
      <Section id="model" title={t`Model for agent features`}>
        <ModelForm current={page.model} saved={saved} endpointModel={page.endpoint?.model ?? null} />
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
  const { t } = useLingui()
  return (
    <>
      {status && (
        <Notice kind="success" data-testid="api-keys-saved">
          {t(apiKeysStatusMessage(status))}
        </Notice>
      )}
      {error && (
        <Notice kind="error" id={`${provider ?? 'page'}-key-error`} data-testid="api-keys-error">
          {t(apiKeysErrorMessage(error, provider))}
        </Notice>
      )}
    </>
  )
}

function ModelForm({
  current,
  saved,
  endpointModel,
}: {
  current: AiChoice
  saved: ReadonlySet<Provider>
  endpointModel: string | null
}) {
  const { t } = useLingui()
  return (
    <form method="post" action="/account/api-keys" className="space-y-4">
      <input type="hidden" name="intent" value="model" />
      <fieldset>
        <legend className="text-[14.5px] leading-relaxed text-muted">
          <Trans>
            Ask the book, quizzes, flashcards and Translate use this model with your key for its provider, and that
            provider bills you for it. Only Claude’s answers link to the pages they use. Costs are rough; your own
            endpoint costs what its provider charges, or nothing on your own machine.
          </Trans>
        </legend>
        <div className="mt-3 space-y-2">
          {AI_MODELS.map((model) => (
            <ModelChoice
              key={model.id}
              testId="api-keys-model"
              id={model.id}
              name={model.name}
              provider={providerName(model.provider)}
              description={t(AI_MODEL_DESCRIPTIONS[model.id])}
              note={saved.has(model.provider) ? undefined : t(noKeyNote(model.provider))}
              checked={model.id === current}
              isDefault={model.id === DEFAULT_AI_MODEL}
            />
          ))}
          <ModelChoice
            testId="api-keys-model"
            id="compatible"
            name={endpointModel ? t`Your endpoint: ${endpointModel}` : t`Your endpoint`}
            description={t`The model you saved under Your own endpoint, at the address you gave.`}
            note={endpointModel ? undefined : t`Save your endpoint above first.`}
            disabled={!endpointModel}
            checked={current === 'compatible'}
            isDefault={false}
          />
        </div>
      </fieldset>
      <Button data-testid="api-keys-save-model">
        <Trans>Save model</Trans>
      </Button>
    </form>
  )
}

function SpeechModelForm({ current }: { current: SpeechModelId }) {
  const { t } = useLingui()
  return (
    <form
      id="speech-model"
      method="post"
      action="/account/api-keys"
      className="mt-6 space-y-4 border-t border-line pt-6"
    >
      <input type="hidden" name="intent" value="speech-model" />
      <fieldset>
        <legend className="text-[15px] font-medium text-ink">
          <Trans>Voice model</Trans>
        </legend>
        <p className="mt-1 text-[14.5px] leading-relaxed text-muted">
          <Trans>Prices are ElevenLabs’ pay-as-you-go rates; a subscription’s included characters cost less.</Trans>
        </p>
        <div className="mt-3 space-y-2">
          {SPEECH_MODELS.map((speechModel) => (
            <ModelChoice
              key={speechModel.id}
              testId="api-keys-speech-model"
              id={speechModel.id}
              name={speechModel.name}
              description={t(speechModelMessage(speechModel.id))}
              checked={speechModel.id === current}
              isDefault={speechModel.id === DEFAULT_SPEECH_MODEL}
            />
          ))}
        </div>
      </fieldset>
      <Button data-testid="api-keys-save-speech-model">
        <Trans>Save voice model</Trans>
      </Button>
    </form>
  )
}

function noKeyNote(provider: AiProvider): MessageDescriptor {
  const name = providerName(provider)
  return msg`No ${name} key saved yet.`
}

function ModelChoice({
  testId,
  id,
  name,
  provider,
  description,
  note,
  checked,
  isDefault,
  disabled = false,
}: {
  testId: string
  id: string
  name: string
  provider?: string
  description: string
  note?: string
  checked: boolean
  isDefault: boolean
  disabled?: boolean
}) {
  const { t } = useLingui()
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-page px-4 py-3 transition has-[:checked]:border-accent has-[:disabled]:cursor-not-allowed has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-accent/15">
      <input
        type="radio"
        name="model"
        value={id}
        data-testid={testId}
        data-key={id}
        defaultChecked={checked}
        disabled={disabled}
        aria-labelledby={`model-${id}-name`}
        aria-describedby={`model-${id}-about`}
        className="mt-1 size-4 shrink-0 accent-accent"
      />
      <span className="min-w-0">
        <span id={`model-${id}-name`} className="block text-[15px] font-medium text-ink">
          {name}
          {isDefault && <span className="font-normal text-muted"> {t`(default)`}</span>}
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
  const { t } = useLingui()
  return (
    <p className="mt-5 text-[14.5px] leading-relaxed text-muted" data-testid="speech-usage">
      {t(speechUsageMessage(usage, model))}
    </p>
  )
}

/** The Readwise section's status line, from the last pushes, and Send now, which pushes at once. */
function ReadwiseSending({ status }: { status: NonNullable<PageData['readwise']> }) {
  const { t, i18n } = useLingui()
  const waiting = readwiseWaitingMessage(status.waiting)
  const problem = readwiseProblemMessage(status)
  const last = status.lastSentAt && dateTimeText(i18n.locale, status.lastSentAt)
  return (
    <div className="mt-6 space-y-4 border-t border-line pt-6">
      <div className="space-y-1 text-[14.5px] leading-relaxed text-muted" data-testid="readwise-status">
        <p>{t(readwiseSentMessage(status.sent, last))}</p>
        {waiting && <p>{t(waiting)}</p>}
        {problem && (
          <p className="text-ink">
            {t(problem)}
            {!status.paused &&
              (status.nextAttemptAt ? (
                <>
                  {' '}
                  <Trans>
                    Folio can send again after <DateTime iso={status.nextAttemptAt} />, with your next highlight or when
                    you send now.
                  </Trans>
                </>
              ) : (
                <> {t`Folio will try again with your next highlight, or when you send now.`}</>
              ))}
          </p>
        )}
      </div>
      <form method="post" action="/account/api-keys">
        <input type="hidden" name="intent" value="readwise-send" />
        <input type="hidden" name="provider" value="readwise" />
        <Button variant="secondary" data-testid="api-keys-readwise-send">
          <Trans>Send now</Trans>
        </Button>
      </form>
    </div>
  )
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
  const config = KEY_PROVIDERS[entry.provider]
  return (
    <Section id={entry.provider} title={config.name}>
      {children && <div className="-mt-6 mb-5">{children}</div>}
      {entry.saved ? (
        <SavedKey provider={entry.provider} saved={entry.saved} invalid={invalid} />
      ) : (
        <>
          {config.about}
          <KeyForm provider={entry.provider} label={config.keyLabel} invalid={invalid} />
        </>
      )}
      {after}
    </Section>
  )
}

function SavedKey({
  provider,
  saved,
  invalid,
}: {
  provider: KeyProvider
  saved: NonNullable<KeyEntry['saved']>
  invalid: boolean
}) {
  const config = KEY_PROVIDERS[provider]
  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <KeyRound className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
        <div className="min-w-0 flex-1 text-[14.5px]">
          <p className="font-mono text-ink" data-testid="saved-key">
            {config.prefix}…{saved.last4}
          </p>
          <p className="text-muted">
            {saved.lastUsedAt ? (
              <Trans>
                Saved <DateTime iso={saved.createdAt} /> · last used <DateTime iso={saved.lastUsedAt} />
              </Trans>
            ) : (
              <Trans>
                Saved <DateTime iso={saved.createdAt} /> · not used yet
              </Trans>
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
            <Trans>Replace</Trans>
          </summary>
          <KeyForm provider={provider} label={config.newKeyLabel} invalid={invalid} />
        </details>
        <DeleteKeyForm provider={provider} />
      </div>
    </>
  )
}

function DeleteKeyForm({ provider, label, className }: { provider: Provider; label?: ReactNode; className?: string }) {
  return (
    <form method="post" action="/account/api-keys" className={className}>
      <input type="hidden" name="intent" value="delete" />
      <input type="hidden" name="provider" value={provider} />
      <Button variant="danger" data-testid="api-keys-delete" data-key={provider}>
        {label ?? <Trans>Delete</Trans>}
      </Button>
    </form>
  )
}

function KeyForm({ provider, label, invalid }: { provider: KeyProvider; label: MessageDescriptor; invalid: boolean }) {
  const { t } = useLingui()
  const { placeholder, note, saveLabel } = KEY_PROVIDERS[provider]
  return (
    <form method="post" action="/account/api-keys" className="space-y-4">
      <input type="hidden" name="intent" value="save" />
      <input type="hidden" name="provider" value={provider} />
      <TextField
        id={`${provider}-key`}
        label={t(label)}
        name="key"
        data-testid="api-keys-key"
        data-key={provider}
        type="password"
        autoComplete="off"
        spellCheck={false}
        required
        maxLength={300}
        placeholder={typeof placeholder === 'string' ? placeholder : t(placeholder)}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${provider}-key-error` : undefined}
      />
      {note}
      <Button data-testid="api-keys-save" data-key={provider}>
        {t(saveLabel)}
      </Button>
    </form>
  )
}

type EndpointData = NonNullable<PageData['endpoint']>

const ENDPOINT_EXAMPLES = [
  ['OpenRouter', 'https://openrouter.ai/api/v1'],
  ['Ollama', 'http://localhost:11434/v1'],
  ['LM Studio', 'http://localhost:1234/v1'],
  ['vLLM', 'http://localhost:8000/v1'],
] as const

function SavedEndpointSummary({ endpoint }: { endpoint: EndpointData }) {
  const { i18n } = useLingui()
  const { model, baseUrl, keyLast4, speechModel, contextTokens } = endpoint
  const voices = endpoint.speechVoices.length
  const voiceCount = formatCount(i18n.locale, voices)
  if (keyLast4 && speechModel) {
    return (
      <Trans>
        {model} at <span className="font-mono">{baseUrl}</span> ·{' '}
        <Plural value={contextTokens} one="# token" other="# tokens" /> ·{' '}
        <span className="font-mono">key …{keyLast4}</span> ·{' '}
        <Plural
          value={voices}
          one={`reads aloud with ${speechModel}, ${voiceCount} voice`}
          other={`reads aloud with ${speechModel}, ${voiceCount} voices`}
        />
      </Trans>
    )
  }
  if (keyLast4) {
    return (
      <Trans>
        {model} at <span className="font-mono">{baseUrl}</span> ·{' '}
        <Plural value={contextTokens} one="# token" other="# tokens" /> ·{' '}
        <span className="font-mono">key …{keyLast4}</span>
      </Trans>
    )
  }
  if (speechModel) {
    return (
      <Trans>
        {model} at <span className="font-mono">{baseUrl}</span> ·{' '}
        <Plural value={contextTokens} one="# token" other="# tokens" /> · no key ·{' '}
        <Plural
          value={voices}
          one={`reads aloud with ${speechModel}, ${voiceCount} voice`}
          other={`reads aloud with ${speechModel}, ${voiceCount} voices`}
        />
      </Trans>
    )
  }
  return (
    <Trans>
      {model} at <span className="font-mono">{baseUrl}</span> ·{' '}
      <Plural value={contextTokens} one="# token" other="# tokens" /> · no key
    </Trans>
  )
}

/**
 * The saved endpoint in one line: its model, address, context size and key, and the voices it reads aloud with when it
 * has a speech model. Each case is one message, so a translation can order its parts as its language needs.
 */
function SavedEndpoint({ endpoint }: { endpoint: EndpointData }) {
  return (
    <div className="mb-5 flex flex-wrap items-start gap-3">
      <KeyRound className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
      <p className="min-w-0 flex-1 text-[14.5px] text-ink [overflow-wrap:anywhere]" data-testid="saved-endpoint">
        <SavedEndpointSummary endpoint={endpoint} />
      </p>
    </div>
  )
}

function endpointErrorProps(invalid: EndpointField | null, field: EndpointField) {
  return invalid === field ? { 'aria-invalid': true, 'aria-describedby': 'compatible-key-error' } : {}
}

function EndpointIntro({ allowsPrivate }: { allowsPrivate: boolean }) {
  return (
    <div className="mb-4 space-y-2 text-[14.5px] leading-relaxed text-muted">
      <p>
        <Trans>
          Use any server that speaks OpenAI’s Chat Completions, such as OpenRouter or a model you run yourself. Give its
          base URL as its documentation does:
        </Trans>
      </p>
      <ul className="space-y-1">
        {ENDPOINT_EXAMPLES.map(([name, url]) => (
          <li key={name}>
            {name}: <code className="font-mono text-[13.5px] text-ink">{url}</code>
          </li>
        ))}
      </ul>
      {!allowsPrivate && (
        <p>
          <Trans>
            This server can only reach public HTTPS endpoints, so a model on your own computer needs a self-hosted
            Folio.
          </Trans>
        </p>
      )}
    </div>
  )
}

function EndpointSpeechFields({ endpoint, invalid }: { endpoint: EndpointData | null; invalid: EndpointField | null }) {
  const { t } = useLingui()
  return (
    <>
      <p className="text-[14.5px] leading-relaxed text-muted">
        <Trans>
          For read aloud, give the speech model and its voices. Kokoro-FastAPI, for example, is{' '}
          <code className="font-mono text-[13.5px] text-ink">http://localhost:8880/v1</code> with the model{' '}
          <code className="font-mono text-[13.5px] text-ink">kokoro</code>. A server that only speaks still needs a
          model in the first field: use its speech model, and keep your chosen model for Ask as it is.
        </Trans>
      </p>
      <TextField
        id="compatible-speech-model"
        label={t`Speech model`}
        hint={t`Such as kokoro or tts-1.`}
        name="speech_model"
        autoComplete="off"
        spellCheck={false}
        maxLength={200}
        placeholder="kokoro"
        defaultValue={endpoint?.speechModel ?? undefined}
        {...endpointErrorProps(invalid, 'speech-model')}
      />
      <TextField
        id="compatible-speech-voices"
        label={t`Voices`}
        hint={t`Separated by commas, such as af_heart, am_michael. Leave it empty to use the list a Kokoro-FastAPI server gives.`}
        name="speech_voices"
        autoComplete="off"
        spellCheck={false}
        placeholder="af_heart, am_michael"
        defaultValue={endpoint?.speechVoices.join(', ')}
        {...endpointErrorProps(invalid, 'speech-voices')}
      />
    </>
  )
}

function EndpointForm({ endpoint, invalid }: { endpoint: EndpointData | null; invalid: EndpointField | null }) {
  const { t } = useLingui()
  return (
    <form method="post" action="/account/api-keys" className="space-y-4">
      <input type="hidden" name="intent" value="save" />
      <input type="hidden" name="provider" value="compatible" />
      <TextField
        id="compatible-base-url"
        label={t`Base URL`}
        name="base_url"
        type="url"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        required
        maxLength={500}
        placeholder="https://openrouter.ai/api/v1"
        defaultValue={endpoint?.baseUrl}
        {...endpointErrorProps(invalid, 'url')}
      />
      <TextField
        id="compatible-model"
        label={t`Model name`}
        name="model"
        autoComplete="off"
        spellCheck={false}
        required
        maxLength={200}
        placeholder="llama3.3"
        defaultValue={endpoint?.model}
        {...endpointErrorProps(invalid, 'model')}
      />
      <TextField
        id="compatible-key"
        label={t`API key (optional)`}
        hint={
          endpoint?.keyLast4
            ? t`Leave it empty to keep the key you saved, or for a server that needs none, such as Ollama.`
            : t`Leave it empty for a server that needs none, such as Ollama.`
        }
        name="key"
        type="password"
        autoComplete="off"
        spellCheck={false}
        maxLength={300}
        {...endpointErrorProps(invalid, 'key')}
      />
      {endpoint?.keyLast4 && (
        <label className="flex items-center gap-2 text-[14px] text-ink">
          <input type="checkbox" name="remove_key" className="size-4 accent-accent" data-testid="api-keys-remove-key" />
          <Trans>Remove the saved key</Trans>
        </label>
      )}
      <TextField
        id="compatible-context"
        label={t`Context size, in tokens`}
        hint={t`How much text the model reads at once. Folio sends the pages nearest yours that fit.`}
        name="context"
        type="number"
        inputMode="numeric"
        required
        min={4000}
        max={2000000}
        step={1}
        defaultValue={endpoint?.contextTokens ?? 32000}
        {...endpointErrorProps(invalid, 'context')}
      />
      <EndpointSpeechFields endpoint={endpoint} invalid={invalid} />
      <Button data-testid="api-keys-save" data-key="compatible">
        <Trans>Save</Trans>
      </Button>
    </form>
  )
}

/**
 * The reader's own OpenAI-compatible endpoint: its base URL, model, optional key and context size, checked when
 * saved. With one saved, the form holds its settings, to change them, and Remove takes it away.
 */
function EndpointSection({
  endpoint,
  allowsPrivate,
  invalid,
  children,
}: {
  endpoint: EndpointData | null
  allowsPrivate: boolean
  invalid: EndpointField | null
  children?: ReactNode
}) {
  const { t } = useLingui()
  return (
    <Section id="compatible" title={t`Your own endpoint`}>
      {children && <div className="-mt-6 mb-5">{children}</div>}
      {endpoint && <SavedEndpoint endpoint={endpoint} />}
      <EndpointIntro allowsPrivate={allowsPrivate} />
      <EndpointForm endpoint={endpoint} invalid={invalid} />
      {endpoint && <DeleteKeyForm provider="compatible" label={<Trans>Remove</Trans>} className="mt-3" />}
    </Section>
  )
}
