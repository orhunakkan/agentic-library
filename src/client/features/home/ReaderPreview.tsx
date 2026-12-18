import { Trans, useLingui } from '@lingui/react/macro'
import { AudioLines, MessagesSquare, Moon, Pause, SkipBack, SkipForward } from 'lucide-react'
import type { ReactNode } from 'react'
import { BOOK_TITLE, label, OPENING, OPENING_CHAPTER, READER_ASK } from './sample'

function Control({ children, active }: { children: ReactNode; active?: boolean }) {
  return (
    <span
      className={
        active
          ? 'flex h-9 items-center gap-1.5 rounded-full bg-accent-soft px-3 text-[13px] font-semibold text-accent'
          : 'flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-body'
      }
    >
      {children}
    </span>
  )
}

/** The book's opening page, in English in every language, as the book is. */
function Page() {
  const [first, second, netherfield, ...rest] = OPENING
  return (
    <div
      lang="en"
      className="bg-surface px-5 py-7 font-serif text-[16px] leading-[1.8] text-body sm:px-10 sm:py-9 sm:text-[17px]"
    >
      <p className="mb-5 font-sans text-[12px] font-semibold tracking-[0.14em] text-muted uppercase">
        {OPENING_CHAPTER}
      </p>
      <p>
        <span className="preview-highlight">{first.text}</span>
      </p>
      <p className="mt-4">{second.text}</p>
      <p className="mt-4">
        <span className="preview-speaking">{netherfield.text}</span>
      </p>
      {rest.map((p) => (
        <p key={p.text} className="mt-4 max-sm:hidden">
          {p.text}
        </p>
      ))}
    </div>
  )
}

function AskPanel() {
  const { t } = useLingui()
  const scope = t(label(READER_ASK.scope))
  return (
    <div className="flex flex-col gap-4 border-t border-line bg-inset p-5 text-[14px] min-[900px]:border-t-0 min-[900px]:border-l">
      <div>
        <p className="font-display text-[16px] font-semibold text-ink">{t`Ask this book`}</p>
        <p className="mt-1 text-[13px] text-muted">{t`Using pages up to ${scope}`}</p>
      </div>
      <p className="self-end rounded-2xl rounded-br-md bg-panel px-3.5 py-2.5 text-ink">{t(READER_ASK.question)}</p>
      <p className="leading-relaxed text-body">
        {t(READER_ASK.answer)} “<span lang="en">{READER_ASK.quote.text}</span>”{' '}
        <span className="ml-0.5 inline-flex rounded-full bg-accent-soft px-2 py-0.5 text-[12px] font-semibold whitespace-nowrap text-accent">
          {t(label(READER_ASK.quote))}
        </span>
      </p>
    </div>
  )
}

function PlayerBar() {
  const { t } = useLingui()
  const place = t(label(OPENING[0]))
  return (
    <div className="flex items-center gap-3 border-t border-line bg-surface px-3 py-2.5 sm:px-4">
      <img
        src="/home/pride-and-prejudice.jpg"
        alt=""
        width={64}
        height={88}
        className="h-11 w-8 shrink-0 rounded-[4px] object-cover"
      />
      <div className="min-w-0 flex-1">
        <p lang="en" className="truncate text-[14px] font-semibold text-ink">
          {BOOK_TITLE}
        </p>
        <p className="truncate text-[12.5px] text-muted">{t`${place} · Device voice`}</p>
      </div>
      <div className="flex items-center gap-1 text-ink">
        <SkipBack className="size-4 max-[400px]:hidden" />
        <span className="grid size-9 place-items-center rounded-full bg-accent-fill text-on-accent">
          <Pause className="size-4" />
        </span>
        <SkipForward className="size-4 max-[400px]:hidden" />
      </div>
      <span className="hidden items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-[12.5px] text-body sm:flex">
        <Moon className="size-3.5" />
        {t`Sleep · 12 min`}
      </span>
    </div>
  )
}

export function ReaderPreview() {
  const { t } = useLingui()
  const title = BOOK_TITLE
  return (
    <figure className="mt-14 sm:mt-16">
      <div
        aria-hidden="true"
        className="overflow-hidden rounded-2xl border border-line bg-page shadow-[0_24px_80px_-32px_rgb(0_0_0/0.5)]"
      >
        <div className="flex h-12 items-center gap-2 border-b border-line bg-page px-3 sm:px-4">
          <p lang="en" className="min-w-0 flex-1 truncate text-[14px] font-medium text-ink">
            {title} · {OPENING_CHAPTER}
          </p>
          <Control active>
            <AudioLines className="size-4" />
            <span className="max-sm:hidden">{t`Pause reading`}</span>
          </Control>
          <Control>
            <MessagesSquare className="size-4" />
            <span className="max-sm:hidden">{t`Ask`}</span>
          </Control>
          <Control>Aa</Control>
        </div>
        <div className="grid min-[900px]:grid-cols-[minmax(0,1fr)_340px]">
          <Page />
          <AskPanel />
        </div>
        <PlayerBar />
      </div>
      <figcaption className="mx-auto mt-4 max-w-[560px] text-center text-[14px] text-muted">
        <Trans>
          Reading aloud marks each sentence as it’s spoken. Ask the book answers from the pages so far, with a link to
          the page.
        </Trans>
      </figcaption>
    </figure>
  )
}
