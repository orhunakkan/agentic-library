import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { LanguageSection } from '~/client/features/account/LanguageSection'
import { mount } from '../../../../support/client/mount'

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
    mount(<LanguageSection locale={null} choices={CHOICES} />)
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
    mount(<LanguageSection locale="de" choices={CHOICES} />)
    await expect.element(field()).toHaveValue('de')
    expect(posted()).toMatchObject({ locale: 'de' })
  })

  it("selects the browser's language when the chosen one is no longer offered", async () => {
    mount(<LanguageSection locale="fr" choices={CHOICES} />)
    await expect.element(field()).toHaveValue('')
  })
})
