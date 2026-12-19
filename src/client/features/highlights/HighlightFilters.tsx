import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useNavigate, useRouter } from '@tanstack/react-router'
import { NotebookPen, Search } from 'lucide-react'
import { type MouseEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { SWATCH } from '~/client/features/highlights/HighlightPopover'
import { cn } from '~/client/lib/cn'
import { HIGHLIGHT_COLORS } from '~/shared/highlights/colors'
import { HIGHLIGHT_QUERY_MAX, type HighlightFilter, parseHighlightFilter } from '~/shared/highlights/filter'
import type { TagCount } from '~/shared/highlights/tags'
import { COLOR_MESSAGES } from './color-names'

const ACTION = '/account/highlights'

/** How long the box waits after the last key before it puts the words in the URL. */
const TYPING_DELAY_MS = 250

const typedQuery = (value: string) => parseHighlightFilter({ q: value }).q

const chipClass = (pressed: boolean) =>
  cn(
    'inline-flex h-11 max-w-full items-center gap-2 rounded-full border px-4 text-[14px] font-semibold transition',
    pressed
      ? 'border-accent-fill bg-accent-fill text-on-accent'
      : 'border-line bg-surface text-body hover:border-accent-line hover:text-ink',
  )

/** Keeps the highlight search box in sync with the URL, debouncing typing while applying chip picks immediately. */
function useFilterNavigation(filter: HighlightFilter, book: string | undefined) {
  const navigate = useNavigate()
  const router = useRouter()
  const [text, setText] = useState(filter.q ?? '')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const stopTyping = () => {
    clearTimeout(timer.current)
    timer.current = undefined
  }
  useEffect(() => () => clearTimeout(timer.current), [])

  const go = (next: HighlightFilter) => {
    stopTyping()
    void navigate({ to: ACTION, search: { book, ...next }, replace: true, resetScroll: false })
  }
  const typed = (value: string) => {
    setText(value)
    stopTyping()
    timer.current = setTimeout(() => go({ ...filter, q: typedQuery(value) }), TYPING_DELAY_MS)
  }
  const pick = (event: MouseEvent, next: HighlightFilter) => {
    event.preventDefault()
    go({ ...next, q: typedQuery(text) })
  }

  /**
   * Keeps the box in step when the URL's words change from outside it, such as Clear filters or Back. The box's own
   * changes are left alone: while a key is waiting to be sent, while a newer navigation is under way, or when the
   * URL already holds what the box says, trimmed.
   */
  useEffect(() => {
    if (timer.current !== undefined) return
    if (parseHighlightFilter(router.latestLocation.search).q !== filter.q) return
    setText((current) => (typedQuery(current) === filter.q ? current : (filter.q ?? '')))
  }, [filter.q, router])

  return { text, go, typed, pick }
}

/**
 * The search box and chips above a list of highlights, with the filter in the URL. Without JavaScript the box and
 * each chip submit a plain GET form, so the page reloads filtered. Each chip group submits a hidden form of its own
 * that carries the other fields, since one form can't carry the current colour and also offer a chip for another.
 * With JavaScript, typing updates the URL `TYPING_DELAY_MS` after the last key and a chip updates it at once. The tag
 * chips show only when some highlight has a tag.
 */
export function HighlightFilters({
  filter,
  book,
  tags,
}: {
  filter: HighlightFilter
  book?: string
  tags: readonly TagCount[]
}) {
  const { t } = useLingui()
  const { text, go, typed, pick } = useFilterNavigation(filter, book)
  const colorForm = useId()
  const notedForm = useId()
  const tagForm = useId()

  /** What a form's hidden `noted` field holds: "1" while "With a note" is on. */
  const noted = filter.noted ? '1' : undefined

  return (
    <search className="mt-6 block">
      <form
        method="get"
        action={ACTION}
        onSubmit={(event) => {
          event.preventDefault()
          go({ ...filter, q: typedQuery(text) })
        }}
      >
        <HiddenFields fields={{ book }} />
        <div className="relative max-w-[640px]">
          <Search
            className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-subtle"
            aria-hidden
          />
          <input
            type="search"
            name="q"
            data-testid="my-highlights-search"
            value={text}
            maxLength={HIGHLIGHT_QUERY_MAX}
            onChange={(event) => typed(event.target.value)}
            placeholder={t`Words in a passage, note or tag`}
            aria-label={t`Search highlights`}
            className="h-12 w-full rounded-[14px] border border-line bg-surface pr-24 pl-[46px] text-[15px] text-ink outline-none transition placeholder:text-subtle focus:border-accent focus:ring-4 focus:ring-accent/15 [&::-webkit-search-cancel-button]:hidden"
          />
          <button
            type="submit"
            className="absolute top-1/2 right-1.5 flex h-9 -translate-y-1/2 items-center rounded-[10px] px-3 text-[13px] font-medium text-subtle transition hover:bg-panel hover:text-ink"
          >
            <Trans>Search</Trans>
          </button>
        </div>
        <HiddenFields fields={{ color: filter.color, noted, tag: filter.tag }} />
      </form>
      <HiddenFilterForm id={colorForm} fields={{ book, q: filter.q, noted, tag: filter.tag }} />
      <HiddenFilterForm id={notedForm} fields={{ book, q: filter.q, color: filter.color, tag: filter.tag }} />
      {tags.length > 0 && <HiddenFilterForm id={tagForm} fields={{ book, q: filter.q, color: filter.color, noted }} />}
      <ColorAndNoteFilters filter={filter} colorForm={colorForm} notedForm={notedForm} onPick={pick} />
      {tags.length > 0 && <TagFilters filter={filter} tags={tags} tagForm={tagForm} onPick={pick} />}
    </search>
  )
}

function HiddenFields({ fields }: { fields: Record<string, string | undefined> }) {
  return Object.entries(fields).map(([name, value]) =>
    value === undefined ? null : <input key={name} type="hidden" name={name} value={value} />,
  )
}

function HiddenFilterForm({ id, fields }: { id: string; fields: Record<string, string | undefined> }) {
  return (
    <form id={id} method="get" action={ACTION} hidden>
      <HiddenFields fields={fields} />
    </form>
  )
}

function ColorAndNoteFilters({
  filter,
  colorForm,
  notedForm,
  onPick,
}: {
  filter: HighlightFilter
  colorForm: string
  notedForm: string
  onPick: (event: MouseEvent, next: HighlightFilter) => void
}) {
  const { t } = useLingui()
  return (
    <fieldset aria-label={t`Filter highlights`} className="mt-4 flex min-w-0 flex-wrap items-center gap-2">
      <Chip
        form={colorForm}
        pressed={!filter.color}
        onClick={(event) => onPick(event, { ...filter, color: undefined })}
      >
        <Trans>All</Trans>
      </Chip>
      {HIGHLIGHT_COLORS.map((color) => (
        <Chip
          key={color}
          form={colorForm}
          name="color"
          value={color}
          dataKey={color}
          pressed={filter.color === color}
          onClick={(event) => onPick(event, { ...filter, color })}
        >
          <span aria-hidden className={cn('size-3 rounded-full ring-1 ring-ink/15 eink:bg-r-ink', SWATCH[color])} />
          {t(COLOR_MESSAGES[color])}
        </Chip>
      ))}
      <Chip
        form={notedForm}
        name={filter.noted ? undefined : 'noted'}
        value="1"
        dataKey="noted"
        pressed={filter.noted === true}
        onClick={(event) => onPick(event, { ...filter, noted: filter.noted ? undefined : true })}
      >
        <NotebookPen className="size-3.5" aria-hidden />
        <Trans>With a note</Trans>
      </Chip>
    </fieldset>
  )
}

function TagFilters({
  filter,
  tags,
  tagForm,
  onPick,
}: {
  filter: HighlightFilter
  tags: readonly TagCount[]
  tagForm: string
  onPick: (event: MouseEvent, next: HighlightFilter) => void
}) {
  const { t } = useLingui()
  return (
    <fieldset aria-label={t`Filter by tag`} className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
      <Chip
        form={tagForm}
        testId="my-highlights-tag"
        pressed={!filter.tag}
        onClick={(event) => onPick(event, { ...filter, tag: undefined })}
      >
        <Trans>All tags</Trans>
      </Chip>
      {tags.map(({ tag, count }) => (
        <Chip
          key={tag}
          form={tagForm}
          name="tag"
          value={tag}
          testId="my-highlights-tag"
          dataKey={tag}
          pressed={filter.tag === tag}
          onClick={(event) => onPick(event, { ...filter, tag })}
        >
          <span className="truncate">#{tag}</span>{' '}
          <span className="tabular-nums opacity-75">
            {count}
            <span className="sr-only">
              {' '}
              <Plural value={count} one="highlight" other="highlights" />
            </span>
          </span>
        </Chip>
      ))}
    </fieldset>
  )
}

function Chip({
  form,
  name,
  value,
  testId = 'my-highlights-color',
  dataKey = 'all',
  pressed,
  onClick,
  children,
}: {
  form: string
  name?: string
  value?: string
  testId?: string
  dataKey?: string
  pressed: boolean
  onClick: (event: MouseEvent) => void
  children: ReactNode
}) {
  return (
    <button
      type="submit"
      form={form}
      name={name}
      value={name ? value : undefined}
      aria-pressed={pressed}
      data-testid={testId}
      data-key={dataKey}
      onClick={onClick}
      className={chipClass(pressed)}
    >
      {children}
    </button>
  )
}
