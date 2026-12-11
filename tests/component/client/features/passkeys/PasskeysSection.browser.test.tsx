import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'
import { PasskeysSection } from '~/client/features/passkeys/PasskeysSection'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'
import { shownText } from '../../../../support/client/page-text'

/** The server's answer to the password, as POST /account/passkeys/options gives it for a wrong one. */
const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const section = page.getByRole('region', { name: 'Passkeys' })
const password = section.getByLabelText('Current password')

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch')
})

describe('PasskeysSection', () => {
  it('says a wrong password beside the field, and adds no passkey', async () => {
    fetchSpy.mockResolvedValue(answer(400, { error: 'password' }))
    const create = vi.spyOn(navigator.credentials, 'create')
    mount(<PasskeysSection username="reader" initial={[]} max={10} removed={false} />)

    await page.getByRole('button', { name: 'Add a passkey' }).click()
    /** Found by its label, so check it's a password box that a screen reader names after that label. */
    await expect.element(password).toHaveAttribute('type', 'password')
    await expect.element(password).toHaveAccessibleName('Current password')
    await expect.element(password).not.toHaveAccessibleDescription()
    await password.fill('not my password at all')
    await page.getByRole('button', { name: 'Continue' }).click()

    const error = page.getByRole('alert')
    await expect.element(error).toHaveTextContent('Your password is incorrect.')
    await expect.element(password).toHaveAttribute('aria-invalid', 'true')
    await expect.element(password).toHaveAttribute('aria-describedby', error.element().id)
    await expect.element(password).toHaveAccessibleDescription('Your password is incorrect.')
    await expect.element(section.getByRole('list', { name: 'Your passkeys' })).not.toBeInTheDocument()
    /** Plain text in the Passkeys region, with no role or name of its own to check. */
    await expect.element(section.getByText('No passkeys yet.')).toBeVisible()
    expect(fetchSpy).toHaveBeenCalledWith('/account/passkeys/options', expect.objectContaining({ method: 'POST' }))
    expect(create).not.toHaveBeenCalled()
  })

  it('asks an account with no password to confirm with single sign-on before it adds a passkey', async () => {
    mount(
      <PasskeysSection
        username="reader"
        initial={[]}
        max={10}
        removed={false}
        confirmation={{ name: 'Keycloak', confirmed: false }}
      />,
    )
    await expect.element(section.getByText(/or a security key\.$/)).toBeVisible()
    expect(section.getByText(/password keeps working/).query()).toBeNull()
    const confirm = section.getByRole('button', { name: 'Confirm with Keycloak' })
    await expect.element(confirm).toBeVisible()
    expect(Object.fromEntries(new FormData(confirm.element().closest('form') ?? undefined))).toEqual({
      intent: 'confirm',
      next: '/account#passkeys',
    })
    expect(section.getByRole('button', { name: 'Add a passkey' }).query()).toBeNull()
  })

  it('adds a passkey without a password once confirmed, and asks again when the confirmation has lapsed', async () => {
    fetchSpy.mockResolvedValue(answer(400, { error: 'password' }))
    mount(
      <PasskeysSection
        username="reader"
        initial={[]}
        max={10}
        removed={false}
        confirmation={{ name: 'Keycloak', confirmed: true }}
      />,
    )
    await page.getByRole('button', { name: 'Add a passkey' }).click()
    await expect.element(section.getByRole('button', { name: 'Continue' })).toBeVisible()
    expect(password.query()).toBeNull()
    await section.getByRole('button', { name: 'Continue' }).click()

    await expect.element(section.getByRole('button', { name: 'Confirm with Keycloak' })).toBeVisible()
    expect(section.getByRole('alert').query()).toBeNull()
    expect(fetchSpy).toHaveBeenCalledWith(
      '/account/passkeys/options',
      expect.objectContaining({ body: JSON.stringify({ password: '' }) }),
    )
  })
})

const LAPTOP = {
  id: '2b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
  name: 'Ļáƥţóƥ',
  createdAt: '2026-03-01T10:00:00Z',
  lastUsedAt: null,
  backedUp: true,
}

