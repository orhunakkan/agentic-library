import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { TAB_MESSAGE } from '~/client/features/reader/TabNotice'
import type { PagePosition } from '~/shared/content/position'
import { positionOf, type ReaderView } from '~/shared/content/reader-view'
import { providerName } from '~/shared/lib/ai-models'
import type { XrayEstimate, XrayState } from '~/shared/xray/contract'
import { XrayIndex } from './XrayIndex'
import { buildCurrentXray, buildXray, deleteXray, loadXray, type XrayProblem } from './xray-client'
import { type BuildEnd, runBuild } from './xray-loop'
import { chaptersLabel, xrayProblemText } from './xray-view'

const primary =
  'inline-flex min-h-11 items-center rounded-xl bg-r-accent px-5 text-[14.5px] font-semibold text-r-paper transition hover:brightness-105 disabled:opacity-60'
const secondary =
  'inline-flex min-h-10 items-center rounded-xl border border-r-line px-4 text-[13.5px] font-medium text-r-ink transition hover:bg-r-line/50 eink:hover:bg-transparent'
const textButton = 'text-[13.5px] font-medium text-r-accent underline-offset-2 hover:underline'

type Loaded = { state: 'loading' } | { state: 'failed'; problem: XrayProblem } | { state: 'ready'; data: XrayState }

/**
 * The tab's X-Ray: loaded when the tab opens and again when the reader's chapter changes, built on request in a loop
 * the reader can stop, and deleted on request. A page turned with the tab open refreshes it quietly, since what it may
 * show stops at the page. The hook lives beside the tab, not in a .ts file of its own, so the
 * unit coverage floor counts only the logic it calls, which the unit tests cover.
 */
function useXray(view: ReaderView, signedIn: boolean) {
  const book = view.book.slug
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [ended, setEnded] = useState<BuildEnd | null>(null)
  const [adding, setAdding] = useState(false)
  const position = useRef<PagePosition>(positionOf(view))
  position.current = positionOf(view)
  const stopper = useRef<AbortController | null>(null)

  /** What the last load was for: a new chapter, book or attempt shows "Loading"; a new page only refreshes. */
  const lastLoad = useRef<string | null>(null)
  const busy = useRef(false)
  busy.current = progress !== null || adding

  // biome-ignore lint/correctness/useExhaustiveDependencies: the page is in canonicalPath; `attempt` retries.
  useEffect(() => {
    if (!signedIn) return
    const key = `${book}:${view.chapterIndex}:${attempt}`
    const quiet = lastLoad.current === key
    if (quiet && busy.current) return
    lastLoad.current = key
    let current = true
    if (!quiet) setLoaded({ state: 'loading' })
    void loadXray(book, position.current).then((result) => {
      if (!current) return
      if (result.ok) setLoaded({ state: 'ready', data: result.value })
      else if (!quiet) setLoaded({ state: 'failed', problem: result.problem })
    })
    return () => {
      current = false
    }
  }, [book, signedIn, view.chapterIndex, view.canonicalPath, attempt])

  useEffect(() => () => stopper.current?.abort(), [])

  const show = (data: XrayState) => setLoaded({ state: 'ready', data })

  async function build(missing: number) {
    const stop = new AbortController()
    stopper.current = stop
    setEnded(null)
    const end = await runBuild({
      missing,
      build: (signal) => buildXray(book, position.current, signal),
      signal: stop.signal,
      onState: show,
      onProgress: (done, total) => setProgress({ done, total }),
    })
    setProgress(null)
    setEnded(end)
  }

  /** Adds the reader's chapter up to their page: one request, which the reader started, so it isn't a loop. */
  async function buildCurrent() {
    setEnded(null)
    setAdding(true)
    const result = await buildCurrentXray(book, position.current)
    setAdding(false)
    if (!result.ok) setEnded({ problem: result.problem, retryAt: null })
    else {
      show(result.value)
      if (result.value.stopped) setEnded({ problem: result.value.stopped.error, retryAt: result.value.stopped.retryAt })
    }
  }

  async function remove() {
    setEnded(null)
    const result = await deleteXray(book, position.current)
    if (result.ok) show(result.value)
    else setEnded({ problem: result.problem, retryAt: null })
  }

  return {
    loaded,
    progress,
    adding,
    ended,
    position: () => position.current,
    positionKey: view.canonicalPath,
    retry: () => setAttempt((n) => n + 1),
    build,
    buildCurrent,
    stop: () => stopper.current?.abort(),
    remove,
  }
}

