import { Drawer } from '@base-ui/react/drawer'
import { Popover } from '@base-ui/react/popover'
import { Tabs } from '@base-ui/react/tabs'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { Copy, Lightbulb, X } from 'lucide-react'
import { type ElementType, useEffect, useId, useRef, useState } from 'react'
import { useToast } from '~/client/components/Toast'
import { ReportAnswer } from '~/client/features/ai-reports/ReportAnswer'
import { BottomSheet } from '~/client/features/reader/Sheets'
import { cn } from '~/client/lib/cn'
import type { Tone } from '~/shared/content/schema'
import { type AiProvider, aiModelName, isAiModel, providerName } from '~/shared/lib/ai-models'
import type { DictionaryEntry, WordAnswer, WordSource } from '~/shared/lookup/contract'
import { primaryLanguage, type TranslateLanguage } from '~/shared/lookup/languages'
import { deviceKey, translationText } from './lookup-answers'
import type { TranslateProblem, WordProblem } from './lookup-client'
import {
  ambiguousText,
  DEVICE_CREDIT_TEXT,
  DEVICE_FAILED,
  DEVICE_PRIVACY_TEXT,
  deviceDownloadText,
  deviceUnavailableText,
  downloadingText,
  explainUsesText,
  keyChoiceText,
  languageName,
  NO_ENTRY_HINT,
  NO_KEY_DEVICE_TEXT,
  type Notice as NoticeText,
  noArticleText,
  noEntryText,
  noKeyText,
  otherLanguageText,
  SIGNED_OUT_TEXT,
  SOURCE_NAME,
  translatedByText,
  translateNotice,
  translateOptionsIn,
  translatePrivacyText,
  wordNotice,
} from './lookup-messages'
import { type TranslateEngine, writeTarget } from './lookup-prefs'
import { type ParagraphPair, pairParagraphs } from './paragraphs'
import type { Loaded, LookupState, LookupTab, SavedWord, Setup } from './use-lookup'

/** The provider the reader's chosen model uses, and so the one their text goes to; Anthropic until known. */
const providerFor = (setup: Setup | null): AiProvider => (setup?.signedIn ? setup.provider : 'anthropic')

const action =
  'inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-[14px] font-semibold transition focus-visible:outline-2 focus-visible:outline-r-accent'
const primary = cn(action, 'bg-r-accent text-r-paper hover:brightness-105')
const secondary = cn(action, 'border border-r-line text-r-ink hover:bg-r-line/60 eink:hover:bg-transparent')
const textLink =
  'font-medium text-r-accent underline decoration-r-accent/40 underline-offset-2 hover:decoration-r-accent'
const tabClass =
  'relative -mb-px flex min-h-11 items-center justify-center border-b-2 border-transparent px-1 text-[13.5px] font-medium text-r-muted transition hover:text-r-ink data-[active]:border-r-accent data-[active]:text-r-ink'

function External({
  href,
  children,
  className,
  'data-testid': testId,
}: {
  href: string
  children: React.ReactNode
  className?: string
  'data-testid': string
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" data-testid={testId} className={className ?? textLink}>
      {children}
    </a>
  )
}

