import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { LanguageSection } from '~/client/features/account/LanguageSection'
import { loadMessages } from '~/shared/i18n/catalogs'
import { mount } from '../../../../support/client/mount'

await loadMessages('de')

const CHOICES = [
  { locale: 'en', name: 'English' },
  { locale: 'de', name: 'Deutsch' },
]

const field = () => page.getByRole('combobox', { name: 'Language' })

/** The fields the section's form would post. */
function posted(): Record<string, string> {
  const form = page.getByRole('button', { name: 'Save language' }).element().closest('form')
  expect(form?.getAttribute('method')).toBe('post')
  return { action: form?.getAttribute('action') ?? '', ...Object.fromEntries(new FormData(form ?? undefined)) }
}

describe('LanguageSection', () => {
  it("offers the browser's language and each locale with a catalogue, each named in its own language", async () => {
    mount(<LanguageSection locale={null} choices={CHOICES} report={null} />)
    await expect.element(page.getByRole('heading', { level: 2, name: 'Language' })).toBeVisible()
    expect(document.querySelector('section')?.id).toBe('language')
    const options = [...(field().element() as HTMLSelectElement).options]
    expect(options.map((option) => [option.value, option.text, option.lang])).toEqual([
      ['', 'Same as this browser', ''],
      ['en', 'English', 'en'],
      ['de', 'Deutsch', 'de'],
    ])
    expect(posted()).toEqual({ action: '/account', intent: 'language', locale: '' })
  })

  it('selects the language the account chose', async () => {
    mount(<LanguageSection locale="de" choices={CHOICES} report={null} />)
    await expect.element(field()).toHaveValue('de')
    expect(posted()).toMatchObject({ locale: 'de' })
  })

  it("selects the browser's language when the chosen one is no longer offered", async () => {
    mount(<LanguageSection locale="fr" choices={CHOICES} report={null} />)
    await expect.element(field()).toHaveValue('')
  })

  it('says the translations were written with AI, and links to where a mistake is reported', async () => {
    const report = 'https://github.com/example/folio/issues/new?template=translation.yml'
    mount(<LanguageSection locale={null} choices={CHOICES} report={report} />)
    await expect
      .element(page.getByTestId('language-ai-note'))
      .toHaveTextContent(
        'The Spanish and German translations were written with AI, and may have mistakes. Report a mistake',
      )
    const link = page.getByRole('link', { name: 'Report a mistake' })
    await expect.element(link).toHaveAttribute('href', report)
    await expect.element(link).toHaveAttribute('data-testid', 'language-report')
  })

  it('gives no link when there is nowhere to report one', async () => {
    mount(<LanguageSection locale={null} choices={CHOICES} report={null} />)
    await expect.element(page.getByTestId('language-ai-note')).toBeVisible()
    expect(document.querySelector('[data-testid="language-report"]')).toBeNull()
  })

  it('is in the page’s language', async () => {
    mount(<LanguageSection locale={null} choices={CHOICES} report="mailto:owner@example.org" />, { locale: 'de' })
    await expect.element(page.getByTestId('language-report')).toBeVisible()
    const note = page.getByTestId('language-ai-note').element().textContent ?? ''
    expect(note).not.toContain('mistakes')
    expect(note).toMatch(/KI/)
  })
})