/** Where building sends the chapters, as the reader is told before they first press Build. */
function buildIntro(estimate: XrayEstimate): MessageDescriptor {
  const { modelName, tokens } = estimate
  if (estimate.provider === 'compatible')
    return msg`${plural(tokens, {
      one: `Building it sends those chapters to ${modelName} on your endpoint: about # token.`,
      other: `Building it sends those chapters to ${modelName} on your endpoint: about # tokens.`,
    })}`
  const provider = providerName(estimate.provider)
  return msg`${plural(tokens, {
    one: `Building it sends those chapters to ${modelName} on your ${provider} key: about # token.`,
    other: `Building it sends those chapters to ${modelName} on your ${provider} key: about # tokens.`,
  })}`
}

/** Where adding the missing chapters sends them: a sentence for one chapter and one for several. */
function updateEstimate(estimate: XrayEstimate, chapters: number): MessageDescriptor {
  const { modelName, tokens } = estimate
  if (estimate.provider === 'compatible') {
    if (chapters === 1)
      return msg`${plural(tokens, {
        one: `Sends it to ${modelName} on your endpoint: about # token.`,
        other: `Sends it to ${modelName} on your endpoint: about # tokens.`,
      })}`
    return msg`${plural(tokens, {
      one: `Sends them to ${modelName} on your endpoint: about # token.`,
      other: `Sends them to ${modelName} on your endpoint: about # tokens.`,
    })}`
  }
  const provider = providerName(estimate.provider)
  if (chapters === 1)
    return msg`${plural(tokens, {
      one: `Sends it to ${modelName} on your ${provider} key: about # token.`,
      other: `Sends it to ${modelName} on your ${provider} key: about # tokens.`,
    })}`
  return msg`${plural(tokens, {
    one: `Sends them to ${modelName} on your ${provider} key: about # token.`,
    other: `Sends them to ${modelName} on your ${provider} key: about # tokens.`,
  })}`
}

function Problem({ text, apiKeys = false }: { text: string; apiKeys?: boolean }) {
  const { t } = useLingui()
  return (
    <div role="alert" className="space-y-2 rounded-xl border border-r-line px-3 py-2.5 text-[13.5px] leading-relaxed">
      <p data-testid="xray-problem">{text}</p>
      {apiKeys && (
        <Link to="/account/api-keys" data-testid="xray-api-keys" className={textButton}>
          {t`Go to API keys`}
        </Link>
      )}
    </div>
  )
}

function DeleteXray({ onDelete }: { onDelete: () => void }) {
  const { t } = useLingui()
  const [confirming, setConfirming] = useState(false)
  if (!confirming)
    return (
      <button type="button" data-testid="xray-delete" onClick={() => setConfirming(true)} className={textButton}>
        {t`Delete X-Ray for this book`}
      </button>
    )
  return (
    <div className="space-y-2">
      <p className="text-[13.5px] leading-relaxed">
        {t`Delete this book’s X-Ray? You can build it again, at the same cost.`}
      </p>
      <div className="flex gap-2">
        <button type="button" data-testid="xray-delete-confirm" onClick={onDelete} className={secondary}>
          {t`Delete`}
        </button>
        <button
          type="button"
          data-testid="xray-delete-cancel"
          onClick={() => setConfirming(false)}
          className={secondary}
        >
          {t`Cancel`}
        </button>
      </div>
    </div>
  )
}

/** What the tab says of the reader's chapter: built whole, built up to a page, or not yet. */
function currentText(current: XrayState['current']): MessageDescriptor {
  if (current.builtWhole) return msg`This chapter is built. Its entries appear when you finish it again.`
  const { builtTo } = current
  if (!builtTo) return msg`Entries from this chapter appear when you finish it, or add it now up to your page.`
  return current.upToDate
    ? msg`This chapter is in X-Ray up to ${builtTo}, the page you’re on.`
    : msg`This chapter is in X-Ray up to ${builtTo}.`
}

/**
 * The reader's chapter: added only when they ask, one call each time, since it changes with every page they turn.
 */
function CurrentChapter({
  data,
  canAdd,
  adding,
  onAdd,
}: {
  data: XrayState
  canAdd: boolean
  adding: boolean
  onAdd: () => void
}) {
  const { t } = useLingui()
  const { current } = data
  if (current.tokens === 0) return null
  const { tokens } = current
  const addingCost = t`${plural(tokens, { one: 'Adding it sends about # token.', other: 'Adding it sends about # tokens.' })}`
  const canExtend = canAdd && !current.upToDate && !current.builtWhole
  return (
    <div className="space-y-2 rounded-xl bg-r-paper/60 eink:bg-r-paper px-3 py-2.5">
      <p data-testid="xray-current" className="text-[13px] leading-relaxed text-r-muted">
        {t(currentText(current))}
        {canExtend && ` ${addingCost}`}
      </p>
      {adding ? (
        <p data-testid="xray-adding" role="status" className="text-[13.5px] font-medium">
          {t`Adding this chapter…`}
        </p>
      ) : (
        canExtend && (
          <button type="button" data-testid="xray-build-current" onClick={onAdd} className={secondary}>
            {t`Add this chapter up to your page`}
          </button>
        )
      )}
    </div>
  )
}

function BuildControls({
  data,
  fresh,
  canBuild,
  progress,
  onBuild,
  onStop,
}: {
  data: XrayState
  fresh: boolean
  canBuild: boolean
  progress: { done: number; total: number } | null
  onBuild: () => void
  onStop: () => void
}) {
  const { t } = useLingui()
  if (progress) {
    const chapter = progress.done + 1
    const { total } = progress
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl bg-r-paper/60 eink:bg-r-paper px-3 py-2.5">
        <p data-testid="xray-progress" role="status" className="text-[14px] font-medium tabular">
          {t`Chapter ${chapter} of ${total}`}
        </p>
        <button type="button" data-testid="xray-stop" onClick={onStop} className={secondary}>
          {t`Stop`}
        </button>
      </div>
    )
  }
  if (!canBuild || data.missing.length === 0) return null
  if (fresh) {
    return (
      <button type="button" data-testid="xray-build" onClick={onBuild} className={primary}>
        {t`Build X-Ray`}
      </button>
    )
  }
  return (
    <div className="space-y-1.5">
      <button type="button" data-testid="xray-update" onClick={onBuild} className={secondary}>
        {t(chaptersLabel(data.missing))}
      </button>
      <p data-testid="xray-update-estimate" className="text-[12.5px] leading-relaxed text-r-muted">
        {t(updateEstimate(data.estimate, data.missing.length))}
      </p>
    </div>
  )
}

export function XrayTab({
  view,
  signedIn,
  onNavigate,
}: {
  view: ReaderView
  signedIn: boolean
  onNavigate?: () => void
}) {
  const { t, i18n } = useLingui()
  const xray = useXray(view, signedIn)
  if (!signedIn)
    return (
      <div className="space-y-3 px-2 py-4 text-[14px] leading-relaxed">
        <p>{t`Sign in to build an X-Ray of this book.`}</p>
        <Link to="/login" data-testid="xray-sign-in" search={{ next: view.canonicalPath }} className={primary}>
          {t`Sign in`}
        </Link>
      </div>
    )
  const { loaded, progress, adding, ended } = xray
  if (loaded.state === 'loading')
    return (
      <p data-testid="xray-loading" className={TAB_MESSAGE}>
        {t`Loading X-Ray…`}
      </p>
    )
  if (loaded.state === 'failed')
    return (
      <div className="space-y-3 px-2 py-4">
        <Problem text={t(xrayProblemText(loaded.problem, 'anthropic'))} />
        <button type="button" data-testid="xray-retry" onClick={xray.retry} className={secondary}>
          {t`Try again`}
        </button>
      </div>
    )

  const { data } = loaded
  const provider = data.estimate.provider
  const fresh = data.built.length === 0 && data.entries.length === 0 && data.current.builtTo === null
  const canBuild = data.canBuild && !progress && !adding
  return (
    <div className="space-y-5 px-2 pt-2 pb-4">
      {fresh && (
        <p data-testid="xray-intro" className="text-[14px] leading-relaxed text-r-ink">
          {t`X-Ray lists the people, places and terms in the chapters you’ve read.`}{' '}
          {data.missing.length > 0 ? t(buildIntro(data.estimate)) : t`Finish this chapter to build it.`}
        </p>
      )}
      {!data.canBuild && <Problem text={t(xrayProblemText('no_key', provider))} apiKeys />}
      {ended?.problem && <Problem text={t(xrayProblemText(ended.problem, provider, ended.retryAt, i18n.locale))} />}
      <BuildControls
        data={data}
        fresh={fresh}
        canBuild={canBuild}
        progress={progress}
        onBuild={() => void xray.build(data.missing.length)}
        onStop={xray.stop}
      />
      {data.entries.length > 0 && (
        <XrayIndex
          entries={data.entries}
          book={view.book.slug}
          position={xray.position}
          positionKey={xray.positionKey}
          onNavigate={onNavigate}
        />
      )}
      <CurrentChapter data={data} canAdd={canBuild} adding={adding} onAdd={() => void xray.buildCurrent()} />
      {!fresh && (
        <div className="border-t border-r-line px-1 pt-4">
          <DeleteXray onDelete={() => void xray.remove()} />
        </div>
      )}
    </div>
  )
}
