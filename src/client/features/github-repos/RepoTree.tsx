import { useLingui } from '@lingui/react/macro'
import { ChevronRight, File, FileSymlink, Folder, FolderGit2, LoaderCircle } from 'lucide-react'
import { AppLink } from '~/client/components/AppLink'
import { cn } from '~/client/lib/cn'
import type { RepoEntry } from '~/shared/github-repos/contract'
import { repoHref } from './repos-client'

export interface TreeState {
  folders: Readonly<Record<string, readonly RepoEntry[]>>
  expanded: ReadonlySet<string>
  loading: ReadonlySet<string>
}

const row =
  'flex min-h-9 w-full items-center gap-1.5 rounded-lg pr-2 text-left text-[14px] leading-tight text-body transition hover:bg-panel/60 hover:text-ink'

const FILE_ICONS = { file: File, link: FileSymlink, submodule: FolderGit2 }

interface EntriesProps {
  repoId: string
  folder: string
  depth: number
  state: TreeState
  currentPath: string
  onToggle: (path: string) => void
  onNavigate?: () => void
}

function FolderEntry({
  entry,
  repoId,
  depth,
  state,
  currentPath,
  onToggle,
  onNavigate,
}: Omit<EntriesProps, 'folder'> & { entry: RepoEntry }) {
  const open = state.expanded.has(entry.path)
  return (
    <li>
      <button
        type="button"
        className={row}
        style={{ paddingLeft: `${0.5 + depth * 0.9}rem` }}
        aria-expanded={open}
        onClick={() => onToggle(entry.path)}
        data-testid="repo-tree-folder"
        data-key={entry.path}
      >
        {state.loading.has(entry.path) ? (
          <LoaderCircle className="size-3.5 shrink-0 animate-spin text-subtle" aria-hidden />
        ) : (
          <ChevronRight
            className={cn('size-3.5 shrink-0 text-subtle transition-transform', open && 'rotate-90')}
            aria-hidden
          />
        )}
        <Folder className="size-4 shrink-0 text-subtle" aria-hidden />
        <span className="truncate">{entry.name}</span>
      </button>
      {open && (
        <Entries
          repoId={repoId}
          folder={entry.path}
          depth={depth + 1}
          state={state}
          currentPath={currentPath}
          onToggle={onToggle}
          onNavigate={onNavigate}
        />
      )}
    </li>
  )
}

function FileEntry({
  entry,
  repoId,
  depth,
  currentPath,
  onNavigate,
}: {
  entry: Omit<RepoEntry, 'kind'> & { kind: keyof typeof FILE_ICONS }
  repoId: string
  depth: number
  currentPath: string
  onNavigate?: () => void
}) {
  const Icon = FILE_ICONS[entry.kind]
  const current = entry.path === currentPath
  return (
    <li>
      <AppLink
        href={repoHref(repoId, entry.path)}
        className={cn(row, current && 'bg-panel font-semibold text-ink')}
        style={{ paddingLeft: `${1.45 + depth * 0.9}rem` }}
        aria-current={current ? 'page' : undefined}
        onClick={onNavigate}
        data-testid="repo-tree-file"
        data-key={entry.path}
      >
        <Icon className="size-4 shrink-0 text-subtle" aria-hidden />
        <span className="truncate">{entry.name}</span>
      </AppLink>
    </li>
  )
}

function Entries({ repoId, folder, depth, state, currentPath, onToggle, onNavigate }: EntriesProps) {
  const entries = state.folders[folder]
  if (!entries) return null
  return (
    <ul className="flex flex-col gap-px">
      {entries.map((entry) =>
        entry.kind === 'folder' ? (
          <FolderEntry
            key={entry.path}
            entry={entry}
            repoId={repoId}
            depth={depth}
            state={state}
            currentPath={currentPath}
            onToggle={onToggle}
            onNavigate={onNavigate}
          />
        ) : (
          <FileEntry
            key={entry.path}
            entry={{ ...entry, kind: entry.kind }}
            repoId={repoId}
            depth={depth}
            currentPath={currentPath}
            onNavigate={onNavigate}
          />
        ),
      )}
    </ul>
  )
}

export function RepoTree({
  repoId,
  state,
  currentPath,
  onToggle,
  onNavigate,
}: {
  repoId: string
  state: TreeState
  currentPath: string
  onToggle: (path: string) => void
  onNavigate?: () => void
}) {
  const { t } = useLingui()
  return (
    <nav aria-label={t`Files`}>
      <Entries
        repoId={repoId}
        folder=""
        depth={0}
        state={state}
        currentPath={currentPath}
        onToggle={onToggle}
        onNavigate={onNavigate}
      />
    </nav>
  )
}
