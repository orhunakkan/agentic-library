import { useLingui } from '@lingui/react/macro'
import { useRouteContext, useRouter } from '@tanstack/react-router'
import { CloudOff, ExternalLink, FolderTree, MessagesSquare, Play, RefreshCw, X } from 'lucide-react'
import { type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { Button, Notice } from '~/client/features/account/ui'
import { OfflineMissingPage } from '~/client/features/offline/OfflineMissingPage'
import { BottomSheet } from '~/client/features/reader/Sheets'
import { RunCodeContext } from '~/client/features/run-code/RunButtons'
import { RunDialog, type RunTarget, useRunEdits } from '~/client/features/run-code/RunDialog'
import { runAccess } from '~/client/features/run-code/run-access'
import { openLabel } from '~/client/features/run-code/run-messages'
import { useRunSession } from '~/client/features/run-code/use-run-session'
import { cn } from '~/client/lib/cn'
import { useMediaQuery } from '~/client/lib/use-media-query'
import { getRepoFolder } from '~/server/account-functions'
import type { RepoEntry, RepoFile, RepoFolder, RepoView, RepoViewState } from '~/shared/github-repos/contract'
import { githubBlobUrl } from '~/shared/github-repos/github-url'
import type { RenderedMarkdown } from '~/shared/github-repos/md-node'
import { codeText } from '~/shared/github-repos/md-text'
import { fileLang } from '~/shared/run-code/langs'
import { CodeLines } from './CodeView'
import { MdView } from './MdView'
import { EXPLAIN_QUESTION, RepoAsk, type RepoAskOpen } from './RepoAsk'
import { RepoDownload } from './RepoDownload'
import { type EditingNote, RepoHighlightsTab } from './RepoHighlightsTab'
import { ListenButton, useRepoListen } from './RepoListen'
import { RepoMarks } from './RepoMarks'
import { type PanelTab, RepoPanel } from './RepoPanel'
import { RefLine, RepoErrorNotice, VersionLine } from './ReposPage'
import { RepoTree, type TreeState } from './RepoTree'
import type { Placed } from './repo-highlight-list'
import {
  CAPPED_TEXT,
  EMPTY_REPO_TEXT,
  externalImagesMessage,
  GONE_TEXT,
  linesMessage,
  MISSING_FILE_TEXT,
  noticeMessage,
  OFFLINE_CHIP_TEXT,
  OFFLINE_MISSING_TEXT,
  OFFLINE_TITLE,
  PICTURES_OFFLINE_TEXT,
  type RepoProblem,
  refreshedMessage,
  sizeMessage,
} from './repo-messages'
import { refreshRepo, repoHref, repoRawHref } from './repos-client'
import { useRepoHighlights } from './use-repo-highlights'

type Ready = Extract<RepoViewState, { state: 'ready' }>

const parentsOf = (path: string) => {
  const parts = path ? path.split('/') : []
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

function useTree(repoId: string, data: Ready, path: string) {
  const [folders, setFolders] = useState<Record<string, readonly RepoEntry[]>>({})
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [loading, setLoading] = useState<Set<string>>(() => new Set())
  const loaded: Record<string, readonly RepoEntry[]> = { ...folders }
  for (const folder of data.folders) loaded[folder.path] = folder.entries

  const commit = data.repo.commit
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new commit is the trigger, not a value used inside.
  useEffect(() => setFolders({}), [commit])
  useEffect(() => {
    const target = data.target.kind === 'folder' ? path : path.split('/').slice(0, -1).join('/')
    setExpanded((open) => new Set([...open, ...parentsOf(target)]))
  }, [path, data.target.kind])

  const toggle = async (folder: string) => {
    if (expanded.has(folder)) {
      setExpanded((open) => new Set([...open].filter((p) => p !== folder)))
      return
    }
    setExpanded((open) => new Set(open).add(folder))
    if (loaded[folder]) return
    setLoading((l) => new Set(l).add(folder))
    try {
      const state = await getRepoFolder({ data: { id: repoId, path: folder } })
      if (state.state === 'ready') setFolders((f) => ({ ...f, [folder]: state.entries }))
    } finally {
      setLoading((l) => new Set([...l].filter((p) => p !== folder)))
    }
  }
  const state: TreeState = { folders: loaded, expanded, loading }
  return { state, toggle }
}

function Drawer({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const { t } = useLingui()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a click on the backdrop is a mouse shortcut; Escape closes it through the dialog's cancel event.
    <dialog
      ref={ref}
      aria-label={t`Files`}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      className="m-0 h-dvh max-h-dvh w-[min(22rem,88vw)] max-w-none border-r border-line bg-inset p-0 text-ink backdrop:bg-black/40"
    >
      {open && (
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="font-semibold text-ink">{t`Files`}</p>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex size-10 items-center justify-center rounded-full text-muted hover:bg-panel hover:text-ink"
              aria-label={t`Close files`}
              data-testid="repo-files-close"
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">{children}</div>
        </div>
      )}
    </dialog>
  )
}

function Breadcrumbs({ repo, path }: { repo: RepoView; path: string }) {
  const { t } = useLingui()
  const crumbs = [
    { label: repo.name, path: '' },
    ...parentsOf(path).map((parent) => ({ label: parent.slice(parent.lastIndexOf('/') + 1), path: parent })),
  ]
  return (
    <nav aria-label={t`Breadcrumbs`} data-testid="repo-breadcrumbs" className="min-w-0">
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[15px]">
        {crumbs.map((crumb, i) => {
          const last = i === crumbs.length - 1
          return (
            <li key={crumb.path} className="flex min-w-0 items-center gap-1.5">
              {i > 0 && (
                <span className="text-subtle" aria-hidden>
                  /
                </span>
              )}
              <AppLink
                href={repoHref(repo.id, crumb.path)}
                aria-current={last ? 'page' : undefined}
                className={cn('break-all hover:underline', last ? 'font-semibold text-ink' : 'text-accent')}
                data-testid="repo-breadcrumb"
                data-key={crumb.path}
              >
                {crumb.label}
              </AppLink>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** Offline, the pictures the copy kept, which are the only ones that show; null online, when every picture does. */
type Offline = { pictures: ReadonlySet<string> } | null

function Rendered({
  repoId,
  markdown,
  testId,
  offline,
}: {
  repoId: string
  markdown: RenderedMarkdown
  testId: string
  offline: Offline
}) {
  const { t } = useLingui()
  const [showExternal, setShowExternal] = useState(false)
  return (
    <>
      {markdown.externalImages > 0 && !showExternal && (
        <div className="mb-5 flex flex-col gap-3 rounded-xl border border-line bg-inset px-4 py-3 text-[14.5px] text-body sm:flex-row sm:items-center sm:justify-between">
          <p>{t(externalImagesMessage(markdown.externalImages))}</p>
          <Button
            type="button"
            variant="secondary"
            className="shrink-0"
            onClick={() => setShowExternal(true)}
            data-testid="repo-show-external"
          >
            {t`Show pictures from other sites`}
          </Button>
        </div>
      )}
      <div className="max-w-[60rem]" data-testid={testId}>
        <MdView
          repoId={repoId}
          nodes={markdown.nodes}
          frontMatter={markdown.frontMatter}
          showExternal={showExternal}
          pictureShows={(picture) => !offline || offline.pictures.has(picture)}
        />
      </div>
    </>
  )
}

function FileNotice({ children }: { children: ReactNode }) {
  return (
    <p
      className="rounded-xl border border-line bg-inset px-4 py-6 text-center text-[15px] text-body"
      data-testid="repo-file-notice"
    >
      {children}
    </p>
  )
}

const tab = (active: boolean) =>
  cn(
    'inline-flex h-9 items-center rounded-lg px-3 text-[14px] font-semibold transition',
    active ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink',
  )

function FileBody({ repo, file, offline }: { repo: RepoView; file: RepoFile; offline: Offline }) {
  const { t, i18n } = useLingui()
  const { content } = file
  if (content.kind === 'markdown' && content.view === 'preview')
    return (
      <Rendered key={file.path} repoId={repo.id} markdown={content.markdown} testId="repo-file" offline={offline} />
    )
  if (content.kind === 'markdown' || content.kind === 'code')
    return (
      <>
        {content.capped && (
          <p className="mb-3 text-[14px] text-muted" data-testid="repo-file-notice">
            {t(CAPPED_TEXT)}
          </p>
        )}
        <CodeLines code={content.code} data-testid="repo-file" />
      </>
    )
  if (content.kind === 'picture' && offline && !offline.pictures.has(file.path))
    return <FileNotice>{t(PICTURES_OFFLINE_TEXT)}.</FileNotice>
  if (content.kind === 'picture')
    return (
      <div className="flex justify-center rounded-xl border border-line bg-inset p-4" data-testid="repo-file">
        <img src={repoRawHref(repo.id, file.path)} alt={file.name} className="max-h-[70vh] max-w-full object-contain" />
      </div>
    )
  return (
    <FileNotice>
      {t(noticeMessage(content, i18n))}
      {content.notice === 'link' && (
        <>
          {' '}
          {content.targetPath !== null ? (
            <AppLink
              href={repoHref(repo.id, content.targetPath)}
              className="font-mono text-accent underline"
              data-testid="repo-link-target"
            >
              {content.target}
            </AppLink>
          ) : (
            <code className="font-mono">{content.target}</code>
          )}
        </>
      )}
    </FileNotice>
  )
}

function FileView({ repo, file, offline }: { repo: RepoView; file: RepoFile; offline: Offline }) {
  const { t } = useLingui()
  const { content } = file
  const markdown = content.kind === 'markdown'
  const info = [t(sizeMessage(file.size)), file.lines !== null ? t(linesMessage(file.lines)) : null]
    .filter(Boolean)
    .join(' · ')
  const run = useContext(RunCodeContext)
  const runLang = run && content.kind === 'code' && !content.capped ? fileLang(file.path) : null

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2.5">
        <p className="min-w-0 text-[14px] text-muted" data-testid="repo-file-info">
          <span className="break-all font-semibold text-ink">{file.name}</span> · {info}
        </p>
        {runLang && run && content.kind === 'code' && (
          <button
            type="button"
            data-testid="repo-run"
            aria-label={t(openLabel(runLang))}
            onClick={(e) =>
              run.open({ lang: runLang, code: codeText(content.code), key: 'file', opener: e.currentTarget })
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[14px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel"
          >
            <Play className="size-3.5" aria-hidden />
            {t`Run`}
          </button>
        )}
        {markdown && !offline && (
          <nav className="flex gap-1 rounded-xl bg-inset p-1" aria-label={t`View`}>
            <AppLink
              href={repoHref(repo.id, file.path)}
              className={tab(content.view === 'preview')}
              aria-current={content.view === 'preview' ? 'page' : undefined}
              data-testid="repo-view-preview"
            >
              {t`Preview`}
            </AppLink>
            <AppLink
              href={repoHref(repo.id, file.path, 'code')}
              className={tab(content.view === 'code')}
              aria-current={content.view === 'code' ? 'page' : undefined}
              data-testid="repo-view-code"
            >
              {t`Code`}
            </AppLink>
          </nav>
        )}
      </div>
      <FileBody repo={repo} file={file} offline={offline} />
    </div>
  )
}

function FolderView({ repo, folder, offline }: { repo: RepoView; folder: RepoFolder; offline: Offline }) {
  const { t } = useLingui()
  return (
    <div>
      <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-surface">
        {folder.entries.map((entry) => (
          <li key={entry.path}>
            <AppLink
              href={repoHref(repo.id, entry.path)}
              className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-[15px] text-ink hover:bg-panel/60"
              data-testid="repo-entry"
              data-key={entry.path}
            >
              <span className="min-w-0 break-all">
                {entry.name}
                {entry.kind === 'folder' && <span className="text-subtle">/</span>}
              </span>
              {entry.kind === 'file' && entry.size !== null && (
                <span className="shrink-0 text-[13px] text-muted">{t(sizeMessage(entry.size))}</span>
              )}
            </AppLink>
          </li>
        ))}
      </ul>
      {folder.readme && (
        <section className="mt-6 rounded-xl border border-line bg-surface p-5 md:p-8" aria-label={folder.readme.path}>
          <Rendered
            key={folder.readme.path}
            repoId={repo.id}
            markdown={folder.readme.markdown}
            testId="repo-readme"
            offline={offline}
          />
        </section>
      )}
    </div>
  )
}

function Target({ data, repo, offline }: { data: Ready; repo: RepoView; offline: Offline }) {
  const { t } = useLingui()
  const { target } = data
  if (target.kind === 'folder') return <FolderView repo={repo} folder={target.folder} offline={offline} />
  if (target.kind === 'file') return <FileView repo={repo} file={target.file} offline={offline} />
  if (target.kind === 'empty') return <FileNotice>{t(EMPTY_REPO_TEXT)}</FileNotice>
  if (target.kind === 'gone') return <FileNotice>{t(GONE_TEXT)}</FileNotice>
  return (
    <FileNotice>
      {t(MISSING_FILE_TEXT)}{' '}
      <AppLink href={repoHref(repo.id)} className="font-semibold text-accent underline" data-testid="repo-back">
        {t`Back to the repository.`}
      </AppLink>
    </FileNotice>
  )
}

function useRefresh(repoId: string, loaded: Ready['refreshed']) {
  const router = useRouter()
  const [refreshing, setRefreshing] = useState(false)
  const [refreshed, setRefreshed] = useState(loaded)
  const [error, setError] = useState<{ problem: RepoProblem; retryAt?: string | null } | null>(null)
  useEffect(() => setRefreshed(loaded), [loaded])

  const refresh = async () => {
    setRefreshing(true)
    setError(null)
    setRefreshed(null)
    const result = await refreshRepo(repoId)
    if (result.ok) {
      await router.invalidate()
      setRefreshed({ changed: result.value.changed })
    } else setError({ problem: result.problem, retryAt: result.failure?.retryAt })
    setRefreshing(false)
  }
  return { refreshing, refreshed, error, refresh }
}

/** Tracks highlight placements across files for the current commit, skipping identical updates to avoid repaint loops. */
function usePlacedHighlights(commit: string) {
  const [placed, setPlaced] = useState<ReadonlyMap<string, Placed>>(new Map())
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new commit is the trigger: what was placed was in the old one.
  useEffect(() => setPlaced(new Map()), [commit])
  const onPlaced = useCallback(
    (found: ReadonlyMap<string, Placed>) =>
      setPlaced((known) => {
        const same = [...found].every(([key, at]) => {
          const was = known.get(key)
          return was === at || (was && at && was.start === at.start && was.end === at.end)
        })
        return same ? known : new Map([...known, ...found])
      }),
    [],
  )
  return { placed, onPlaced }
}

/** Manages the Ask/Highlights side panel state and the currently edited highlight note. */
function useRepoPanel() {
  const [panel, setPanel] = useState<{ tab: PanelTab; ask: RepoAskOpen } | null>(null)
  const [editing, setEditing] = useState<EditingNote | null>(null)
  const openAsk = useCallback(
    (quote: string | null = null, question: string | null = null) =>
      setPanel((open) => ({ tab: 'ask', ask: { id: (open?.ask.id ?? 0) + 1, quote, question } })),
    [],
  )
  const openNote = useCallback((key: string) => {
    setPanel((open) => ({ tab: 'highlights', ask: open?.ask ?? { id: 0, quote: null, question: null } }))
    setEditing({ key, focus: true })
  }, [])
  const setTab = useCallback((tab: PanelTab) => setPanel((open) => open && { ...open, tab }), [])
  const close = useCallback(() => setPanel(null), [])
  return { panel, editing, setEditing, openAsk, openNote, setTab, close }
}

interface RepoHeaderProps {
  repo: RepoView
  offline: Offline
  askable: boolean
  onGitHub: string
  panelOpen: boolean
  refreshing: boolean
  refreshed: Ready['refreshed']
  error: { problem: RepoProblem; retryAt?: string | null } | null
  onOpenFiles: () => void
  onTogglePanel: () => void
  onRefresh: () => void
}

function RepoHeaderActions({
  offline,
  askable,
  onGitHub,
  panelOpen,
  refreshing,
  onOpenFiles,
  onTogglePanel,
  onRefresh,
}: Pick<
  RepoHeaderProps,
  'offline' | 'askable' | 'onGitHub' | 'panelOpen' | 'refreshing' | 'onOpenFiles' | 'onTogglePanel' | 'onRefresh'
>) {
  const { t } = useLingui()
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        variant="secondary"
        className="lg:hidden"
        onClick={onOpenFiles}
        data-testid="repo-files-toggle"
      >
        <FolderTree className="size-4" aria-hidden />
        {t`Files`}
      </Button>
      {askable && (
        <Button
          type="button"
          variant="secondary"
          aria-expanded={panelOpen}
          onClick={onTogglePanel}
          data-testid="repo-ask-toggle"
        >
          <MessagesSquare className="size-4" aria-hidden />
          {t`Ask`}
        </Button>
      )}
      {!offline && (
        <Button
          type="button"
          variant="secondary"
          disabled={refreshing}
          aria-busy={refreshing || undefined}
          onClick={onRefresh}
          data-testid="repo-refresh"
        >
          <RefreshCw className={cn('size-4', refreshing && 'animate-spin')} aria-hidden />
          {refreshing ? t`Refreshing…` : t`Refresh`}
        </Button>
      )}
      <a
        href={onGitHub}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-surface px-5 text-[15px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel"
        data-testid="repo-on-github"
      >
        <ExternalLink className="size-4" aria-hidden />
        {t`Open on GitHub`}
      </a>
    </div>
  )
}

function RepoHeader({
  repo,
  offline,
  askable,
  onGitHub,
  panelOpen,
  refreshing,
  refreshed,
  error,
  onOpenFiles,
  onTogglePanel,
  onRefresh,
}: RepoHeaderProps) {
  const { t } = useLingui()
  return (
    <header className="flex flex-col gap-4 border-b border-line pb-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="eyebrow text-accent">
            <AppLink href="/account/repos" className="hover:underline" data-testid="repo-all">
              {t`Repositories`}
            </AppLink>
          </p>
          <h1
            className="mt-2 break-words font-display text-[clamp(26px,3vw,38px)] leading-[1.1] font-bold tracking-[-0.02em] text-ink"
            data-testid="repo-title"
          >
            {repo.owner}/{repo.name}
          </h1>
          {offline && (
            <span
              className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-inset px-3 text-[13px] font-medium text-muted"
              data-testid="repo-offline"
            >
              <CloudOff className="size-4" aria-hidden />
              {t(OFFLINE_CHIP_TEXT)}
            </span>
          )}
          {repo.description && <p className="mt-2 max-w-[70ch] text-[15px] text-body">{repo.description}</p>}
          <p className="mt-2 text-[14px] text-muted">
            <RefLine repo={repo} />
          </p>
          <p className="mt-1 text-[14px] text-muted" data-testid="repo-version">
            <VersionLine repo={repo} />
          </p>
        </div>
        <RepoHeaderActions
          offline={offline}
          askable={askable}
          onGitHub={onGitHub}
          panelOpen={panelOpen}
          refreshing={refreshing}
          onOpenFiles={onOpenFiles}
          onTogglePanel={onTogglePanel}
          onRefresh={onRefresh}
        />
      </div>
      {askable && <RepoDownload repo={repo} />}
      {refreshed && (
        <Notice kind="success" data-testid="repo-refreshed">
          {t(refreshedMessage(refreshed.changed, repo.commit))}
        </Notice>
      )}
      {error && <RepoErrorNotice problem={error.problem} retryAt={error.retryAt} data-testid="repo-error" />}
      {repo.goneAt && (
        <Notice kind="warning" data-testid="repo-gone">
          {t(GONE_TEXT)}
        </Notice>
      )}
    </header>
  )
}

/** Manages the code-runner dialog target, per-file edits, and shared repository session. */
function useRepoRunCode(repo: RepoView, path: string) {
  const viewer = useRouteContext({ from: '__root__' }).viewer
  const [target, setTarget] = useState<RunTarget | null>(null)
  const edits = useRunEdits(`${repo.id}:${repo.commit}:${path}`)
  const session = useRunSession(`${repo.id}:${repo.commit}`, 'repository')
  /** The session spans the repository's files, and their examples' keys are alike, so each says which file it is in. */
  const context = useMemo(() => ({ open: (next: RunTarget) => setTarget({ ...next, noteScope: path }) }), [path])
  return { access: runAccess(viewer), target, edits, session, context, close: () => setTarget(null) }
}

/** Builds the GitHub blob or tree URL matching the viewer's current file, folder, or repository root target. */
function githubUrlForTarget(repo: RepoView, target: Ready['target'], path: string): string {
  const isFile = target.kind === 'file'
  return githubBlobUrl(
    repo.owner,
    repo.name,
    repo.commit,
    isFile || target.kind === 'folder' ? path : '',
    isFile ? 'blob' : 'tree',
  )
}

function RepoPanelFrame({
  wide,
  open,
  onClose,
  children,
}: {
  wide: boolean
  open: boolean
  onClose: () => void
  children: ReactNode
}) {
  const { t } = useLingui()
  if (wide) {
    if (!open) return null
    return (
      <aside aria-label={t`Ask about this repository`} className="w-[24rem] shrink-0">
        <div className="sticky top-6 h-[calc(100dvh-3rem)] overflow-hidden rounded-xl border border-line">
          {children}
        </div>
      </aside>
    )
  }
  return (
    <BottomSheet
      open={open}
      onOpenChange={(isOpen) => !isOpen && onClose()}
      tone="default"
      data-testid="repo-ask-sheet"
      className="h-[85dvh] max-w-[640px] overflow-hidden bg-surface"
    >
      {children}
    </BottomSheet>
  )
}

export function RepoViewer({
  data,
  path,
  offline: copy = null,
}: {
  data: Ready
  path: string
  offline?: { pictures: readonly string[] } | null
}) {
  const { t } = useLingui()
  const repo = data.repo
  const offline: Offline = useMemo(() => (copy ? { pictures: new Set(copy.pictures) } : null), [copy])
  const { state, toggle } = useTree(repo.id, data, path)
  const [drawer, setDrawer] = useState(false)
  const { refreshing, refreshed, error, refresh } = useRefresh(repo.id, data.refreshed)

  const onGitHub = githubUrlForTarget(repo, data.target, path)
  const treeProps = {
    repoId: repo.id,
    state,
    currentPath: path,
    onToggle: (folderPath: string) => void toggle(folderPath),
  }
  const run = useRepoRunCode(repo, path)
  /** Online, with files to read: what Ask, highlights and the download all need. */
  const askable = !offline && !repo.goneAt && data.target.kind !== 'empty' && data.target.kind !== 'gone'
  const { panel, editing, setEditing, openAsk, openNote, setTab, close: closePanel } = useRepoPanel()
  const wide = useMediaQuery('(min-width: 900px)')
  const askPath = (data.target.kind === 'file' || data.target.kind === 'folder') && path ? path : null
  const body = useRef<HTMLDivElement>(null)
  const highlights = useRepoHighlights(repo.id, askable)
  const { placed, onPlaced } = usePlacedHighlights(repo.commit)
  const shown = data.target.kind === 'file' ? data.target.file : null
  const previewed = useMemo(
    () =>
      shown?.content.kind === 'markdown' && shown.content.view === 'preview'
        ? { path: shown.path, markdown: shown.content.markdown }
        : null,
    [shown],
  )
  const listen = useRepoListen(repo, previewed, body)
  const file = shown && { path: shown.path, preview: previewed !== null }
  const panelView = panel && (
    <RepoPanel
      tab={panel.tab}
      onTab={setTab}
      onClose={closePanel}
      ask={<RepoAsk key={repo.id} repo={repo} path={askPath} opened={panel.ask} active={panel.tab === 'ask'} />}
      highlights={
        <RepoHighlightsTab
          repo={repo}
          highlights={highlights}
          placed={placed}
          editing={editing}
          setEditing={setEditing}
        />
      }
    />
  )

  return (
    <main
      id="main"
      className="mx-auto w-full max-w-[1400px] px-4 pt-8 md:px-8 md:pt-12"
      style={{ paddingBottom: 'calc(96px + var(--player-h))' }}
    >
      <RepoHeader
        repo={repo}
        offline={offline}
        askable={askable}
        onGitHub={onGitHub}
        panelOpen={panel !== null}
        refreshing={refreshing}
        refreshed={refreshed}
        error={error}
        onOpenFiles={() => setDrawer(true)}
        onTogglePanel={() => (panel ? closePanel() : openAsk())}
        onRefresh={() => void refresh()}
      />

      <div className="mt-6 flex gap-8">
        <div className="min-w-0 flex-1 lg:grid lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-8">
          <aside className="hidden lg:block">
            <div className="sticky top-6 max-h-[calc(100dvh-3rem)] overflow-y-auto rounded-xl border border-line bg-inset p-2">
              <RepoTree {...treeProps} />
            </div>
          </aside>
          <div className="min-w-0">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <Breadcrumbs repo={repo} path={path} />
              {listen && <ListenButton playing={listen.playing} onListen={listen.listen} />}
            </div>
            <RunCodeContext.Provider value={run.context}>
              <div ref={body}>
                <Target data={data} repo={repo} offline={offline} />
              </div>
            </RunCodeContext.Provider>
            {askable && (
              <RepoMarks
                repo={repo}
                body={body}
                file={file}
                highlights={highlights}
                onAsk={(quote) => openAsk(quote)}
                onExplain={(quote) => openAsk(quote, t(EXPLAIN_QUESTION))}
                onNote={openNote}
                onPlaced={onPlaced}
                onReadAloud={listen && previewed ? listen.listenFrom : undefined}
              />
            )}
          </div>
        </div>
        <RepoPanelFrame wide={wide} open={panelView !== null} onClose={closePanel}>
          {panelView}
        </RepoPanelFrame>
      </div>

      <RunDialog target={run.target} access={run.access} edits={run.edits} session={run.session} onClose={run.close} />
      <Drawer open={drawer} onClose={() => setDrawer(false)}>
        <RepoTree {...treeProps} onNavigate={() => setDrawer(false)} />
      </Drawer>
    </main>
  )
}

export function RepoUnavailable({ state }: { state: Exclude<RepoViewState, Ready> }) {
  const { t } = useLingui()
  const router = useRouter()
  const problem: RepoProblem = state.state === 'not_found' ? 'unavailable' : state.state
  return (
    <main id="main" className="mx-auto w-full max-w-[720px] px-4 pt-12 md:px-8 md:pt-16">
      <p className="eyebrow text-accent">
        <AppLink href="/account/repos" className="hover:underline" data-testid="repo-all">
          {t`Repositories`}
        </AppLink>
      </p>
      <h1
        className="mt-3 font-display text-[clamp(30px,4vw,42px)] font-bold tracking-[-0.03em] text-ink"
        data-testid="repo-title"
      >
        {t`Repository`}
      </h1>
      <RepoErrorNotice
        problem={problem}
        retryAt={state.state === 'busy' ? state.retryAt : null}
        data-testid="repo-error"
      />
      <Button
        type="button"
        variant="secondary"
        className="mt-6"
        onClick={() => void router.invalidate()}
        data-testid="repo-retry"
      >
        {t`Retry`}
      </Button>
    </main>
  )
}

/** What the repository page shows offline when this device has no copy of it. */
export function RepoOffline() {
  const { t } = useLingui()
  return (
    <OfflineMissingPage
      title={t(OFFLINE_TITLE)}
      text={t(OFFLINE_MISSING_TEXT)}
      downloadsLabel={t`Downloads`}
      testId="repo-offline"
    />
  )
}
