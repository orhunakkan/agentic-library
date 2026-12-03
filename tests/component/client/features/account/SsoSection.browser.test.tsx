import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { SsoSection } from '~/client/features/account/SsoSection'
import { mount } from '../../../../support/client/mount'

const LINKED = {
  name: 'Authentik',
  identity: { email: 'ada@id.example.org', createdAt: '2026-11-01T10:00:00.000Z', lastUsedAt: null },
}

/** The fields of the form whose button is named `button`, as the browser would post them. */
function posted(button: string): Record<string, string> {
  const form = page.getByRole('button', { name: button }).element().closest('form')
  expect(form?.getAttribute('method')).toBe('post')
  return { action: form?.getAttribute('action') ?? '', ...Object.fromEntries(new FormData(form ?? undefined)) }
}

describe('SsoSection', () => {
  it('offers to link the provider when the account isn’t linked', async () => {
    mount(<SsoSection sso={{ name: 'Authentik', identity: null }} hasPassword status={undefined} error={undefined} />)
    await expect.element(page.getByRole('heading', { level: 2, name: 'Single sign-on' })).toBeVisible()
    expect(document.querySelector('section')?.id).toBe('sso')
    await expect.element(page.getByText(/isn’t linked to Authentik/)).toBeVisible()
    expect(posted('Link Authentik')).toEqual({ action: '/oidc/start', intent: 'link', current: '' })
    await expect.element(page.getByLabelText('Current password')).toHaveAttribute('required')
    expect(page.getByRole('button', { name: 'Unlink' }).query()).toBeNull()
  })

  it('marks the password field when the password was wrong', async () => {
    mount(<SsoSection sso={{ name: 'Authentik', identity: null }} hasPassword status={undefined} error="sso-current" />)
    await expect.element(page.getByRole('alert')).toHaveTextContent('Your password is incorrect.')
    await expect.element(page.getByLabelText('Current password')).toHaveAttribute('aria-invalid', 'true')
  })

  it('keeps an account with no password linked, since single sign-on is how it confirms changes', async () => {
    mount(<SsoSection sso={LINKED} hasPassword={false} status={undefined} error={undefined} />)
    await expect.element(page.getByText('ada@id.example.org')).toBeVisible()
    await expect.element(page.getByText(/Set a password to unlink it/)).toBeVisible()
    expect(page.getByRole('button', { name: 'Unlink' }).query()).toBeNull()
  })

  it('sends an account with neither a password nor a link to an admin', async () => {
    mount(
      <SsoSection
        sso={{ name: 'Authentik', identity: null }}
        hasPassword={false}
        status={undefined}
        error={undefined}
      />,
    )
    await expect.element(page.getByText(/ask an admin to set a password/)).toBeVisible()
    expect(page.getByRole('button', { name: 'Link Authentik' }).query()).toBeNull()
  })

  it('shows the linked identity’s email and dates, with a way to unlink it', async () => {
    mount(<SsoSection sso={LINKED} hasPassword status={undefined} error={undefined} />)
    await expect.element(page.getByText('ada@id.example.org')).toBeVisible()
    await expect.element(page.getByText('Linked', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Never')).toBeVisible()
    expect(posted('Unlink')).toEqual({ action: '/account', intent: 'sso-unlink' })
    expect(page.getByRole('button', { name: 'Link Authentik' }).query()).toBeNull()
  })

  it('says when the provider shared no email', async () => {
    mount(
      <SsoSection
        sso={{ ...LINKED, identity: { ...LINKED.identity, email: null } }}
        hasPassword
        status={undefined}
        error={undefined}
      />,
    )
    await expect.element(page.getByText('Not shared')).toBeVisible()
  })

  it('says what just happened, and what went wrong', async () => {
    const { unmount } = mount(<SsoSection sso={LINKED} hasPassword status="sso-linked" error={undefined} />)
    await expect
      .element(page.getByRole('status'))
      .toHaveTextContent('Single sign-on is linked. You can sign in with it now.')
    unmount()
    mount(<SsoSection sso={{ name: 'Authentik', identity: null }} hasPassword status={undefined} error="sso-taken" />)
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('That single sign-on account is already linked to another Folio account.')
  })

  it('leaves errors of other sections to them', async () => {
    mount(<SsoSection sso={LINKED} hasPassword status="password-changed" error="email-invalid" />)
    await expect.element(page.getByText('ada@id.example.org')).toBeVisible()
    expect(page.getByRole('alert').query()).toBeNull()
    expect(page.getByRole('status').query()).toBeNull()
  })
})
