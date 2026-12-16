import '~/client/styles/app.css'
import { describe, expect, it, onTestFinished } from 'vitest'
import { page } from 'vitest/browser'
import { TwoStepSection } from '~/client/features/account/TwoStepSection'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mount } from '../../../../support/client/mount'

const OFF = { since: null, recoveryCodesLeft: 0 }
const ON = { since: '2026-12-15T09:00:00.000Z', recoveryCodesLeft: 7 }

const button = (name: string) => page.getByRole('button', { name, exact: true })

/** What the browser would post if the reader pressed the button named `name`. */
function posted(name: string): Record<string, string> {
  const submitter = button(name).element() as HTMLButtonElement
  const form = submitter.closest('form') as HTMLFormElement
  expect(form.getAttribute('method')).toBe('post')
  return {
    action: form.getAttribute('action') ?? '',
    ...(Object.fromEntries(new FormData(form, submitter)) as Record<string, string>),
  }
}

describe('TwoStepSection while it is off', () => {
  it('explains itself and asks for the password to turn it on', async () => {
    mount(<TwoStepSection username="ada" twoStep={OFF} status={undefined} error={undefined} />)
    await expect.element(page.getByRole('heading', { level: 2, name: 'Two-step sign-in' })).toBeVisible()
    await expect.element(page.getByTestId('two-step-section')).toHaveAttribute('id', 'two-step')
    await expect.element(page.getByText(/Passkeys and single sign-on don’t ask for a code/)).toBeVisible()
    await expect.element(page.getByLabelText('Current password')).toHaveAttribute('type', 'password')
    expect(posted('Turn on')).toEqual({ action: '/account/two-step', intent: 'start', username: 'ada', current: '' })
    await expectNoAxeViolations()
  })

  it('says it was turned off', async () => {
    mount(<TwoStepSection username="ada" twoStep={OFF} status="two-step-off" error={undefined} />)
    await expect.element(page.getByRole('status')).toHaveTextContent('Two-step sign-in is off.')
  })

  it.each([
    ['two-step-current', 'Your password is incorrect.', 'true'],
    ['two-step-locked', 'Too many wrong passwords or codes. Try again in 15 minutes.', null],
    ['two-step-expired', 'That setup has run out. Turn on two-step sign-in again for a new code to scan.', null],
  ] as const)('says what went wrong: %s', async (error, text, invalid) => {
    mount(<TwoStepSection username="ada" twoStep={OFF} status={undefined} error={error} />)
    await expect.element(page.getByRole('alert')).toHaveTextContent(text)
    const password = page.getByLabelText('Current password')
    await expect.element(password).toHaveAccessibleDescription(text)
    expect(password.element().getAttribute('aria-invalid')).toBe(invalid)
  })

  it('leaves other sections’ errors to them', async () => {
    mount(<TwoStepSection username="ada" twoStep={OFF} status={undefined} error="email-current" />)
    await expect.element(button('Turn on')).toBeVisible()
    expect(page.getByRole('alert').query()).toBeNull()
  })
})

describe('TwoStepSection while it is on', () => {
  it('says since when and how many recovery codes are left, and changes it for the password and a code', async () => {
    mount(<TwoStepSection username="ada" twoStep={ON} status={undefined} error={undefined} />)
    await expect.element(page.getByTestId('two-step-since')).toMatchTextContent(/15 Dec 2026/)
    await expect.element(page.getByTestId('two-step-codes-left')).toHaveTextContent('7')
    await expect.element(page.getByLabelText('Code', { exact: true })).toHaveAttribute('autocomplete', 'one-time-code')
    const fields = { action: '/account/two-step', username: 'ada', current: '', code: '' }
    expect(posted('New recovery codes')).toEqual({ ...fields, intent: 'renew' })
    expect(posted('Turn off')).toEqual({ ...fields, intent: 'turn-off' })
    expect(button('Turn on').query()).toBeNull()
    await expectNoAxeViolations()
  })

  it('sends one form for a double click, whose second answer would hide the new codes', async () => {
    mount(<TwoStepSection username="ada" twoStep={ON} status={undefined} error={undefined} />)
    const sent: boolean[] = []
    /** After React's handlers, which listen inside the page: whether the browser would post the form. */
    const record = (event: SubmitEvent) => {
      sent.push(!event.defaultPrevented)
      event.preventDefault()
    }
    window.addEventListener('submit', record)
    onTestFinished(() => window.removeEventListener('submit', record))
    await page.getByLabelText('Current password').fill('a password')
    await page.getByLabelText('Code', { exact: true }).fill('123456')
    await button('New recovery codes').dblClick()
    expect(sent).toEqual([true, false])
  })

  it('marks the code for a wrong code, and not the password', async () => {
    mount(<TwoStepSection username="ada" twoStep={ON} status={undefined} error="two-step-code" />)
    const code = page.getByLabelText('Code', { exact: true })
    await expect.element(code).toHaveAttribute('aria-invalid', 'true')
    await expect.element(code).toHaveAccessibleDescription(/That code is incorrect, or was already used\./)
    await expect.element(page.getByLabelText('Current password')).not.toHaveAttribute('aria-invalid')
  })
})
