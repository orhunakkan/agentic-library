import { useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { Star, StarHalf } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SignInAgain } from '~/client/components/SignInAgain'
import { cn } from '~/client/lib/cn'
import { MIN_STARS, type RatingState, STAR_VALUES, type Stars, WHOLE_STARS } from '~/shared/ratings/ratings'
import { createRatingSender, type RatingSender, type RatingSnapshot } from './rating-sender'
import { CLEAR_RATING, problemMessage, RATING_LEGEND, RATING_UNAVAILABLE, ratingValue, starLabel } from './rating-text'
import { setRating } from './ratings-client'

export function BookRating({ slug, rating }: { slug: string; rating: RatingState }) {
  const { t } = useLingui()
  if (rating.state === 'hidden') return null
  if (rating.state === 'unavailable')
    return (
      <p className="mt-5 text-[13.5px] text-muted" data-testid="book-rating-unavailable">
        {t(RATING_UNAVAILABLE)}
      </p>
    )
  return <RatingControl key={slug} slug={slug} saved={rating.stars} />
}

type Fill = 'full' | 'half' | 'empty'

/** How much of the `star`th star a rating of `lit` fills. */
function fillOf(star: number, lit: number): Fill {
  if (lit >= star) return 'full'
  return lit >= star - 0.5 ? 'half' : 'empty'
}

/**
 * One star as it is drawn, under the two halves that take the clicks. Forced colours leave an icon's own colour alone,
 * so there it is given the contrast theme's text colour, and only the fill tells a full, half and empty star apart.
 */
function StarShape({ fill }: { fill: Fill }) {
  const full = fill === 'full'
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center *:[grid-area:1/1]">
      <Star
        className={cn('size-6 transition forced-colors:text-[CanvasText]', full ? 'text-accent' : 'text-subtle')}
        fill={full ? 'currentColor' : 'none'}
      />
      {fill === 'half' && (
        <StarHalf
          data-half
          className="size-6 text-accent rtl:-scale-x-100 forced-colors:text-[CanvasText]"
          fill="currentColor"
        />
      )}
    </span>
  )
}

function RatingControl({ slug, saved }: { slug: string; saved: Stars | null }) {
  const { i18n, t } = useLingui()
  const [snapshot, setSnapshot] = useState<RatingSnapshot>({ shown: saved, saved, problem: null })
  const sender = useRef<RatingSender | null>(null)
  const router = useRouter()
  if (!sender.current)
    sender.current = createRatingSender({
      saved,
      send: (s) => setRating(slug, s),
      onChange: setSnapshot,
      /** The library's smart shelves match on ratings, so its page reads them again on its next visit. */
      onKept: () => void router.invalidate({ filter: (match) => match.routeId === '/library/' }),
    })
  const [hovered, setHovered] = useState<Stars | null>(null)
  const firstHalf = useRef<HTMLInputElement>(null)

  useEffect(() => sender.current?.adopt(saved), [saved])

  const { shown, problem } = snapshot
  const lit = hovered ?? shown ?? 0

  function clear() {
    sender.current?.choose(null)
    firstHalf.current?.focus()
  }

  return (
    <div className="mt-5">
      <fieldset data-testid="book-rating" className="min-w-0">
        <legend className="sr-only">{t(RATING_LEGEND)}</legend>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span aria-hidden className="text-[13.5px] text-muted">
            {t(RATING_LEGEND)}
          </span>
          <div className="flex" onPointerLeave={() => setHovered(null)}>
            {WHOLE_STARS.map((star) => (
              <div
                key={star}
                data-testid="book-rating-shape"
                data-key={star}
                data-fill={fillOf(star, lit)}
                className="relative flex"
              >
                <StarShape fill={fillOf(star, lit)} />
                {STAR_VALUES.filter((stars) => Math.ceil(stars) === star).map((stars) => (
                  <label
                    key={stars}
                    title={t(starLabel(stars, i18n.locale))}
                    onPointerEnter={(e) => e.pointerType === 'mouse' && setHovered(stars)}
                    className="relative h-11 w-6 rounded-lg has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent forced-colors:has-[:focus-visible]:outline-[Highlight]"
                  >
                    <input
                      ref={stars === MIN_STARS ? firstHalf : undefined}
                      type="radio"
                      name={`rating-${slug}`}
                      value={stars}
                      checked={shown === stars}
                      onChange={() => sender.current?.choose(stars)}
                      data-testid="book-rating-star"
                      data-key={stars}
                      className="absolute inset-0 m-0 size-full cursor-pointer opacity-0"
                    />
                    <span className="sr-only">{t(starLabel(stars, i18n.locale))}</span>
                  </label>
                ))}
              </div>
            ))}
          </div>
          <span className="text-[14px] text-ink" data-testid="book-rating-value">
            {t(ratingValue(shown, i18n.locale))}
          </span>
          {shown !== null && (
            <button
              type="button"
              onClick={clear}
              data-testid="book-rating-clear"
              className="ml-1 min-h-11 px-1 text-[14px] font-semibold text-muted underline decoration-line underline-offset-4 transition hover:text-ink hover:decoration-accent"
            >
              {t(CLEAR_RATING)}
            </button>
          )}
        </div>
      </fieldset>
      {problem && (
        <p role="alert" data-testid="book-rating-error" className="mt-1 text-[14px] text-red-700 dark:text-red-300">
          {t(problemMessage(problem))}
          {problem === 'signed_out' && <SignInAgain testId="book-rating-sign-in" />}
        </p>
      )}
    </div>
  )
}
