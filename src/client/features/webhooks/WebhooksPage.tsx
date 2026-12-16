import { Trans, useLingui } from '@lingui/react/macro'
import { Webhook as WebhookIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { CONFIRM_AGAIN } from '~/client/features/account/account-messages'
import { ConfirmFirst } from '~/client/features/account/ConfirmFirst'
import { useSubmitOnce } from '~/client/features/account/submit-once'
import { AccountPage, Button, DateTime, mutedText, Notice, Section, TextField } from '~/client/features/account/ui'
import type { AddProblem, WebhookShown, WebhooksPageData } from '~/server/webhooks/actions'
import {
  MAX_WEBHOOKS,
  WEBHOOK_EVENTS,
  type WebhookDeliveryView,
  type WebhookEvent,
  type WebhookView,
} from '~/shared/webhooks/contract'
import {
  ADD_MESSAGES,
  EVENT_CHOICES,
  EVENT_NAMES,
  FULL_MESSAGE,
  isAddressProblem,
  isDone,
  NOTICE_MESSAGES,
  outcomeText,
  PAUSE_MESSAGES,
  reasonText,
  type WebhookNotice,
} from './webhook-text'

const PAGE = '/account/webhooks'
const ADD_ERROR = 'webhook-add-error'
const https = 'https://'
const http = 'http://'

type Refused = Extract<WebhookShown, { kind: 'refused' }>

function EventChoices({ chosen, describedBy }: { chosen: readonly WebhookEvent[]; describedBy?: string }) {
  const { t } = useLingui()
  return (
    <fieldset aria-describedby={describedBy}>
      <legend className="text-[14px] font-medium text-ink">
        <Trans>Send an event when</Trans>
      </legend>
      <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
        {WEBHOOK_EVENTS.map((event) => (
          <label key={event} className="flex min-h-11 items-center gap-2.5 text-[15px] text-ink">
            <input
              type="checkbox"
              name="event"
              value={event}
              defaultChecked={chosen.includes(event)}
              data-testid="webhook-event"
              data-key={event}
              className="size-4 accent-[var(--color-accent)]"
            />
            {t(EVENT_CHOICES[event])}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** The current password, asked for again; an account with none has confirmed at its provider instead. */
function PasswordField({
  id,
  testId,
  username,
  problem,
}: {
  id: string
  testId: string
  username: string
  problem?: AddProblem
}) {
  const { t } = useLingui()
  const wrong = problem === 'current'
  return (
    <>
      <input type="hidden" name="username" autoComplete="username" value={username} />
      <TextField
        id={id}
        data-testid={testId}
        label={t`Current password`}
        name="current"
        type="password"
        autoComplete="current-password"
        required
        maxLength={1024}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? ADD_ERROR : undefined}
      />
    </>
  )
}

function AddForm({ page, refused }: { page: WebhooksPageData; refused: Refused | undefined }) {
  const { t } = useLingui()
  const submitOnce = useSubmitOnce()
  const wrongAddress = refused !== undefined && isAddressProblem(refused.problem)
  const noEvents = refused?.problem === 'events'
  return (
    <form method="post" action={PAGE} onSubmit={submitOnce} className="mt-5 space-y-5" data-testid="webhook-add">
      <input type="hidden" name="intent" value="add" />
      <TextField
        label={t`Address`}
        hint={
          page.privateAllowed
            ? t`Starts with ${https}, or ${http} on your own network.`
            : t`Starts with ${https}. Copy it whole from the service that receives the events.`
        }
        name="url"
        inputMode="url"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        required
        maxLength={500}
        defaultValue={refused?.url}
        data-testid="webhook-url"
        aria-invalid={wrongAddress || undefined}
        aria-describedby={wrongAddress ? ADD_ERROR : undefined}
      />
      <EventChoices chosen={refused?.events ?? WEBHOOK_EVENTS} describedBy={noEvents ? ADD_ERROR : undefined} />
      {!page.confirmation && (
        <PasswordField
          id="field-webhook-current"
          testId="webhook-password"
          username={page.username}
          problem={refused?.problem}
        />
      )}
      <Button data-testid="webhook-add-submit">
        <WebhookIcon className="size-4" aria-hidden />
        <Trans>Add webhook</Trans>
      </Button>
    </form>
  )
}

/** A button that posts one change to one webhook. */
function ChangeButton({
  webhook,
  intent,
  testId,
  variant = 'secondary',
  children,
}: {
  webhook: WebhookView
  intent: 'test' | 'resume' | 'remove'
  testId: string
  variant?: 'primary' | 'secondary' | 'danger'
  children: ReactNode
}) {
  const submitOnce = useSubmitOnce()
  return (
    <form method="post" action={PAGE} onSubmit={submitOnce}>
      <input type="hidden" name="intent" value={intent} />
      <input type="hidden" name="id" value={webhook.id} />
      <Button variant={variant} data-testid={testId} data-key={webhook.id}>
        {children}
        <span className="sr-only"> {webhook.url}</span>
      </Button>
    </form>
  )
}

function Delivery({ delivery, paused }: { delivery: WebhookDeliveryView; paused: boolean }) {
  const { t } = useLingui()
  const reason = reasonText(delivery)
  return (
    <li className="py-2.5 text-[14px]" data-testid="webhook-delivery">
      <p className="flex flex-wrap gap-x-3 text-ink">
        <span className="font-medium">{t(EVENT_NAMES[delivery.event])}</span>
        <span>{t(outcomeText(delivery, paused))}</span>
        <span className="text-muted">
          <DateTime iso={delivery.at} />
        </span>
      </p>
      {reason && <p className="text-muted">{t(reason)}</p>}
      {!paused && delivery.attempts > 0 && delivery.nextAttemptAt && (
        <p className="text-muted">
          <Trans>
            Next try: <DateTime iso={delivery.nextAttemptAt} />
          </Trans>
        </p>
      )}
    </li>
  )
}

/** Not a flex box, which would drop the triangle that shows it opens. */
const summaryClass = 'min-h-11 cursor-pointer py-2.5 text-[14.5px] leading-6 font-semibold text-ink'

function Row({ webhook, page }: { webhook: WebhookView; page: WebhooksPageData }) {
  const { t } = useLingui()
  const submitOnce = useSubmitOnce()
  const { url, paused, deliveries } = webhook
  return (
    <li className="py-6 first:pt-0 last:pb-0" data-testid="webhook-row" data-key={webhook.id}>
      <h3 className="font-mono text-[14px] font-medium break-all text-ink">{url}</h3>
      <p className="mt-1 text-[14px] text-muted">
        {webhook.lastSuccessAt ? (
          <Trans>
            Last delivered <DateTime iso={webhook.lastSuccessAt} />
          </Trans>
        ) : (
          <Trans>Nothing delivered yet</Trans>
        )}
      </p>
      {paused && (
        <Notice kind="warning" data-testid="webhook-paused">
          {t(PAUSE_MESSAGES[paused])}
        </Notice>
      )}
      <form method="post" action={PAGE} className="mt-4 space-y-3">
        <input type="hidden" name="intent" value="events" />
        <input type="hidden" name="id" value={webhook.id} />
        <EventChoices chosen={webhook.events} />
        <Button variant="secondary" data-testid="webhook-events-save" data-key={webhook.id}>
          <Trans>Save events</Trans>
          <span className="sr-only"> {url}</span>
        </Button>
      </form>
      <div className="mt-3 flex flex-wrap gap-3">
        {paused && (
          <ChangeButton webhook={webhook} intent="resume" testId="webhook-resume" variant="primary">
            <Trans>Resume</Trans>
          </ChangeButton>
        )}
        <ChangeButton webhook={webhook} intent="test" testId="webhook-test">
          <Trans>Send test</Trans>
        </ChangeButton>
        <ChangeButton webhook={webhook} intent="remove" testId="webhook-remove" variant="danger">
          <Trans>Remove</Trans>
        </ChangeButton>
      </div>
      {deliveries.length > 0 && (
        <details className="mt-3" open={paused !== null || deliveries[0]?.outcome === 'failed'}>
          <summary className={summaryClass}>
            <Trans>Latest deliveries</Trans>
          </summary>
          <ul className="divide-y divide-line">
            {deliveries.map((delivery) => (
              <Delivery key={delivery.id} delivery={delivery} paused={paused !== null} />
            ))}
          </ul>
        </details>
      )}
      <details className="mt-1">
        <summary className={summaryClass}>
          <Trans>Make a new secret</Trans>
        </summary>
        <p className={mutedText}>
          <Trans>
            The old secret stops working at once, so give the new one to the service that receives the events straight
            away.
          </Trans>
        </p>
        <ConfirmFirst confirmation={page.confirmation} next={PAGE} testId="webhook-renew-sso-confirm">
          <form method="post" action={PAGE} onSubmit={submitOnce} className="mt-4 space-y-4">
            <input type="hidden" name="intent" value="renew" />
            <input type="hidden" name="id" value={webhook.id} />
            {!page.confirmation && (
              <PasswordField
                id={`field-webhook-renew-${webhook.id}`}
                testId="webhook-renew-password"
                username={page.username}
              />
            )}
            <Button variant="secondary" data-testid="webhook-renew" data-key={webhook.id}>
              <Trans>Make a new secret</Trans>
              <span className="sr-only"> {url}</span>
            </Button>
          </form>
        </ConfirmFirst>
      </details>
    </li>
  )
}

function NewSecret({ secret, renewed }: { secret: string; renewed: boolean }) {
  const { t } = useLingui()
  return (
    <Section id="secret" title={renewed ? t`Your webhook’s new secret` : t`Your webhook’s secret`}>
      <p className={mutedText}>
        <Trans>
          Give this to the service that receives the events, so it can check that they come from Folio. Copy it now:
          Folio won’t show it again.
        </Trans>
      </p>
      <p className="mt-4 font-mono text-[15px] break-all text-ink select-all" data-testid="webhook-secret">
        {secret}
      </p>
      {/** A full page load rather than a router link, so the browser drops this page and its secret. */}
      <a
        href={PAGE}
        data-testid="webhook-secret-done"
        className="mt-6 inline-flex h-12 items-center rounded-xl bg-accent-fill px-5 text-[15px] font-semibold text-on-accent transition hover:brightness-105"
      >
        <Trans>I’ve copied it</Trans>
      </a>
    </Section>
  )
}

/** The reader's webhooks: plain forms, so it works without JavaScript. `shown` is what a form's own answer shows. */
export function WebhooksPage({
  page,
  shown,
  notice,
}: {
  page: WebhooksPageData
  shown: WebhookShown | undefined
  notice: WebhookNotice | undefined
}) {
  const { t } = useLingui()
  const refused = shown?.kind === 'refused' ? shown : undefined
  const full = page.webhooks.length >= MAX_WEBHOOKS
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Webhooks`}
      titleTestId="webhooks-title"
      lead={t`Have Folio tell another service, such as Zapier, Make, n8n or Home Assistant, as soon as you change a highlight or save an article.`}
      nav
    >
      {notice && (
        <Notice kind={isDone(notice) ? 'success' : 'error'} data-testid="webhook-notice">
          {t(page.confirmation && notice === 'current' ? CONFIRM_AGAIN : NOTICE_MESSAGES[notice])}
        </Notice>
      )}
      {refused && (
        <Notice kind="error" id={ADD_ERROR} data-testid="webhook-add-error">
          {t(page.confirmation && refused.problem === 'current' ? CONFIRM_AGAIN : ADD_MESSAGES[refused.problem])}
        </Notice>
      )}
      {shown?.kind === 'secret' && <NewSecret secret={shown.secret} renewed={shown.renewed} />}
      {page.on ? (
        <>
          {page.webhooks.length > 0 && (
            <Section id="webhooks" title={t`Your webhooks`}>
              <ul className="divide-y divide-line">
                {page.webhooks.map((webhook) => (
                  <Row key={webhook.id} webhook={webhook} page={page} />
                ))}
              </ul>
            </Section>
          )}
          <Section id="add" title={t`Add a webhook`}>
            <p className={mutedText}>
              <Trans>
                Folio sends each event to the address you give, signed so the service can check it. A highlight goes
                with its text, your note and tags, and the book’s title; an article with its title, author and address.
              </Trans>
            </p>
            {full ? (
              <p className="mt-4 text-[14.5px] font-medium text-ink" data-testid="webhook-full">
                {t(FULL_MESSAGE)}
              </p>
            ) : (
              <ConfirmFirst confirmation={page.confirmation} next={PAGE} testId="webhook-sso-confirm">
                <AddForm page={page} refused={refused} />
              </ConfirmFirst>
            )}
          </Section>
        </>
      ) : (
        <p className={`${mutedText} mt-8`} data-testid="webhook-off">
          <Trans>Webhooks are off on this server: it has no key to keep their signing secrets with.</Trans>
        </p>
      )}
    </AccountPage>
  )
}
