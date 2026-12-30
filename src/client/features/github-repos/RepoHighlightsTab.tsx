import { Trans, useLingui } from '@lingui/react/macro'
import { NotebookPen, Trash2 } from 'lucide-react'
import { AppLink } from '~/client/components/AppLink'
import { COLOR_MESSAGES, HIGHLIGHT_OF } from '~/client/features/highlights/color-names'
import { SWATCH } from '~/client/features/highlights/HighlightPopover'
import { NoteEditor } from '~/client/features/highlights/NoteEditor'
import { cn } from '~/client/lib/cn'
import type { RepoView } from '~/shared/github-repos/contract'
import { highlightGroups, type Placed, type RepoHighlightItem } from './repo-highlight-list'
import { repoHref } from './repos-client'
import type { RepoHighlights } from './use-repo-highlights'

/** The highlight whose note is open for editing, and whether its box takes the focus. */
export interface EditingNote {
  key: string
  focus: boolean
}

const small =
  'inline-flex min-h-9 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] text-muted transition hover:bg-panel hover:text-ink'

function HighlightNote({
  item,
  editing,
  onSave,
  onEdit,
  onCancel,
  onDelete,
}: {
  item: RepoHighlightItem
  editing: EditingNote | null
  onSave: (note: string) => Promise<boolean>
  onEdit: () => void
  onCancel: () => void
  onDelete: () => void
}) {
  const { t } = useLingui()
  if (editing?.key === item.key) {
    return <NoteEditor initial={item.note ?? ''} autoFocus={editing.focus} onSave={onSave} onCancel={onCancel} />
  }
  return (
    <>
      {item.note && (
        <p
          className="mt-1.5 text-[13.5px] leading-relaxed whitespace-pre-line text-muted [overflow-wrap:anywhere]"
          data-testid="repo-highlight-note"
        >
          <span className="sr-only">{t`Note:`} </span>
          {item.note}
        </p>
      )}
      <div className="mt-1 -ml-2.5 flex flex-wrap gap-1">
        <button type="button" className={small} onClick={onEdit} data-testid="repo-highlight-edit-note">
          <NotebookPen className="size-3.5" aria-hidden />
          {item.note ? t`Edit note` : t`Add note`}
        </button>
        <button type="button" className={small} onClick={onDelete} data-testid="repo-highlight-delete">
          <Trash2 className="size-3.5" aria-hidden />
          {t`Delete`}
        </button>
      </div>
    </>
  )
}

function Item({
  item,
  earlier,
  fileHref,
  highlights,
  editing,
  setEditing,
}: {
  item: RepoHighlightItem
  earlier: boolean
  /** A link to the item's file, for an item listed apart from its file. */
  fileHref?: string
  highlights: RepoHighlights
  editing: EditingNote | null
  setEditing: (next: EditingNote | null) => void
}) {
  const { t } = useLingui()
  const color = t(COLOR_MESSAGES[item.color])
  return (
    <li className="py-3" data-testid="repo-highlight" data-key={item.key}>
      <div className="flex gap-2.5">
        <span
          aria-hidden
          className={cn('mt-1.5 size-2.5 shrink-0 rounded-full eink:bg-r-ink', SWATCH[item.color])}
          title={color}
        />
        <div className="min-w-0 flex-1">
          <p className="line-clamp-4 text-[14px] leading-relaxed whitespace-pre-line text-ink [overflow-wrap:anywhere]">
            <span className="sr-only">{t(HIGHLIGHT_OF.fill[item.color])} </span>
            <span>{item.text}</span>
          </p>
          {earlier && <p className="mt-1 text-[12.5px] text-muted">{t`From an earlier version of the file.`}</p>}
          {fileHref && (
            <AppLink
              href={fileHref}
              className="mt-1 inline-block text-[12.5px] break-all text-accent hover:underline"
              data-testid="repo-highlight-file"
              data-key={item.path}
            >
              {item.path}
            </AppLink>
          )}
          <HighlightNote
            item={item}
            editing={editing}
            onSave={async (note) => {
              const ok = await highlights.list.saveNote(item.key, note)
              if (ok) setEditing(null)
              return ok
            }}
            onEdit={() => setEditing({ key: item.key, focus: true })}
            onCancel={() => setEditing(null)}
            onDelete={() => void highlights.list.remove(item.key)}
          />
        </div>
      </div>
    </li>
  )
}

/**
 * The repository's highlights by file, in path order and then by place, each file linking to it. Those whose passage
 * isn't in the version the page shows sit apart, under "Not found in this version".
 */
export function RepoHighlightsTab({
  repo,
  highlights,
  placed,
  editing,
  setEditing,
}: {
  repo: RepoView
  highlights: RepoHighlights
  placed: ReadonlyMap<string, Placed>
  editing: EditingNote | null
  setEditing: (next: EditingNote | null) => void
}) {
  const { t } = useLingui()
  if (highlights.state === 'loading')
    return <p className="animate-pulse px-5 py-4 text-[14px] text-muted">{t`Loading highlights…`}</p>
  if (highlights.state !== 'ready')
    return (
      <div className="space-y-3 px-5 py-4 text-[14px] text-body" data-testid="repo-highlights-unavailable">
        <p>{t`Couldn’t load your highlights.`}</p>
        <button type="button" className={small} onClick={() => void highlights.list.retry()}>
          {t`Try again`}
        </button>
      </div>
    )
  const { files, missing } = highlightGroups(highlights.items, repo.commit, placed)
  if (!files.length && !missing.length)
    return (
      <p className="px-5 py-4 text-[14px] leading-relaxed text-muted" data-testid="repo-highlights-empty">
        <Trans>Select a passage in a Markdown file’s preview and choose Highlight to keep it here.</Trans>
      </p>
    )
  const itemProps = { highlights, editing, setEditing }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-2" data-testid="repo-highlights">
      {files.map((file) => (
        <section key={file.path} aria-label={file.path} className="border-b border-line-soft py-2 last:border-b-0">
          <h3 className="pt-1 text-[13px] font-semibold">
            <AppLink
              href={repoHref(repo.id, file.path)}
              className="break-all text-accent hover:underline"
              data-testid="repo-highlight-file"
              data-key={file.path}
            >
              {file.path}
            </AppLink>
          </h3>
          <ul className="divide-y divide-line-soft">
            {file.items.map(({ item, status }) => (
              <Item key={item.key} item={item} earlier={status === 'earlier'} {...itemProps} />
            ))}
          </ul>
        </section>
      ))}
      {missing.length > 0 && (
        <section aria-labelledby="repo-highlights-missing" className="py-2" data-testid="repo-highlights-missing">
          <h3 id="repo-highlights-missing" className="pt-1 text-[13px] font-semibold text-ink">
            {t`Not found in this version`}
          </h3>
          <p className="mt-1 text-[12.5px] text-muted">
            <Trans>
              These passages changed or moved since you highlighted them, so they can’t be shown in the file.
            </Trans>
          </p>
          <ul className="divide-y divide-line-soft">
            {missing.map((item) => (
              <Item key={item.key} item={item} earlier={false} fileHref={repoHref(repo.id, item.path)} {...itemProps} />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
