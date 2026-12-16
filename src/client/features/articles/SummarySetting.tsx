import { Trans, useLingui } from '@lingui/react/macro'
import { AppLink } from '~/client/components/AppLink'
import { Button, mutedText, Section } from '~/client/features/account/ui'
import type { ArticleSummarySetting } from '~/shared/articles/contract'
import { aiModelName, isAiModel, providerName } from '~/shared/lib/ai-models'

/** What turning it on does: the model asked, and where the article's text and the shelves' names go. */
function WhatIsSent({ answers }: { answers: ArticleSummarySetting['answers'] }) {
  if (!answers)
    return (
      <Trans>
        Your own AI model can write a short summary of each article you save, and suggest shelves for it. First, add an
        API key for the model you chose, or your own endpoint, on{' '}
        <AppLink
          href="/account/api-keys"
          className="font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent"
          data-testid="articles-summary-keys"
        >
          API keys
        </AppLink>
        .
      </Trans>
    )
  const { provider, model } = answers
  if (provider === 'compatible')
    return (
      <Trans>
        Your Ask model, now {model}, writes a short summary of each article you save, and suggests shelves for it. The
        article’s text and the names of your shelves go to your own endpoint. If you change your Ask model, they go to
        the new one. Nothing is put on a shelf until you press it.
      </Trans>
    )
  const name = isAiModel(model) ? aiModelName(model) : model
  const maker = providerName(provider)
  return (
    <Trans>
      Your Ask model, now {name}, writes a short summary of each article you save, and suggests shelves for it. The
      article’s text and the names of your shelves go to {maker} on your own API key, and they bill you for it. If you
      change your Ask model, they go to the new one. Nothing is put on a shelf until you press it.
    </Trans>
  )
}

/**
 * The article summaries setting on the Articles page: a plain form post, so it works without JavaScript. It can't be
 * turned on with no key or endpoint, and can always be turned off.
 */
export function SummarySetting({ setting: { on, answers } }: { setting: ArticleSummarySetting }) {
  const { t } = useLingui()
  return (
    <Section id="article-summaries" title={t`Summarise new articles with my AI model`}>
      <div
        className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
        data-testid="articles-summary-setting"
      >
        <p className={mutedText}>
          <WhatIsSent answers={answers} />
        </p>
        <form method="post" action="/account/articles" className="shrink-0">
          <input type="hidden" name="intent" value={on ? 'summary-off' : 'summary-on'} />
          <Button
            variant="secondary"
            disabled={!on && !answers}
            data-testid={on ? 'articles-summary-off' : 'articles-summary-on'}
          >
            {on ? t`Turn off summaries` : t`Turn on summaries`}
          </Button>
        </form>
      </div>
    </Section>
  )
}
