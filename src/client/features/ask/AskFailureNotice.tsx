import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import type { AiProvider } from '~/shared/lib/ai-models'
import { canRetry, failureMessage } from './ask-problems'
import type { AskFailure } from './use-ask'

/**
 * The turn that says why an answer failed, with API keys when the key is the problem and Retry when retrying helps.
 * `text` and `retryable` word a problem Ask's own texts don't cover, such as GitHub's for a repository.
 */
export function AskFailureNotice({
  failure,
  onRetry,
  provider,
  text,
  retryable,
}: {
  failure: Pick<AskFailure, 'problem' | 'retryAt' | 'action'>
  onRetry: () => void
  provider: AiProvider
  text?: MessageDescriptor
  retryable?: boolean
}) {
  const { t, i18n } = useLingui()
  return (
    <li
      role="alert"
      data-testid="ask-error"
      className="rounded-xl border border-r-line bg-r-page px-3.5 py-3 text-[14px] leading-relaxed"
    >
      <p>{t(text ?? failureMessage(failure.problem, failure.retryAt, failure.action, provider, i18n.locale))}</p>
      {failure.problem === 'key_rejected' && (
        <Link
          to="/account/api-keys"
          data-testid="ask-error-api-keys"
          className="mt-1 inline-block text-r-accent underline underline-offset-2"
        >
          {t`API keys`}
        </Link>
      )}
      {(retryable ?? canRetry(failure.problem)) && (
        <button
          type="button"
          onClick={onRetry}
          data-testid="ask-retry"
          className="mt-2 inline-flex h-10 items-center rounded-full border border-r-line px-4 text-[13.5px] font-medium transition hover:border-r-accent/60"
        >
          {t`Retry`}
        </button>
      )}
    </li>
  )
}