/** What the section says when the server refuses to start adding a passkey, by its code. */
const REFUSALS = ['password', 'quota', 'expired', 'taken', 'refused', 'invalid', 'failed', 'signed_out'] as const

describe('PasskeysSection’s text', () => {
  it.each(REFUSALS)('reads in English as it did before translation: refused with %s', async (code) => {
    fetchSpy.mockResolvedValue(answer(400, { error: code }))
    mount(<PasskeysSection username="reader" initial={[LAPTOP]} max={10} removed={false} />)
    await page.getByRole('button', { name: 'Add a passkey' }).click()
    await password.fill('a long enough passphrase')
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect.element(page.getByRole('alert')).toBeVisible()
    expect(shownText()).toMatchSnapshot()
  })

  it('reads in English as it did before translation: no network', async () => {
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
    mount(<PasskeysSection username="reader" initial={[]} max={10} removed={false} />)
    await page.getByRole('button', { name: 'Add a passkey' }).click()
    await password.fill('a long enough passphrase')
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect.element(page.getByRole('alert')).toBeVisible()
    expect(shownText()).toMatchSnapshot()
  })

  it('reads in English as it did before translation: waiting for the passkey', async () => {
    fetchSpy.mockReturnValue(new Promise<Response>(() => {}))
    mount(<PasskeysSection username="reader" initial={[]} max={10} removed={false} />)
    await page.getByRole('button', { name: 'Add a passkey' }).click()
    await password.fill('a long enough passphrase')
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect.element(section.getByRole('button', { disabled: true })).toBeVisible()
    expect(shownText()).toMatchSnapshot()
  })

  it('reads in English as it did before translation: a browser with no passkeys', async () => {
    vi.stubGlobal('PublicKeyCredential', undefined)
    mount(<PasskeysSection username="reader" initial={[]} max={10} removed={false} />)
    await expect.element(page.getByTestId('passkey-unsupported')).toBeVisible()
    expect(shownText()).toMatchSnapshot()
  })

  it('reads in English as it did before translation: at the most passkeys', async () => {
    mount(<PasskeysSection username="reader" initial={[LAPTOP]} max={1} removed={false} />)
    await expect.element(page.getByTestId('passkey-quota')).toBeVisible()
    expect(shownText()).toMatchSnapshot()
  })
})

describe('PasskeysSection in the pseudo-locale', () => {
  const show = (props: Partial<Parameters<typeof PasskeysSection>[0]> = {}) =>
    mount(<PasskeysSection username="ádá" initial={[LAPTOP]} max={10} removed {...props} />, { locale: 'en-XA' })

  it.each(REFUSALS)('leaves no English: refused with %s', async (code) => {
    fetchSpy.mockResolvedValue(answer(400, { error: code }))
    show()
    await page.getByTestId('passkey-add').click()
    await page.getByTestId('passkey-current-password').fill('a long enough passphrase')
    await page.getByTestId('passkey-continue').click()
    await expect.element(page.getByRole('alert')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })

  it('leaves no English: waiting, with no passkeys, unsupported, full, or confirming with single sign-on', async () => {
    fetchSpy.mockReturnValue(new Promise<Response>(() => {}))
    const waiting = show({ initial: [] })
    await page.getByTestId('passkey-add').click()
    await page.getByTestId('passkey-current-password').fill('a long enough passphrase')
    await page.getByTestId('passkey-continue').click()
    await expect.element(page.getByTestId('passkey-continue')).toBeDisabled()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
    waiting.unmount()
    show({ max: 1 })
    await expect.element(page.getByTestId('passkey-quota')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })

  it('leaves no English: a browser with no passkeys, and an account that confirms with single sign-on', async () => {
    vi.stubGlobal('PublicKeyCredential', undefined)
    const unsupported = show()
    await expect.element(page.getByTestId('passkey-unsupported')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
    unsupported.unmount()
    vi.unstubAllGlobals()
    show({ confirmation: { name: 'Ķéýçļóáķ', confirmed: false } })
    await expect.element(page.getByTestId('passkey-sso-confirm')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
