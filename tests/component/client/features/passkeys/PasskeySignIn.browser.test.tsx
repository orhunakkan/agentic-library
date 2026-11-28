import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { PasskeySignIn } from '~/client/features/passkeys/PasskeySignIn'
import type { ErrorAnswer } from '../../../../support/client/answers'
import { mount } from '../../../../support/client/mount'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** The challenge POST /passkeys/challenge sends in its `options`, as the browser’s passkey prompt takes it. */
const CHALLENGE = { challenge: 'AAECAwQFBgcICQoLDA0ODw', rpId: 'localhost', timeout: 60_000, allowCredentials: [] }

/** The refusals the passkey sign-in endpoints send. */
type SignInErrorCode = 'refused' | 'invalid' | 'limited' | 'unavailable'

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

const button = page.getByRole('button', { name: 'Sign in with a passkey' })
const alert = page.getByRole('alert')

/** A browser passkey prompt that ends with `error`, as Chromium's does when it's dismissed or fails. */
const promptFails = (name: string) =>
  vi.spyOn(navigator.credentials, 'get').mockRejectedValue(new DOMException('No passkey', name))

describe('PasskeySignIn', () => {
  it('offers a passkey, beside the password form, where the browser has them', async () => {
    mount(<PasskeySignIn />)
    await expect.element(button).toBeEnabled()
    await expect.element(page.getByText('or', { exact: true })).toBeVisible()
  })

  it('shows nothing where the browser has no passkeys', async () => {
    vi.stubGlobal('PublicKeyCredential', undefined)
    mount(<PasskeySignIn />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(button.query()).toBeNull()
  })

  it('says it’s waiting while the passkey is asked for, and holds the button', async () => {
    fetchSpy.mockImplementation(() => new Promise<Response>(() => {}))
    mount(<PasskeySignIn />)
    await userEvent.click(button)
    const waiting = page.getByRole('button', { name: 'Waiting for your passkey…' })
    await expect.element(waiting).toBeDisabled()
    expect(fetchSpy).toHaveBeenCalledWith('/passkeys/challenge', { method: 'POST' })
  })

  it('says Folio couldn’t be reached, describing the button with it', async () => {
    mount(<PasskeySignIn />)
    await userEvent.click(button)
    await expect.element(alert).toHaveTextContent('Couldn’t reach Folio. Check your connection and try again.')
    await expect
      .element(button)
      .toHaveAccessibleDescription('Couldn’t reach Folio. Check your connection and try again.')
    await expect.element(button).toBeEnabled()
  })

  it('says when there were too many attempts', async () => {
    fetchSpy.mockResolvedValue(json(429, { error: 'limited' } satisfies ErrorAnswer<SignInErrorCode>))
    mount(<PasskeySignIn />)
    await userEvent.click(button)
    await expect
      .element(alert)
      .toHaveTextContent('Too many sign-in attempts from this network. Try again in 15 minutes.')
  })

  it('asks the browser for a passkey with the server’s challenge', async () => {
    fetchSpy.mockResolvedValue(json(200, { options: CHALLENGE }))
    const get = promptFails('NotAllowedError')
    mount(<PasskeySignIn />)
    await userEvent.click(button)
    await expect.poll(() => get.mock.calls.length).toBe(1)
    const asked = get.mock.calls[0]?.[0]?.publicKey
    expect(asked?.rpId).toBe('localhost')
    expect(new Uint8Array(asked?.challenge as ArrayBuffer)).toEqual(
      new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]),
    )
  })

  it('says nothing when the reader dismisses the browser’s prompt', async () => {
    fetchSpy.mockResolvedValue(json(200, { options: CHALLENGE }))
    promptFails('NotAllowedError')
    mount(<PasskeySignIn />)
    await userEvent.click(button)
    await expect.element(button).toBeEnabled()
    expect(alert.query()).toBeNull()
  })

  it('says the passkey didn’t work when the browser’s prompt fails, and clears it on the next try', async () => {
    fetchSpy.mockResolvedValue(json(200, { options: CHALLENGE }))
    promptFails('SecurityError')
    mount(<PasskeySignIn />)
    await userEvent.click(button)
    await expect.element(alert).toHaveTextContent('That passkey didn’t work. Try again, or sign in with your password.')
    fetchSpy.mockImplementation(() => new Promise<Response>(() => {}))
    await userEvent.click(button)
    await expect.element(alert).not.toBeInTheDocument()
  })

  it('sends the passkey the browser picked with where to go next, and says when the server refuses it', async () => {
    const bytes = new Uint8Array([1, 2, 3])
    /** What Chromium hands back for a picked passkey, as far as the page reads it; a real one can't be made here. */
    const picked = {
      id: 'cred-1',
      rawId: bytes.buffer,
      type: 'public-key',
      response: {
        clientDataJSON: bytes.buffer,
        authenticatorData: bytes.buffer,
        signature: bytes.buffer,
        userHandle: null,
      },
    }
    vi.spyOn(navigator.credentials, 'get').mockResolvedValue(picked as unknown as Credential)
    fetchSpy.mockImplementation(async (input) =>
      String(input) === '/passkeys/challenge'
        ? json(200, { options: CHALLENGE })
        : json(401, { error: 'refused' } satisfies ErrorAnswer<SignInErrorCode>),
    )
    mount(<PasskeySignIn next="/account/books" />)
    await userEvent.click(button)
    await expect.element(alert).toHaveTextContent('That passkey didn’t work. Try again, or sign in with your password.')
    const signIn = fetchSpy.mock.calls.find(([input]) => String(input) === '/passkeys/sign-in')
    const body: unknown = JSON.parse(String(signIn?.[1]?.body))
    expect(body).toMatchObject({ next: '/account/books', credential: { id: 'cred-1', rawId: 'AQID' } })
  })
})
