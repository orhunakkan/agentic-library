import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Download, Share2 } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Notice } from '~/client/features/account/ui'
import { canShareImage, shareImage } from '~/client/lib/share-file'
import { yearReviewHref } from '~/shared/reading-stats/year-copy'
import type { YearReview } from '~/shared/reading-stats/year-review'
import { yearImageAltText } from './year-text'

export const SHARE_FAILED = msg`Couldn’t share the image. Download it instead.`

const action =
  'inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-4 text-[14px] font-semibold text-ink transition hover:bg-panel disabled:opacity-50'

/** The year's card as the server draws it, with a choice to hide covers and titles, and ways to save or share it. */
export function YearImage({ review }: { review: YearReview }) {
  const { t, i18n } = useLingui()
  const { year } = review
  const [titles, setTitles] = useState(true)
  const [canShare, setCanShare] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [failed, setFailed] = useState(false)
  const boxId = useId()
  const fileName = `folio-${review.year}.png`
  const src = `${yearReviewHref(review.year)}/image${titles ? '' : '?titles=0'}`

  /** Asked after mount: the server can't know whether the device shares files. */
  useEffect(() => setCanShare(canShareImage(fileName)), [fileName])

  const share = async () => {
    setSharing(true)
    setFailed(false)
    const result = await shareImage(src, fileName, t`My ${year} in reading`)
    setSharing(false)
    if (result === 'failed' || result === 'unsupported') setFailed(true)
  }

  return (
    <figure className="mt-8">
      <img
        src={src}
        alt={yearImageAltText(i18n, review, titles)}
        width={1080}
        height={1350}
        data-testid="year-review-image"
        className="h-auto w-full max-w-[360px] rounded-[18px] border border-line bg-panel"
      />
      <figcaption className="mt-4 flex flex-wrap items-center gap-3">
        <label htmlFor={boxId} className="inline-flex min-h-11 items-center gap-2 text-[14.5px] text-body">
          <input
            id={boxId}
            type="checkbox"
            checked={titles}
            onChange={(event) => setTitles(event.target.checked)}
            data-testid="year-review-titles"
            className="size-4 accent-accent"
          />
          <Trans>Show book covers and titles</Trans>
        </label>
        <a href={src} download={fileName} data-testid="year-review-download" className={action}>
          <Download className="size-4" aria-hidden />
          <Trans>Download image</Trans>
        </a>
        {canShare && (
          <button
            type="button"
            onClick={() => void share()}
            disabled={sharing}
            data-testid="year-review-share"
            className={action}
          >
            <Share2 className="size-4" aria-hidden />
            <Trans>Share image</Trans>
          </button>
        )}
      </figcaption>
      {failed && (
        <Notice kind="error" data-testid="year-review-share-error">
          {t(SHARE_FAILED)}
        </Notice>
      )}
    </figure>
  )
}
