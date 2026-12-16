import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { WEBHOOK_NOTICES } from '~/client/features/webhooks/webhook-text'
import { Route } from '~/routes/account/webhooks'
import type { AddProblem, WebhookShown, WebhooksPageData } from '~/server/webhooks/actions'
import type { DeliveryProblem, WebhookDeliveryView, WebhookView } from '~/shared/webhooks/contract'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'

const server = vi.hoisted(() => ({ getWebhooksPage: vi.fn<() => Promise<WebhooksPageData>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the page's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/webhooks/actions', () => ({ handleWebhooks: vi.fn() }))

/** Digits and punctuation only, so no data reads as English. */
const URL_SAVED = 'https://1.2.3.4/5?6=7'
const ID = '6f1c0000-0000-4000-8000-000000000001'

const delivery = (over: Partial<WebhookDeliveryView>): WebhookDeliveryView => ({
  id: String(Math.random()),
  event: 'highlight.created',
  at: '2026-12-15T09:00:00.000Z',
  attempts: 1,
  outcome: 'delivered',
  status: 204,
  problem: null,
  nextAttemptAt: null,
  ...over,
})

const PROBLEMS: DeliveryProblem[] = ['scheme', 'address', 'own_host', 'redirect', 'timeout', 'unreachable', 'internal']
/** One of each way a delivery can stand. */
const EVERY_DELIVERY = [
  delivery({}),
  delivery({ event: 'ping', outcome: 'failed', status: 500 }),
  delivery({ event: 'highlight.deleted', outcome: 'waiting', attempts: 0, status: null, nextAttemptAt: null }),
  delivery({ event: 'highlight.updated', outcome: 'waiting', status: 503, nextAttemptAt: '2026-12-15T11:00:00.000Z' }),
  delivery({ event: 'article.saved', outcome: 'skipped', attempts: 0, status: null }),
  ...PROBLEMS.map((problem) => delivery({ outcome: 'failed', attempts: 8, status: null, problem })),
]

const webhook = (over: Partial<WebhookView> = {}): WebhookView => ({
  id: ID,
  url: URL_SAVED,
  events: ['highlight.created', 'article.saved'],
  paused: null,
  createdAt: '2026-12-15T08:00:00.000Z',
  lastSuccessAt: null,
  deliveries: [],
  ...over,
})

const data = (over: Partial<WebhooksPageData> = {}): WebhooksPageData => ({
  on: true,
  username: 'ádá',
  privateAllowed: false,
  confirmation: null,
  webhooks: [],
  ...over,
})

beforeEach(() => {
  server.getWebhooksPage.mockResolvedValue(data())
})

const open = (
  over: Partial<WebhooksPageData> = {},
  { query = '', shown, ...context }: TestRouteContext & { query?: string; shown?: WebhookShown } = {},
) => {
  server.getWebhooksPage.mockResolvedValue(data(over))
  return mountRoute(
    Route,
    '/account/webhooks',
    { sourceUrl: null },
    {
      url: `/account/webhooks${query}`,
      context: { viewer: { username: 'ádá' }, ...context },
      serverContext: shown && { webhook: shown },
    },
  )
}

const row = () => page.getByTestId('webhook-row')
const fieldsOf = (form: Element | null) => {
  if (!(form instanceof HTMLFormElement)) throw new Error('not a form')
  return { post: [form.getAttribute('method'), form.getAttribute('action')], fields: [...new FormData(form)] }
}
const POST = ['post', '/account/webhooks']
const formWith = (testId: string) => fieldsOf(page.getByTestId(testId).element().closest('form'))

describe('/account/webhooks', () => {
  it('sends a signed-out visitor to sign in', async () => {
    const router = await open({}, { viewer: null })
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ next: '/account/webhooks' })
  })

  it('has its own title and tab, and a plain form that adds a webhook with every event chosen', async () => {
    const router = await open()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Webhooks' })).toBeVisible()
    expect(pageTitle(router)).toBe('Webhooks | Folio')
    await expect
      .element(page.getByRole('navigation', { name: 'Account' }).getByRole('link', { name: 'Webhooks' }))
      .toHaveAttribute('aria-current', 'page')
    await page.getByLabelText('Address').fill('https://hooks.example.com/')
    await page.getByLabelText('Current password').fill('secret words')
    expect(fieldsOf(page.getByTestId('webhook-add').element())).toEqual({
      post: POST,
      fields: [
        ['intent', 'add'],
        ['url', 'https://hooks.example.com/'],
        ['event', 'highlight.created'],
        ['event', 'highlight.updated'],
        ['event', 'highlight.deleted'],
        ['event', 'article.saved'],
        ['username', 'ádá'],
        ['current', 'secret words'],
      ],
    })
    await expectNoAxeViolations()
  })

  it('shows a new secret once, with a link that loads the page again without it', async () => {
    await open({ webhooks: [webhook()] }, { shown: { kind: 'secret', secret: 'whsec_0123', renewed: false } })
    await expect.element(page.getByTestId('webhook-secret')).toHaveTextContent('whsec_0123')
    await expect
      .element(page.getByRole('link', { name: 'I’ve copied it' }))
      .toHaveAttribute('href', '/account/webhooks')
    await expectNoAxeViolations()
  })

  it('keeps what was typed when a webhook is refused, and says why on its field', async () => {
    const shown: WebhookShown = {
      kind: 'refused',
      problem: 'scheme',
      url: 'http://1.2.3.4/',
      events: ['article.saved'],
    }
    await open({}, { shown })
    const address = page.getByLabelText('Address')
    await expect.element(address).toHaveValue('http://1.2.3.4/')
    await expect.element(address).toHaveAttribute('aria-invalid', 'true')
    await expect.element(page.getByRole('alert')).toHaveTextContent('Use an address that starts with https://.')
    expect(fieldsOf(page.getByTestId('webhook-add').element()).fields.filter(([name]) => name === 'event')).toEqual([
      ['event', 'article.saved'],
    ])
    await expectNoAxeViolations()
  })

  it('marks the password when that was wrong', async () => {
    const shown: WebhookShown = { kind: 'refused', problem: 'current', url: URL_SAVED, events: ['article.saved'] }
    await open({}, { shown })
    await expect.element(page.getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'true')
    await expect.element(page.getByLabelText('Address')).not.toHaveAttribute('aria-invalid')
  })

  it('lists a webhook with a form for each change', async () => {
    await open({ webhooks: [webhook()] })
    await expect.element(row()).toMatchTextContent(URL_SAVED)
    expect(formWith('webhook-events-save')).toEqual({
      post: POST,
      fields: [
        ['intent', 'events'],
        ['id', ID],
        ['event', 'highlight.created'],
        ['event', 'article.saved'],
      ],
    })
    const change = (intent: string) => ({
      post: POST,
      fields: [
        ['intent', intent],
        ['id', ID],
      ],
    })
    expect(formWith('webhook-test')).toEqual(change('test'))
    expect(formWith('webhook-remove')).toEqual(change('remove'))
    await page.getByText('Make a new secret').click()
    expect(formWith('webhook-renew')).toEqual({
      post: POST,
      fields: [
        ['intent', 'renew'],
        ['id', ID],
        ['username', 'ádá'],
        ['current', ''],
      ],
    })
    expect(page.getByTestId('webhook-resume').query()).toBeNull()
  })

  it.each([
    ['failing', 'Paused, because its address didn’t take an event in eight tries over two days.'],
    ['gone', 'Paused, because its address answered that it’s gone (410).'],
    [
      'full',
      'Paused, because too many events were waiting for it. Resume sends them, and it pauses again if more come before there is room.',
    ],
    ['reset', 'Paused, because your password was reset. Check that this address is yours before you resume it.'],
  ] as const)('says why a webhook is paused, with a button to resume it: %s', async (paused, why) => {
    await open({ webhooks: [webhook({ paused, deliveries: EVERY_DELIVERY })] })
    await expect.element(page.getByTestId('webhook-paused')).toHaveTextContent(why)
    expect(formWith('webhook-resume')).toEqual({
      post: POST,
      fields: [
        ['intent', 'resume'],
        ['id', ID],
      ],
    })
    await expect.element(page.getByTestId('webhook-delivery').first()).toBeVisible()
    await expectNoAxeViolations()
  })

  it('says what came of each delivery', async () => {
    await open({ webhooks: [webhook({ deliveries: EVERY_DELIVERY })] })
    await page.getByText('Latest deliveries').click()
    const texts = page
      .getByTestId('webhook-delivery')
      .elements()
      .map((item) => item.textContent ?? '')
    const expected = [
      ['Highlight made', 'Delivered', 'The address answered 204.'],
      ['Test', 'Failed', 'The address answered 500.'],
      ['Highlight deleted', 'Waiting to be sent'],
      ['Highlight changed', 'Trying again', 'The address answered 503.'],
      ['Article saved', 'Skipped', 'deleted before it was sent'],
      ['https://'],
      ['private'],
      ['Folio’s own'],
      ['redirect'],
      ['10 seconds'],
      ['couldn’t reach'],
      ['in Folio'],
    ]
    expect(texts).toHaveLength(expected.length)
    for (const [i, parts] of expected.entries()) for (const part of parts) expect(texts[i]).toContain(part)
  })

  it('takes no sixth webhook', async () => {
    await open({ webhooks: Array.from({ length: 5 }, (_, i) => webhook({ id: `${ID.slice(0, -1)}${i}` })) })
    await expect.element(page.getByTestId('webhook-full')).toBeVisible()
    expect(page.getByTestId('webhook-add').query()).toBeNull()
  })

  it('has an account with no password confirm first', async () => {
    await open({ confirmation: { name: 'Ḱéýçĺóáḱ', confirmed: false } })
    await expect.element(page.getByTestId('webhook-sso-confirm')).toBeVisible()
    expect(page.getByTestId('webhook-add').query()).toBeNull()
  })

  it('asks for no password once such an account has confirmed', async () => {
    await open({ confirmation: { name: 'Ḱéýçĺóáḱ', confirmed: true } })
    await expect.element(page.getByTestId('webhook-add')).toBeVisible()
    expect(page.getByLabelText('Current password').query()).toBeNull()
  })

  it.each([
    ['in the form’s own answer', '', { kind: 'refused', problem: 'current', url: URL_SAVED, events: [] }],
    ['after a new secret was asked for', '?error=current', undefined],
  ] satisfies [string, string, WebhookShown | undefined][])(
    'tells such an account its confirmation ran out, not that a password was wrong: %s',
    async (_name, query, shown) => {
      await open({ confirmation: { name: 'Ḱéýçĺóáḱ', confirmed: false } }, { query, shown })
      await expect.element(page.getByRole('alert')).toHaveTextContent('Your confirmation ran out. Confirm again first.')
    },
  )

  it('promises no next try while the webhook is paused', async () => {
    await open({ webhooks: [webhook({ paused: 'failing', deliveries: EVERY_DELIVERY })] })
    const list = page.getByTestId('webhook-delivery')
    await expect.element(list.nth(3)).toMatchTextContent('Waiting until you resume')
    await expect.element(list.nth(3)).not.toMatchTextContent('Next try')
  })

  it('says webhooks are off on a server that can’t keep a secret', async () => {
    await open({ on: false })
    await expect.element(page.getByTestId('webhook-off')).toBeVisible()
    expect(page.getByTestId('webhook-add').query()).toBeNull()
  })

  it.each([
    ['?status=tested', 'status', 'The test was delivered.'],
    ['?error=test-failed', 'alert', 'The test wasn’t delivered. The webhook’s latest deliveries say why.'],
  ] as const)('shows what a form came back with: %s', async (query, role, text) => {
    await open({}, { query })
    await expect.element(page.getByRole(role)).toHaveTextContent(text)
  })

  it('shows nothing for a code it doesn’t know', async () => {
    await open({}, { query: '?error=nope&status=nope' })
    await expect.element(page.getByTestId('webhook-add')).toBeVisible()
    expect(page.getByRole('alert').query()).toBeNull()
  })

  const ADD_PROBLEMS: AddProblem[] = ['url', 'scheme', 'address', 'own-host', 'events', 'limit', 'current', 'locked']
  const paused = [webhook({ paused: 'gone', lastSuccessAt: '2026-12-15T09:00:00.000Z', deliveries: EVERY_DELIVERY })]
  it.each<[string, Parameters<typeof open>]>([
    ['empty', [{}]],
    ['private addresses allowed', [{ privateAllowed: true }]],
    ['off', [{ on: false }]],
    ['paused for good', [{ webhooks: paused }]],
    ['failing', [{ webhooks: [webhook({ paused: 'failing' })] }]],
    ['too full', [{ webhooks: [webhook({ paused: 'full' })] }]],
    ['paused by a reset', [{ webhooks: [webhook({ paused: 'reset' })] }]],
    ['confirmation ran out', [{ confirmation: { name: 'Ḱ', confirmed: false } }, { query: '?error=current' }]],
    ['a new secret', [{}, { shown: { kind: 'secret', secret: '1', renewed: false } }]],
    ['a renewed secret', [{}, { shown: { kind: 'secret', secret: '1', renewed: true } }]],
    ...WEBHOOK_NOTICES.map((notice): [string, Parameters<typeof open>] => [
      notice,
      [{}, { query: `?error=${notice}` }],
    ]),
    ...ADD_PROBLEMS.map((problem): [string, Parameters<typeof open>] => [
      `refused: ${problem}`,
      [{}, { shown: { kind: 'refused', problem, url: '', events: [] } }],
    ]),
  ])('leaves no English in the pseudo-locale: %s', async (_name, [over, options]) => {
    const router = await open(over, { ...options, locale: 'en-XA' })
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
    for (const details of document.querySelectorAll('details')) details.open = true
    const allowed = ['Folio', 'https', 'http']
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], allowed)).toEqual([])
  })
})