function Notice({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  const { t } = useLingui()
  return (
    <div className="space-y-3 py-2" role="status" data-testid="lookup-notice">
      <p>{children}</p>
      {onRetry && (
        <button type="button" data-testid="lookup-retry" onClick={onRetry} className={secondary}>
          {t`Retry`}
        </button>
      )}
    </div>
  )
}

function SignedOut({ currentHref }: { currentHref: string }) {
  const { t } = useLingui()
  return (
    <div className="space-y-3 py-2">
      <p>{t(SIGNED_OUT_TEXT)}</p>
      <Link to="/login" search={{ next: currentHref }} data-testid="lookup-sign-in" className={primary}>
        {t`Sign in`}
      </Link>
    </div>
  )
}

/** Asks for a key; where the device can translate instead, says so, and the device's download comes first. */
function NoKey({ provider, device = false }: { provider: AiProvider; device?: boolean }) {
  const { t } = useLingui()
  return (
    <div className="space-y-3 py-2">
      <div>
        <p>{t(noKeyText(provider))}</p>
        {device && <p>{t(NO_KEY_DEVICE_TEXT)}</p>}
      </div>
      <Link to="/account/api-keys" data-testid="lookup-add-key" className={device ? secondary : primary}>
        {t`Add a key`}
      </Link>
    </div>
  )
}

function Shown({ notice, onRetry }: { notice: NoticeText; onRetry: () => void }) {
  const { t } = useLingui()
  return <Notice onRetry={notice.retry ? onRetry : undefined}>{t(notice.text)}</Notice>
}

function WordFailure({
  source,
  problem,
  retryAt,
  onRetry,
  currentHref,
}: {
  source: WordSource
  problem: WordProblem
  retryAt?: Date
  onRetry: () => void
  currentHref: string
}) {
  const { i18n } = useLingui()
  if (problem === 'signed_out') return <SignedOut currentHref={currentHref} />
  return <Shown notice={wordNotice(source, problem, retryAt, i18n.locale)} onRetry={onRetry} />
}

function Credit({ source, href, label }: { source: WordSource; href: string; label: string }) {
  const name = SOURCE_NAME[source]
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-r-line pt-3 text-[13px]">
      <span className="text-r-muted">
        <Trans>From {name} · CC BY-SA</Trans>
      </span>
      <External href={href} data-testid={source === 'dictionary' ? 'lookup-open-wiktionary' : 'lookup-open-wikipedia'}>
        {label}
      </External>
    </div>
  )
}

/** Under a dictionary answer the card saved: that it is in the reader's words, with Remove, or that it was removed. */
function SavedLine({ saved }: { saved: SavedWord }) {
  const { t } = useLingui()
  const toast = useToast()
  const remove = async () => {
    if (!(await saved.remove())) toast(t`Couldn’t remove the word`)
  }
  return (
    <div
      data-testid="lookup-word-saved"
      className="mt-3 flex flex-wrap items-center justify-between gap-x-4 text-[13px] text-r-muted"
    >
      <span role="status">{saved.state === 'removed' ? t`Removed from your words.` : t`Saved to your words`}</span>
      {saved.state !== 'removed' && (
        <button
          type="button"
          data-testid="lookup-word-remove"
          disabled={saved.state === 'removing'}
          onClick={remove}
          className={cn(
            textLink,
            'inline-flex min-h-11 cursor-pointer items-center disabled:cursor-not-allowed disabled:opacity-45',
          )}
        >
          {t`Remove`}
        </button>
      )}
    </div>
  )
}

