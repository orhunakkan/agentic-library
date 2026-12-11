import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/activity'
import type { ActivityEventView, ActivityPageView } from '~/shared/activity/contract'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { pageTitle, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountRoute, type TestRouteContext } from '../../../support/client/router'

const server = vi.hoisted(() => ({ getActivityPage: vi.fn<(input: { data: unknown }) => Promise<ActivityPageView>>() }))
vi.mock('~/server/account-functions', () => server)

const SIGN_IN: ActivityEventView = {
  id: '2',
  at: '2026-12-10T09:30:00.000Z',
  username: 'ada',
  event: 'login.succeeded',
  ip: '203.0.113.7',
  detail: [
    ['via', 'password'],
    ['device', 'Firefox on Linux'],
  ],
}
const SIGN_UP: ActivityEventView = {
  id: '1',
  at: '2026-12-09T22:15:00.000Z',
  username: null,
  event: 'signup.requested',
  ip: null,
  detail: [],
}

const AUDITOR: TestRouteContext = { viewer: { username: 'reader', role: 'auditor' } }

const view = (fields: Partial<ActivityPageView> = {}): ActivityPageView => ({
  filter: {},
  timeZone: 'Europe/Istanbul',
  events: [SIGN_IN, SIGN_UP],
  next: null,
  problem: null,
  ...fields,
})

function openActivity(answer: ActivityPageView, url = '/account/activity', context = AUDITOR) {
  server.getActivityPage.mockResolvedValue(answer)
  return mountRoute(Route, '/account/activity', { sourceUrl: null }, { url, context })
}

/** The table row of the event named `event`. */
const row = (event: string) => page.getByTestId('activity-event').filter({ hasText: event })

describe('the Activity page', () => {
  it('lists each event with its time in the viewer’s zone, account, IP and detail', async () => {
    await openActivity(view())
    await expect.element(page.getByTestId('activity-title')).toHaveTextContent('Activity')
    const signIn = row('login.succeeded')
    await expect.element(signIn.getByRole('cell').first()).toHaveTextContent('10 Dec 2026, 12:30')
    await expect.element(signIn.getByRole('link', { name: 'ada' })).toHaveAttribute('href', '/account/users#user-ada')
    await expect.element(signIn.getByText('login.succeeded')).toBeVisible()
    await expect.element(signIn.getByText('203.0.113.7')).toBeVisible()
    await expect.element(signIn.getByText('Firefox on Linux')).toBeVisible()
    await expect.element(row('signup.requested').getByText('No account')).toBeVisible()
    await expectNoAxeViolations()
  })

  it('asks for the filter in the URL, and fills the form from it', async () => {
    const filter = { user: 'ada', event: 'login.', ip: '203.0.113.0/24', from: '2026-12-01', to: '2026-12-10' }
    await openActivity(
      view({ filter }),
      '/account/activity?user=ada&event=login.&ip=203.0.113.0%2F24&from=2026-12-01&to=2026-12-10',
    )
    expect(server.getActivityPage).toHaveBeenCalledWith({ data: filter })
    await expect.element(page.getByRole('textbox', { name: 'Account' })).toHaveValue('ada')
    await expect.element(page.getByLabelText('Event')).toHaveValue('login.')
    await expect.element(page.getByLabelText('IP address or range')).toHaveValue('203.0.113.0/24')
    await expect.element(page.getByLabelText('From')).toHaveValue('2026-12-01')
    await expect.element(page.getByLabelText('To')).toHaveValue('2026-12-10')
    await expect.element(page.getByRole('link', { name: 'Clear filters' })).toHaveAttribute('href', '/account/activity')
  })

  it('with JavaScript, puts the filled-in fields in the URL and loads the page again, leaving out the empty ones', async () => {
    const router = await openActivity(view())
    await page.getByRole('textbox', { name: 'Account' }).fill('Ada')
    await page.getByLabelText('Event').selectOptions('login.')
    await page.getByTestId('activity-filter').click()
    await expect.poll(() => router.state.location.search).toEqual({ user: 'ada', event: 'login.' })
    expect(server.getActivityPage).toHaveBeenLastCalledWith({ data: { user: 'ada', event: 'login.' } })
  })

  it('is a plain GET form, so it filters without JavaScript', async () => {
    await openActivity(view())
    const element = page.getByTestId('activity-filter').element().closest('form')
    expect(element?.getAttribute('method')).toBe('get')
    expect(element?.getAttribute('action')).toBe('/account/activity')
  })

  it('links to the older events with the same filter', async () => {
    await openActivity(view({ filter: { event: 'login.' }, next: 'b2xkZXI' }), '/account/activity?event=login.')
    await expect
      .element(page.getByRole('link', { name: 'Older events' }))
      .toHaveAttribute('href', '/account/activity?event=login.&after=b2xkZXI')
  })

  it('offers the filtered events as a CSV download, from the newest whatever the page', async () => {
    await openActivity(view({ filter: { event: 'login.', ip: '203.0.113.0/24', after: 'b2xkZXI' } }))
    await expect
      .element(page.getByRole('link', { name: 'Download as CSV' }))
      .toHaveAttribute('href', '/account/activity.csv?event=login.&ip=203.0.113.0%2F24')
  })

  it('says when nothing matches', async () => {
    await openActivity(view({ events: [], filter: { user: 'nobody' } }), '/account/activity?user=nobody')
    await expect.element(page.getByTestId('activity-empty')).toHaveTextContent('No events match these filters.')
  })

  it('says when the IP isn’t one, at the field', async () => {
    await openActivity(view({ events: [], filter: { ip: 'nope' }, problem: 'ip' }), '/account/activity?ip=nope')
    await expect.element(page.getByTestId('activity-ip-problem')).toBeVisible()
    await expect.element(page.getByLabelText('IP address or range')).toHaveAttribute('aria-invalid', 'true')
  })

  it.each([
    ['an auditor', 'auditor', true],
    ['an admin', 'admin', true],
    ['a member', 'member', false],
  ] as const)('is an account tab for %s: %s', async (_who, role, shown) => {
    await openActivity(view(), '/account/activity', { viewer: { username: 'someone', role } })
    const tabs = page
      .getByTestId('account-tab')
      .elements()
      .map((tab) => tab.getAttribute('data-key'))
    expect(tabs.includes('activity')).toBe(shown)
  })
})

