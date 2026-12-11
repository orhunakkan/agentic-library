import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { MailAddressSection } from '~/client/features/mail-in/MailAddressSection'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

const ADDRESS = 'abcdefghijklmnopqrstuvwxyz@in.example.com'

/** The intent each form would post, read from its hidden field, with the form's address. */
function posted(testId: string): { action: string | null; method: string | null; intent: string | null } {
  const form = document.querySelector(`[data-testid="${testId}"]`)?.closest('form')
  return {
    action: form?.getAttribute('action') ?? null,
    method: form?.getAttribute('method') ?? null,
    intent: (form?.querySelector('input[name="intent"]') as HTMLInputElement | null)?.value ?? null,
  }
}

describe('MailAddressSection', () => {
  it('offers an address to a reader who has none, as a plain form post', async () => {
    mount(<MailAddressSection address={null} hydrated />)
    await expect.element(page.getByRole('heading', { name: 'Your Folio email address' })).toBeVisible()
    await expect
      .element(page.getByText('Get a private address to send newsletters and book files to Folio.'))
      .toBeVisible()
    await expect.element(page.getByTestId('mail-address-on')).toHaveTextContent('Get an address')
    expect(posted('mail-address-on')).toEqual({ action: '/account/articles', method: 'post', intent: 'mail-on' })
    await expect.element(page.getByTestId('mail-address')).not.toBeInTheDocument()
    await expectNoAxeViolations(document.body)
  })

  it('shows the reader’s address read-only, with its help text, a new one and turning it off', async () => {
    mount(<MailAddressSection address={ADDRESS} hydrated />)
    const field = page.getByTestId('mail-address')
    await expect.element(field).toHaveValue(ADDRESS)
    await expect.element(field).toHaveAttribute('readonly')
    await expect
      .element(page.getByText(/Keep the address to yourself: anyone who has it can send you mail\./))
      .toBeVisible()
    expect(posted('mail-address-off')).toEqual({ action: '/account/articles', method: 'post', intent: 'mail-off' })
    await expect.element(page.getByTestId('mail-address-on')).not.toBeInTheDocument()
    await expectNoAxeViolations(document.body)
  })

  it('copies the address and says so', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    mount(<MailAddressSection address={ADDRESS} hydrated />)
    await page.getByTestId('mail-address-copy').click()
    expect(write).toHaveBeenCalledWith(ADDRESS)
    await expect.element(page.getByTestId('mail-address-copied')).toHaveTextContent('Copied.')
  })

  it('leaves Copy out until the page is hydrated, as it needs JavaScript', async () => {
    mount(<MailAddressSection address={ADDRESS} hydrated={false} />)
    await expect.element(page.getByTestId('mail-address')).toHaveValue(ADDRESS)
    await expect.element(page.getByTestId('mail-address-copy')).not.toBeInTheDocument()
  })

  it('asks before making a new address, as the current one stops working at once', async () => {
    mount(<MailAddressSection address={ADDRESS} hydrated />)
    const confirm = page.getByTestId('mail-address-new-confirm')
    await expect.element(confirm).not.toBeVisible()
    await page.getByTestId('mail-address-new').click()
    await expect.element(page.getByText('Your current address will stop working at once.')).toBeVisible()
    await expect.element(confirm).toBeVisible()
    expect(posted('mail-address-new-confirm')).toEqual({
      action: '/account/articles',
      method: 'post',
      intent: 'mail-new',
    })
    await expectNoAxeViolations(document.body)
  })
})

/** The address for the section's text, accented, as it is data. */
const ACCENTED_ADDRESS = 'àƀçðéƒĝĥíĵķłḿñóṕ@íñ.éxàmṕłé'

/**
 * Each state the section shows, for its text: the address, whether the page is hydrated, what is done once it is
 * open, and the test id that shows once the state is reached.
 */
const TEXT_STATES: [string, string | null, boolean, () => Promise<void>, string][] = [
  ['offering an address', null, true, async () => {}, 'mail-address-on'],
  ['showing the address', ACCENTED_ADDRESS, true, async () => {}, 'mail-address-copy'],
  ['without JavaScript', ACCENTED_ADDRESS, false, async () => {}, 'mail-address'],
  [
    'having copied it',
    ACCENTED_ADDRESS,
    true,
    async () => {
      vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
      await page.getByTestId('mail-address-copy').click()
      await expect.element(page.getByTestId('mail-address-copied')).not.toBeEmptyDOMElement()
    },
    'mail-address-copied',
  ],
  [
    'when copying failed',
    ACCENTED_ADDRESS,
    true,
    async () => {
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('denied', 'NotAllowedError'))
      await page.getByTestId('mail-address-copy').click()
      await expect.element(page.getByTestId('mail-address-copied')).not.toBeEmptyDOMElement()
    },
    'mail-address-copied',
  ],
  [
    'asking before a new address',
    ACCENTED_ADDRESS,
    true,
    async () => {
      await page.getByTestId('mail-address-new').click()
    },
    'mail-address-new-confirm',
  ],
]

async function showState(
  address: string | null,
  hydrated: boolean,
  act: () => Promise<void>,
  shown: string,
  locale: TestLocale = 'en',
) {
  mount(<MailAddressSection address={address} hydrated={hydrated} />, { locale })
  await act()
  await expect.element(page.getByTestId(shown)).toBeVisible()
}

describe('MailAddressSection’s text', () => {
  it.each(TEXT_STATES)(
    'reads in English as it did before translation: %s',
    async (_state, address, hydrated, act, shown) => {
      await showState(address, hydrated, act, shown)
      expect(visibleText(document.body)).toMatchSnapshot()
    },
  )

  it.each(TEXT_STATES)('leaves no English in the pseudo-locale: %s', async (_state, address, hydrated, act, shown) => {
    await showState(address, hydrated, act, shown, 'en-XA')
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })
})