function DictionaryAnswer({
  entry,
  bookLang,
  onLemma,
  saved,
}: {
  entry: DictionaryEntry
  bookLang: string
  onLemma: (lemma: string) => void
  saved: SavedWord | null
}) {
  const { t, i18n } = useLingui()
  return (
    <div data-testid="lookup-answer">
      {entry.otherLanguage && (
        <p className="mb-2 text-r-muted">
          {t(otherLanguageText(languageName(primaryLanguage(bookLang), i18n.locale), entry.languageName))}
        </p>
      )}
      <div className="space-y-3" lang={entry.language}>
        {entry.senses.map((sense) => (
          <section key={sense.partOfSpeech}>
            <h3 className="font-semibold" lang="en">
              {sense.partOfSpeech}
            </h3>
            <ol className="mt-1 list-decimal space-y-1.5 pl-5">
              {sense.definitions.map((definition, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: definitions are a fixed list per answer, in order
                <li key={i}>
                  {definition.text}
                  {definition.lemma && <LemmaButton lemma={definition.lemma} onLemma={onLemma} />}
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
      {saved && <SavedLine saved={saved} />}
      <Credit source="dictionary" href={entry.url} label={t`Open in Wiktionary`} />
    </div>
  )
}

/** Looks up the word a definition points to, such as “run” for “ran”. */
function LemmaButton({ lemma, onLemma }: { lemma: string; onLemma: (lemma: string) => void }) {
  const { t, i18n } = useLingui()
  return (
    <>
      {' '}
      <button
        type="button"
        data-testid="lookup-lemma"
        data-key={lemma}
        onClick={() => onLemma(lemma)}
        className={cn(textLink, 'cursor-pointer')}
        lang={i18n.locale}
      >
        {t`Look up “${lemma}”`}
      </button>
    </>
  )
}

function WordPanel({
  source,
  loaded,
  term,
  bookLang,
  saved,
  onLemma,
  onRetry,
  currentHref,
}: {
  source: WordSource
  loaded: Loaded<WordAnswer, WordProblem> | null
  term: string
  bookLang: string
  saved: SavedWord | null
  onLemma: (lemma: string) => void
  onRetry: () => void
  currentHref: string
}) {
  const { t } = useLingui()
  if (!loaded || loaded.status === 'loading')
    return (
      <p data-testid="lookup-loading" className="py-2 text-r-muted">
        {t`Looking it up…`}
      </p>
    )
  if (!loaded.ok)
    return (
      <WordFailure
        source={source}
        problem={loaded.problem}
        retryAt={loaded.retryAt}
        onRetry={onRetry}
        currentHref={currentHref}
      />
    )
  const answer = loaded.value
  if (answer.state === 'not-found')
    return source === 'dictionary' ? (
      <div data-testid="lookup-not-found" className="space-y-1 py-2">
        <p>{t(noEntryText(term))}</p>
        <p className="text-r-muted">{t(NO_ENTRY_HINT)}</p>
      </div>
    ) : (
      <div data-testid="lookup-not-found" className="space-y-3 py-2">
        <p>{t(noArticleText(term))}</p>
        {answer.searchUrl && (
          <External href={answer.searchUrl} data-testid="lookup-search-wikipedia" className={secondary}>
            {t`Search Wikipedia`}
          </External>
        )}
      </div>
    )
  if (answer.state === 'ambiguous')
    return (
      <div data-testid="lookup-ambiguous" className="space-y-3 py-2">
        <p>{t(ambiguousText(answer.title))}</p>
        <External href={answer.url} data-testid="lookup-wikipedia-choices" className={secondary}>
          {t`See the choices on Wikipedia`}
        </External>
      </div>
    )
  if (answer.source === 'dictionary')
    return (
      <DictionaryAnswer
        entry={answer}
        bookLang={bookLang}
        onLemma={onLemma}
        saved={saved?.term === term ? saved : null}
      />
    )
  return (
    <div data-testid="lookup-answer" lang={primaryLanguage(bookLang)}>
      <h3 className="font-semibold">{answer.title}</h3>
      {answer.description && <p className="text-r-muted">{answer.description}</p>}
      <p className="mt-2">{answer.extract}</p>
      <Credit source="wikipedia" href={answer.url} label={t`Read on Wikipedia`} />
    </div>
  )
}

function TranslateFailure({
  problem,
  retryAt,
  onRetry,
  currentHref,
  provider,
}: {
  problem: TranslateProblem
  retryAt?: Date
  onRetry: () => void
  currentHref: string
  provider: AiProvider
}) {
  const { i18n } = useLingui()
  if (problem === 'signed_out') return <SignedOut currentHref={currentHref} />
  if (problem === 'no_key') return <NoKey provider={provider} />
  if (problem === 'key_rejected') return <KeyRejected provider={provider} />
  return <Shown notice={translateNotice(problem, retryAt, provider, i18n.locale)} onRetry={onRetry} />
}

/** Says the provider or endpoint turned the reader's key down, with a link to where they change it. */
function KeyRejected({ provider }: { provider: AiProvider }) {
  if (provider === 'compatible')
    return (
      <Notice>
        <Trans>
          Your endpoint rejected your key. Check it on the{' '}
          <Link to="/account/api-keys" data-testid="lookup-api-keys" className={textLink}>
            API keys page
          </Link>
          .
        </Trans>
      </Notice>
    )
  const name = providerName(provider)
  return (
    <Notice>
      <Trans>
        {name} rejected your key. Check it on the{' '}
        <Link to="/account/api-keys" data-testid="lookup-api-keys" className={textLink}>
          API keys page
        </Link>
        .
      </Trans>
    </Notice>
  )
}

/**
 * The translation the card shows now, from whichever way it translates, once it has come; null before then, after a
 * failure and for a word.
 */
function translationShown(lookup: LookupState): string | null {
  const { to, translateWith } = lookup
  const text = translationText(lookup.target, lookup.term)
  if (translateWith === 'device') {
    const loaded = lookup.store.deviceTranslation(primaryLanguage(lookup.lang), to, text)
    return loaded?.status === 'done' && loaded.ok ? loaded.value : null
  }
  const loaded = translateWith === 'key' ? lookup.store.translation(to, text) : null
  return loaded?.status === 'done' && loaded.ok ? loaded.value.translation : null
}

/** A passage's paragraphs, each above its translation, when the translation's paragraphs line up with them. */
function pairsShown(lookup: LookupState): ParagraphPair[] | null {
  const { target } = lookup
  const shown = target?.kind === 'passage' ? translationShown(lookup) : null
  return target && shown ? pairParagraphs(target.text, shown) : null
}

function Translation({
  text,
  credit,
  lang,
  lookup,
  byModel = false,
}: {
  text: string
  credit: string
  lang: TranslateLanguage
  lookup: LookupState
  /** Whether the reader's AI model wrote it, so it can be reported, and not the device's own translator. */
  byModel?: boolean
}) {
  const { t } = useLingui()
  const pairs = pairsShown(lookup)
  const toast = useToast()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      toast(t`Copied`)
    } catch {
      toast(t`Couldn’t copy the translation`)
    }
  }
  return (
    <div>
      {pairs ? (
        <div data-testid="lookup-translation" className="space-y-4">
          {pairs.map((pair, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the paragraphs of one fixed answer, in order
            <div key={i} data-testid="lookup-translation-pair" className="space-y-1">
              <p lang={lookup.lang} dir="auto" className="font-serif text-r-muted">
                {pair.original}
              </p>
              <p lang={lang} dir="auto">
                {pair.translation}
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div lang={lang} dir="auto" data-testid="lookup-translation" className="space-y-2">
          {text.split(/\n+/).map((paragraph, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the paragraphs of one fixed answer, in order
            <p key={i}>{paragraph}</p>
          ))}
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-r-line pt-3 text-[13px]">
        <span className="text-r-muted" data-testid="lookup-translated-by">
          {credit}
        </span>
        <span className="flex items-center gap-2">
          {byModel && <ReportAnswer key={text} surface="lookup" text={text} />}
          <button type="button" data-testid="lookup-copy" className={secondary} onClick={copy}>
            <Copy className="size-4" aria-hidden />
            {t`Copy`}
          </button>
        </span>
      </div>
    </div>
  )
}

function Translating() {
  const { t } = useLingui()
  return (
    <p data-testid="lookup-loading" className="py-2 text-r-muted">
      {t`Translating…`}
    </p>
  )
}

const translating = <Translating />

/**
 * How much of the model has downloaded. It takes the place of the button that started the download, so it takes that
 * button's focus too, rather than leaving focus on the page. It is no live region: each percent would be read out.
 */
function DownloadProgress({ loaded, focus }: { loaded: number; focus: boolean }) {
  const { t, i18n } = useLingui()
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (focus) ref.current?.focus()
  }, [focus])
  return (
    <p ref={ref} tabIndex={-1} data-testid="lookup-device-progress" className="py-2 text-r-muted outline-none">
      {t(downloadingText(loaded, i18n.locale))}
    </p>
  )
}

/** The device's translation, or, before its model is on the device, the tap that downloads it. */
function DeviceBody({ lookup, to, hasKey }: { lookup: LookupState; to: TranslateLanguage; hasKey: boolean }) {
  const { t, i18n } = useLingui()
  const [tapped, setTapped] = useState(false)
  const from = primaryLanguage(lookup.lang)
  const text = translationText(lookup.target, lookup.term)
  const toName = languageName(to, i18n.locale)
  if (lookup.device === 'unavailable')
    return <Notice>{t(deviceUnavailableText(languageName(from, i18n.locale), toName))}</Notice>
  const translation = lookup.store.deviceTranslation(from, to, text)
  if (!translation) {
    if (lookup.device === 'available') return translating
    return (
      <div className="space-y-3">
        {!hasKey && <NoKey provider={providerFor(lookup.setup)} device />}
        <p>{t(deviceDownloadText(toName))}</p>
        <button
          type="button"
          data-testid="lookup-device-download"
          className={primary}
          onClick={() => {
            setTapped(true)
            lookup.download()
          }}
        >
          {t`Download and translate`}
        </button>
      </div>
    )
  }
  if (translation.status === 'loading') {
    const loaded = text ? lookup.store.progress(deviceKey(from, to, text)) : null
    if (loaded === null || loaded >= 1) return translating
    return <DownloadProgress loaded={loaded} focus={tapped} />
  }
  if (!translation.ok) return <Shown notice={DEVICE_FAILED} onRetry={() => lookup.store.retry()} />
  return <Translation text={translation.value} credit={t(DEVICE_CREDIT_TEXT)} lang={to} lookup={lookup} />
}

function TranslateBody({ lookup, currentHref }: { lookup: LookupState; currentHref: string }) {
  const { t } = useLingui()
  const { setup, to, translateWith } = lookup
  const provider = providerFor(setup)
  if (setup === null) return translating
  if (!setup.signedIn) return <SignedOut currentHref={currentHref} />
  if (translateWith === null) return <NoKey provider={provider} />
  if (!to)
    return (
      <p data-testid="lookup-choose-language" className="py-2">
        {t`Choose a language to translate into.`}
      </p>
    )
  if (translateWith === 'checking') return translating
  if (translateWith === 'device') return <DeviceBody lookup={lookup} to={to} hasKey={setup.hasKey} />
  const translation = lookup.store.translation(to, translationText(lookup.target, lookup.term))
  if (!translation || translation.status === 'loading') return translating
  if (!translation.ok)
    return (
      <TranslateFailure
        problem={translation.problem}
        retryAt={translation.retryAt}
        onRetry={() => lookup.store.retry()}
        currentHref={currentHref}
        provider={provider}
      />
    )
  const { model } = translation.value
  const credit = t(translatedByText(isAiModel(model) ? aiModelName(model) : model, provider))
  return <Translation text={translation.value.translation} credit={credit} lang={to} lookup={lookup} byModel />
}

/** Where the reader has a key and the browser can translate the pair: which of the two translates. */
function EngineChoice({ lookup, setup }: { lookup: LookupState; setup: Extract<Setup, { signedIn: true }> }) {
  const { t } = useLingui()
  const id = useId()
  const model = setup.provider === 'compatible' ? (setup.endpointModel ?? t`Your endpoint`) : aiModelName(setup.model)
  const choices: [TranslateEngine, string][] = [
    ['key', t(keyChoiceText(model, setup.provider))],
    ['device', t`This device`],
  ]
  return (
    <div role="radiogroup" aria-labelledby={`${id}-engine`}>
      <span id={`${id}-engine`} className="block text-[13px] font-medium text-r-muted">
        {t`Translate with`}
      </span>
      <div className="flex flex-wrap gap-x-4">
        {choices.map(([engine, label]) => (
          <label key={engine} className="inline-flex min-h-11 min-w-0 items-center gap-2 text-[14px]">
            <input
              type="radio"
              name={`${id}-engine`}
              value={engine}
              checked={lookup.translateWith === engine}
              onChange={() => lookup.chooseEngine(engine)}
              className="size-4 shrink-0 accent-r-accent"
              data-testid="lookup-engine"
              data-key={engine}
            />
            <span className="break-words">{label}</span>
          </label>
        ))}
      </div>
    </div>
  )
}

function TranslatePanel({ lookup, currentHref }: { lookup: LookupState; currentHref: string }) {
  const { t, i18n } = useLingui()
  const { to, setup, device, translateWith } = lookup
  const options = translateOptionsIn(i18n.locale)
  /** Offered where the device can translate the pair, and where the reader chose it and it can't, to choose again. */
  const choosing =
    setup?.signedIn === true &&
    setup.hasKey &&
    device !== null &&
    (device !== 'unavailable' || translateWith === 'device')
  return (
    <div className="space-y-3">
      <label className="block">
        <span className="mb-1 block text-[13px] font-medium text-r-muted">{t`Translate to`}</span>
        <select
          data-testid="lookup-language"
          value={to ?? ''}
          onChange={(event) => {
            const choice = event.target.value as TranslateLanguage
            if (!choice) return
            writeTarget(choice)
            lookup.dispatch({ type: 'to', to: choice })
          }}
          className="h-11 w-full rounded-xl border border-r-line bg-r-paper px-3 text-[14.5px] text-r-ink focus-visible:outline-2 focus-visible:outline-r-accent"
        >
          {!to && <option value="">{t`Choose a language`}</option>}
          {options.map((option) => (
            <option key={option.code} value={option.code}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {choosing && <EngineChoice lookup={lookup} setup={setup} />}
      <p className="text-[13px] text-r-muted" data-testid="lookup-privacy">
        {t(translateWith === 'device' ? DEVICE_PRIVACY_TEXT : translatePrivacyText(providerFor(setup)))}
      </p>
      <TranslateBody lookup={lookup} currentHref={currentHref} />
    </div>
  )
}

function QuotedPassage({ text }: { text: string }) {
  const { t } = useLingui()
  const [more, setMore] = useState(false)
  return (
    <div className="mb-3">
      <blockquote className={cn('border-l-2 border-r-line pl-3 font-serif text-r-muted', !more && 'line-clamp-4')}>
        {text}
      </blockquote>
      <button
        type="button"
        data-testid="lookup-show-more"
        onClick={() => setMore((m) => !m)}
        className={cn(textLink, 'mt-1 text-[13px]')}
      >
        {more ? t`Show less` : t`Show more`}
      </button>
    </div>
  )
}

interface BodyProps {
  lookup: LookupState
  signedIn: boolean
  bookLang: string
  currentHref: string
  explainDisabled: boolean
  onExplain: (term: string, quote: string) => void
  Title: ElementType
  Close: ElementType
  headingRef: React.RefObject<HTMLHeadingElement | null>
}

function CardHeader({
  passage,
  term,
  bookLang,
  Title,
  Close,
  headingRef,
}: {
  passage: boolean
  term: string | null
  bookLang: string
  Title: ElementType
  Close: ElementType
  headingRef: React.RefObject<HTMLHeadingElement | null>
}) {
  const { t } = useLingui()
  return (
    <div className="mb-2 flex items-start justify-between gap-2">
      <Title
        ref={headingRef}
        data-testid="lookup-title"
        tabIndex={-1}
        lang={passage ? undefined : bookLang}
        className={cn(
          'min-w-0 pt-1.5 break-words outline-none',
          passage ? 'font-sans text-[16px] font-semibold' : 'font-serif text-[22px] font-semibold',
        )}
      >
        {passage ? t`Translate passage` : term}
      </Title>
      <Close
        data-testid="lookup-close"
        aria-label={t`Close`}
        className="grid size-11 shrink-0 place-items-center rounded-full transition hover:bg-r-line eink:hover:bg-transparent"
      >
        <X className="size-5" aria-hidden />
      </Close>
    </div>
  )
}

function WordTabs({
  lookup,
  signedIn,
  bookLang,
  currentHref,
  context,
  explainDisabled,
  onExplain,
}: {
  lookup: LookupState
  signedIn: boolean
  bookLang: string
  currentHref: string
  context: string | null
  explainDisabled: boolean
  onExplain: (term: string, quote: string) => void
}) {
  const { t } = useLingui()
  const { term } = lookup
  const panel = (source: WordSource) =>
    signedIn ? (
      <WordPanel
        source={source}
        loaded={lookup.store.word(source, lookup.lang, term)}
        term={term ?? ''}
        bookLang={bookLang}
        saved={lookup.saved}
        onLemma={(lemma) => lookup.dispatch({ type: 'lemma', lemma })}
        onRetry={() => lookup.store.retry()}
        currentHref={currentHref}
      />
    ) : (
      <SignedOut currentHref={currentHref} />
    )

  return (
    <>
      <Tabs.Root
        value={lookup.tab}
        onValueChange={(value) => lookup.dispatch({ type: 'tab', tab: value as LookupTab })}
      >
        <Tabs.List className="mb-3 grid grid-cols-3 border-b border-r-line">
          <Tabs.Tab value="dictionary" data-testid="lookup-tab" data-key="dictionary" className={tabClass}>
            {t`Dictionary`}
          </Tabs.Tab>
          <Tabs.Tab value="wikipedia" data-testid="lookup-tab" data-key="wikipedia" className={tabClass}>
            {SOURCE_NAME.wikipedia}
          </Tabs.Tab>
          <Tabs.Tab value="translate" data-testid="lookup-tab" data-key="translate" className={tabClass}>
            {t`Translate`}
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="dictionary" className="outline-none">
          {lookup.tab === 'dictionary' && panel('dictionary')}
        </Tabs.Panel>
        <Tabs.Panel value="wikipedia" className="outline-none">
          {lookup.tab === 'wikipedia' && panel('wikipedia')}
        </Tabs.Panel>
        <Tabs.Panel value="translate" className="outline-none">
          {lookup.tab === 'translate' &&
            (signedIn ? (
              <TranslatePanel lookup={lookup} currentHref={currentHref} />
            ) : (
              <SignedOut currentHref={currentHref} />
            ))}
        </Tabs.Panel>
      </Tabs.Root>
      <div className="mt-4 border-t border-r-line pt-3">
        <button
          type="button"
          data-testid="lookup-explain"
          disabled={explainDisabled}
          title={explainDisabled ? t`Wait for the current answer to finish` : undefined}
          onClick={() => term && onExplain(term, context ?? term)}
          className={cn(secondary, 'disabled:cursor-not-allowed disabled:opacity-45')}
        >
          <Lightbulb className="size-4 text-r-accent" aria-hidden />
          {t`Explain in context`}
        </button>
        <p className="mt-1.5 text-[13px] text-r-muted">{t(explainUsesText(providerFor(lookup.setup)))}</p>
      </div>
    </>
  )
}

function CardBody({
  lookup,
  signedIn,
  bookLang,
  currentHref,
  explainDisabled,
  onExplain,
  Title,
  Close,
  headingRef,
}: BodyProps) {
  const { target, term } = lookup
  if (!target) return null
  const passage = target.kind === 'passage'
  return (
    <>
      <CardHeader
        passage={passage}
        term={term}
        bookLang={bookLang}
        Title={Title}
        Close={Close}
        headingRef={headingRef}
      />
      {passage ? (
        <>
          {!pairsShown(lookup) && <QuotedPassage text={target.text} />}
          {signedIn ? (
            <TranslatePanel lookup={lookup} currentHref={currentHref} />
          ) : (
            <SignedOut currentHref={currentHref} />
          )}
        </>
      ) : (
        <WordTabs
          lookup={lookup}
          signedIn={signedIn}
          bookLang={bookLang}
          currentHref={currentHref}
          context={target.context}
          explainDisabled={explainDisabled}
          onExplain={onExplain}
        />
      )}
    </>
  )
}

const pageFocus = () => {
  document.getElementById('reader-content')?.focus({ preventScroll: true })
  return false
}

export function LookupCard({
  lookup,
  signedIn,
  bookLang,
  tone,
  desktop,
  currentHref,
  explainDisabled,
  onExplain,
}: {
  lookup: LookupState
  signedIn: boolean
  bookLang: string
  tone: Tone
  desktop: boolean
  currentHref: string
  explainDisabled: boolean
  onExplain: (term: string, quote: string) => void
}) {
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const open = lookup.target !== null
  const rect = lookup.target?.rect ?? null
  const body = (Title: ElementType, Close: ElementType) => (
    <CardBody
      lookup={lookup}
      signedIn={signedIn}
      bookLang={bookLang}
      currentHref={currentHref}
      explainDisabled={explainDisabled}
      onExplain={onExplain}
      Title={Title}
      Close={Close}
      headingRef={headingRef}
    />
  )
  const text = 'font-sans text-[14.5px] leading-relaxed text-r-ink'

  if (!desktop)
    return (
      <BottomSheet
        open={open}
        onOpenChange={(next) => !next && lookup.dispatch({ type: 'close' })}
        tone={tone}
        initialFocus={headingRef}
        finalFocus={pageFocus}
        chrome
        data-testid="lookup-card"
        className={cn(
          'max-h-[70dvh] max-w-[640px] overflow-y-auto bg-r-paper px-5 pt-3 pb-[calc(20px+env(safe-area-inset-bottom))]',
          text,
        )}
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-r-line" aria-hidden />
        {body(Drawer.Title, Drawer.Close)}
      </BottomSheet>
    )

  const playerH =
    typeof document === 'undefined'
      ? 0
      : Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--player-h')) || 0
  return (
    <Popover.Root open={open} onOpenChange={(next) => !next && lookup.dispatch({ type: 'close' })}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={rect ? { getBoundingClientRect: () => rect } : null}
          side="top"
          align="center"
          sideOffset={10}
          collisionPadding={{ top: 12, right: 12, left: 12, bottom: playerH + 12 }}
          className="z-[70]"
        >
          <Popover.Popup
            data-tone={tone}
            data-chrome
            data-testid="lookup-card"
            initialFocus={headingRef}
            finalFocus={pageFocus}
            className={cn(
              'max-h-[60vh] w-[min(360px,calc(100vw-24px))] overflow-y-auto rounded-2xl border border-r-line bg-r-paper px-4 pt-2 pb-4 shadow-[0_18px_40px_-14px_rgba(18,28,58,.35)] outline-none',
              text,
            )}
          >
            {body(Popover.Title, Popover.Close)}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
