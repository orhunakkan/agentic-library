import { Trans, useLingui } from '@lingui/react/macro'
import { type ErrorComponentProps, Link, useRouter } from '@tanstack/react-router'

/**
 * What a reader sees when a page fails: a way back, and the request's id as a reference they can quote to the site's
 * owner, who finds the same id on the server's log lines for that page (`server/request-log.ts`).
 */
export function ErrorPage({ requestId, onRetry }: { requestId: string | undefined; onRetry: () => void }) {
  const { t } = useLingui()
  return (
    <main
      id="main"
      className="mx-auto flex min-h-[70vh] max-w-xl flex-col items-center justify-center px-6 text-center"
      style={{ paddingBottom: 'var(--player-h)' }}
    >
      <p className="eyebrow text-accent">{t`Error`}</p>
      <h1 className="mt-3 font-display text-[clamp(34px,4vw,48px)] leading-[1.05] font-bold tracking-[-0.03em] text-balance text-ink">
        {t`Something went wrong`}
      </h1>
      <p className="mt-3 text-muted">{t`Try again, or go back to the library.`}</p>
      {requestId && (
        <p className="mt-3 text-[13.5px] text-muted">
          <Trans>
            If it keeps happening, quote this to the site’s owner.{' '}
            <span className="font-mono">Reference: {requestId}</span>
          </Trans>
        </p>
      )}
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex h-12 items-center rounded-xl bg-accent-fill px-6 text-[15px] font-semibold text-on-accent transition hover:brightness-105"
        >
          {t`Try again`}
        </button>
        <Link
          to="/library"
          className="inline-flex h-12 items-center rounded-xl border border-line px-6 text-[15px] font-semibold text-ink transition hover:bg-surface"
        >
          {t`Back to the library`}
        </Link>
      </div>
    </main>
  )
}

/**
 * The error page for any route that fails, on the server and in the browser alike: the router's default error
 * component, the root's, and the fallback of routes with an offline case of their own. It shows the page's request id
 * from the router's context, never the error's own text.
 */
export function RouteError({ reset }: ErrorComponentProps) {
  const router = useRouter()
  return (
    <ErrorPage
      requestId={router.options.context.requestId}
      onRetry={() => {
        reset()
        void router.invalidate()
      }}
    />
  )
}