/**
 * The events the text tests show. Their accounts and detail are accented, as a username or a recorded value is data,
 * which never reads as English left untranslated in the pseudo-locale.
 */
const TEXT_EVENTS: ActivityEventView[] = [
  { ...SIGN_IN, username: 'ādā', detail: [['vīā', 'pāśśwōrd']] },
  { ...SIGN_UP },
  { id: '0', at: '2026-12-09T20:00:00.000Z', username: 'bōss', event: 'logout', ip: '2001:db8::1', detail: [] },
]

/** Every state of the Activity page: events listed, filtered with a next page, nothing yet, nothing matching, a bad IP. */
const ACTIVITY_STATES: [string, ActivityPageView, string][] = [
  ['events', view({ events: TEXT_EVENTS }), '/account/activity'],
  [
    'filtered, with older events',
    view({ events: TEXT_EVENTS, filter: { event: 'login.' }, next: 'b2xkZXI' }),
    '/account/activity?event=login.',
  ],
  ['no events yet', view({ events: [] }), '/account/activity'],
  ['nothing matching', view({ events: [], filter: { user: 'nōbōdy' } }), '/account/activity?user=n%C5%8Db%C5%8Ddy'],
  ['an IP that isn’t one', view({ events: [], filter: { ip: 'nope' }, problem: 'ip' }), '/account/activity?ip=nope'],
]

/** What the event filter offers: each group's label, then each option, as a reader opening it meets them. */
const eventOptions = () =>
  [
    ...document.querySelectorAll<HTMLOptGroupElement | HTMLOptionElement>(
      '#activity-event optgroup, #activity-event option',
    ),
  ].map((element) => (element instanceof HTMLOptGroupElement ? element.label : element.text))

describe('the Activity page’s text', () => {
  it.each(ACTIVITY_STATES)('reads in English as it did before translation: %s', async (_state, answer, url) => {
    const router = await openActivity(answer, url)
    await expect.element(page.getByTestId('activity-title')).toBeVisible()
    expect({ title: pageTitle(router), text: visibleText(document.body), options: eventOptions() }).toMatchSnapshot()
  })

  it.each(ACTIVITY_STATES)('leaves no English in the pseudo-locale: %s', async (_state, answer, url) => {
    const router = await openActivity(answer, url, { ...AUDITOR, locale: 'en-XA' })
    await expect.element(page.getByTestId('activity-title')).toBeVisible()
    /**
     * The viewer's time zone as Intl names it, Europe/Istanbul, and the events' IP addresses are data. Each is taken
     * out of the text whole, so a letter of an IPv6 address can't pass for a word elsewhere on the page.
     */
    const data = [answer.timeZone, ...answer.events.flatMap((event) => (event.ip ? [event.ip] : []))]
    const text = [pageTitle(router), ...textWithoutTimes(), ...eventOptions()].map((line) =>
      data.reduce((rest, value) => rest.replaceAll(value, ''), line),
    )
    expect(untranslatedWords(text, ['Folio'])).toEqual([])
  })
})

/**
 * The page's text with every time written as its ISO timestamp. Intl writes a date in the page's locale with words of
 * its own, such as a month's name, which the pseudo-locale's catalogue doesn't accent.
 */
function textWithoutTimes(): string[] {
  for (const time of document.querySelectorAll<HTMLTimeElement>('time')) time.textContent = time.dateTime
  return visibleText(document.body)
}
