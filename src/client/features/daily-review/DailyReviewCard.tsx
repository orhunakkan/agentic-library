import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { Highlighter } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getDailyReviewSummary } from '~/server/account-functions'
import type { DailyReviewSummary } from '~/shared/daily-review/contract'

type Summary = Extract<DailyReviewSummary, { state: 'ready' }>

/** What the card says is waiting: how many highlights are left today, or that the day is done. */
export function leftLine(left: number): MessageDescriptor {
  if (left === 0) return msg`Today’s review is done`
  return msg`${plural(left, { one: '# highlight to look back on', other: '# highlights to look back on' })}`
}

/** The library's card for the Daily review, shown signed in when today has highlights picked. */
export function DailyReviewCard() {
  const { t } = useLingui()
  const [summary, setSummary] = useState<Summary | null>(null)
  useEffect(() => {
    let live = true
    void getDailyReviewSummary()
      .catch(() => null)
      .then((state) => {
        if (live && state?.state === 'ready') setSummary(state)
      })
    return () => {
      live = false
    }
  }, [])
  if (!summary) return null
  return (
    <Link
      to="/account/review"
      data-testid="library-daily-review"
      className="flex min-w-0 flex-[1_1_240px] flex-col justify-between gap-3 rounded-[22px] border border-line bg-surface p-6 transition hover:border-accent-line"
    >
      <h2 className="eyebrow flex items-center gap-2 text-accent">
        <Highlighter className="size-4" aria-hidden />
        <Trans>Daily review</Trans>
      </h2>
      <p
        className="font-display text-[20px] font-bold tracking-[-0.02em] text-ink"
        data-testid="library-daily-review-left"
      >
        {t(leftLine(summary.left))}
      </p>
    </Link>
  )
}
