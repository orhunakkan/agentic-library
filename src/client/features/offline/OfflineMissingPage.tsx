import { Trans } from '@lingui/react/macro'
/**
 * The page shown offline in place of something this device has no copy of: a way to try again, and the way to what is
 * downloaded. `testId` names its parts: `<testId>-title`, `<testId>-retry` and `<testId>-downloads`.
 */
export function OfflineMissingPage({
  title,
  text,
  downloadsLabel,
  testId,
}: {
  title: string
  text: string
  downloadsLabel: string
  testId: string
}) {
  return (
    <main
      id="main"
      className="mx-auto flex min-h-[70vh] max-w-xl flex-col items-center justify-center px-6 text-center"
      style={{ paddingBottom: 'var(--player-h)' }}
    >
      <h1
        data-testid={`${testId}-title`}
        className="font-display text-[clamp(34px,4vw,48px)] leading-[1.05] font-bold tracking-[-0.03em] text-balance text-ink"
      >
        {title}
      </h1>
      <p className="mt-3 text-muted">{text}</p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
        <button
          type="button"
          data-testid={`${testId}-retry`}
          onClick={() => window.location.reload()}
          className="inline-flex h-12 items-center rounded-xl bg-accent-fill px-6 text-[15px] font-semibold text-on-accent transition hover:brightness-105"
        >
          <Trans>Try again</Trans>
        </button>
        <a
          href="/offline.html"
          data-testid={`${testId}-downloads`}
          className="text-[15px] font-medium text-ink underline underline-offset-4"
        >
          {downloadsLabel}
        </a>
      </div>
    </main>
  )
}
