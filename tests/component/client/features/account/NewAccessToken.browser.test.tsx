import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'
import { NewAccessToken } from '~/client/features/account/NewAccessToken'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'
import { shownText } from '../../../../support/client/page-text'

const TOKEN = `folio_at_${'a'.repeat(43)}`

/** The server's answer, as POST /account/tokens/new gives it. */
const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const MADE = {
  token: TOKEN,
  tokenType: 'Bearer',
  id: '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
  name: 'Agent',
  scope: 'read',
  expiresAt: '2026-12-09T09:00:00.000Z',
}

const password = page.getByLabelText('Current password')

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch')
})

async function openForm() {
  await page.getByRole('button', { name: 'Make a token' }).click()
}

async function submit() {
  await page.getByRole('button', { name: 'Make token' }).click()
}

describe('NewAccessToken', () => {
  it('sends the name, lifetime, scope and password, then shows the token once and refreshes the list', async () => {
    fetchSpy.mockResolvedValue(answer(201, { ...MADE, scope: 'write' }))
    const made = vi.fn()
    mount(<NewAccessToken onMade={made} />)

    await openForm()
    await page.getByLabelText('Name').fill('Agent')
    await page.getByLabelText('Lasts (days)').fill('7')
    await page.getByRole('radio', { name: 'Read and write' }).click()
    await password.fill('a long enough passphrase')
    await submit()

    const shown = page.getByLabelText('Your new access token')
    await expect.element(shown).toHaveValue(TOKEN)
    await expect.element(shown).toHaveAttribute('readonly')
    await expect.element(page.getByText('Copy it now. Folio won’t show it again.')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Copy' })).toBeVisible()
    expect(made).toHaveBeenCalledOnce()
    expect(fetchSpy).toHaveBeenCalledOnce()
    const [url, init] = fetchSpy.mock.calls[0] ?? []
    expect(url).toBe('/account/tokens/new')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({
      name: 'Agent',
      expiresInDays: 7,
      scope: 'write',
      password: 'a long enough passphrase',
    })

    await page.getByRole('button', { name: 'Done' }).click()
    await expect.element(page.getByLabelText('Your new access token')).not.toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Make a token' })).toBeVisible()
  })

  it('makes a read-only, 30-day token unless the reader changes it', async () => {
    fetchSpy.mockResolvedValue(answer(201, MADE))
    mount(<NewAccessToken onMade={() => {}} />)

    await openForm()
    await expect.element(page.getByRole('radio', { name: 'Read only' })).toBeChecked()
    await expect.element(page.getByLabelText('Lasts (days)')).toHaveValue(30)
    await page.getByLabelText('Name').fill('Reader')
    await password.fill('a long enough passphrase')
    await submit()

    await expect.element(page.getByLabelText('Your new access token')).toBeVisible()
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toMatchObject({ expiresInDays: 30, scope: 'read' })
  })

  it('says a wrong password beside the field, and shows no token', async () => {
    fetchSpy.mockResolvedValue(answer(401, { error: 'invalid_credentials' }))
    const made = vi.fn()
    mount(<NewAccessToken onMade={made} />)

    await openForm()
    await page.getByLabelText('Name').fill('Agent')
    await password.fill('not my password at all')
    await submit()

    const error = page.getByRole('alert')
    await expect.element(error).toHaveTextContent('Your password is incorrect.')
    await expect.element(password).toHaveAttribute('aria-invalid', 'true')
    await expect.element(password).toHaveAccessibleDescription('Your password is incorrect.')
    await expect.element(page.getByLabelText('Your new access token')).not.toBeInTheDocument()
    expect(made).not.toHaveBeenCalled()
  })

  it.each([
    [429, { error: 'limited' }, 'Too many wrong passwords. Try again in 15 minutes.'],
    [
      409,
      { error: 'quota', max: 10 },
      'You have 10 access tokens, the most an account can have. Revoke one to make another.',
    ],
    [400, { error: 'invalid' }, 'Check the name and the number of days, from 1 to 30.'],
    [401, { error: 'signed_out' }, 'You’ve been signed out. Sign in again to make a token.'],
    [500, { error: 'failed' }, 'Something went wrong. Try again in a few minutes.'],
  ])('says what went wrong when the server answers %i', async (status, body, text) => {
    fetchSpy.mockResolvedValue(answer(status, body))
    mount(<NewAccessToken onMade={() => {}} />)

    await openForm()
    await page.getByLabelText('Name').fill('Agent')
    await password.fill('a long enough passphrase')
    await submit()

    await expect.element(page.getByRole('alert')).toHaveTextContent(text)
    await expect.element(password).not.toHaveAttribute('aria-invalid')
  })

  it('says it couldn’t reach Folio when the request fails', async () => {
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
    mount(<NewAccessToken onMade={() => {}} />)

    await openForm()
    await page.getByLabelText('Name').fill('Agent')
    await password.fill('a long enough passphrase')
    await submit()

    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('Couldn’t reach Folio. Check your connection and try again.')
  })

  it('closes the form with Cancel, sending nothing', async () => {
    mount(<NewAccessToken onMade={() => {}} />)
    await openForm()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(password).not.toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

/** The form's states: closed, open, the token made, and each problem the server or the network gives. */
const TEXT_STATES: [state: string, answer: Response | Error | null, submitted: boolean][] = [
  ['closed', null, false],
  ['open', null, false],
  ['made', answer(201, MADE), true],
  ['wrong password', answer(401, { error: 'invalid_credentials' }), true],
  ['limited', answer(429, { error: 'limited' }), true],
  ['quota', answer(409, { error: 'quota', max: 10 }), true],
  ['invalid', answer(400, { error: 'invalid' }), true],
  ['signed out', answer(401, { error: 'signed_out' }), true],
  ['failed', answer(500, { error: 'failed' }), true],
  ['network', new TypeError('Failed to fetch'), true],
]

async function reach(state: string, response: Response | Error | null, submitted: boolean) {
  if (response instanceof Error) fetchSpy.mockRejectedValue(response)
  else if (response) fetchSpy.mockResolvedValue(response)
  if (state === 'closed') return
  await openForm()
  if (!submitted) return
  await page.getByLabelText('Name').fill('Áĝéñţ')
  await password.fill('a long enough passphrase')
  await submit()
  await expect.element(page.getByRole(state === 'made' ? 'textbox' : 'alert').first()).toBeVisible()
}

describe('NewAccessToken’s text', () => {
  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (state, response, submitted) => {
    mount(<NewAccessToken onMade={() => {}} />)
    await reach(state, response, submitted)
    expect(shownText()).toMatchSnapshot()
  })
})

describe('NewAccessToken in the pseudo-locale', () => {
  it.each(TEXT_STATES)('leaves no English: %s', async (state, response, submitted) => {
    if (response instanceof Error) fetchSpy.mockRejectedValue(response)
    else if (response) fetchSpy.mockResolvedValue(response)
    mount(<NewAccessToken onMade={() => {}} />, { locale: 'en-XA' })
    if (state !== 'closed') await page.getByTestId('new-access-token-open').click()
    if (submitted) {
      await page.getByTestId('new-access-token-name').fill('Áĝéñţ')
      await page.getByTestId('new-access-token-password').fill('a long enough passphrase')
      await page.getByTestId('new-access-token-make').click()
      await expect.element(page.getByRole(state === 'made' ? 'textbox' : 'alert').first()).toBeVisible()
    }
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })
})
