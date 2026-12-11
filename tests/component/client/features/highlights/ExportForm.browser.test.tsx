import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ExportForm } from '~/client/features/highlights/ExportForm'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

const formOf = () => {
  const form = page.getByTestId('my-highlights-export-all').element()
  if (!(form instanceof HTMLFormElement)) throw new Error('no export form')
  return form
}

/** What the browser would send: the form's fields as a query string. */
const sent = () =>
  new URLSearchParams([...new FormData(formOf())].map(([key, value]) => [key, String(value)])).toString()

describe('ExportForm', () => {
  const render = () =>
    mount(
      <ExportForm
        action="/account/highlights/export"
        label="Export all highlights"
        data-testid="my-highlights-export-all"
      />,
    )

  it('is a plain GET form to the export address, named for what it exports', async () => {
    render()
    const form = page.getByRole('form', { name: 'Export all highlights' })
    await expect.element(form).toHaveAttribute('method', 'get')
    await expect.element(form).toHaveAttribute('action', '/account/highlights/export')
    await expect.element(page.getByTestId('highlights-export-submit')).toHaveAccessibleName('Export')
    await expect.element(page.getByTestId('highlights-export-submit')).toHaveAttribute('type', 'submit')
  })

  it('offers a labelled format and citation, Markdown and no citation first', async () => {
    render()
    const format = page.getByLabelText('Format')
    const cite = page.getByLabelText('Citation')
    await expect.element(format).toHaveAttribute('name', 'format')
    await expect.element(format).toHaveAttribute('data-testid', 'highlights-export-format')
    await expect.element(cite).toHaveAttribute('name', 'cite')
    await expect.element(cite).toHaveAttribute('data-testid', 'highlights-export-cite')
    const options = (select: Element) =>
      [...(select as HTMLSelectElement).options].map((option) => [option.value, option.textContent])
    expect(options(format.element())).toEqual([
      ['markdown', 'Markdown'],
      ['csv', 'CSV'],
      ['json', 'JSON'],
    ])
    expect(options(cite.element())).toEqual([
      ['', 'None'],
      ['apa', 'APA'],
      ['mla', 'MLA'],
      ['chicago', 'Chicago'],
    ])
    expect(sent()).toBe('format=markdown&cite=')
  })

  it('sends the format and style chosen', async () => {
    render()
    await userEvent.selectOptions(page.getByLabelText('Format'), 'CSV')
    await userEvent.selectOptions(page.getByLabelText('Citation'), 'Chicago')
    expect(sent()).toBe('format=csv&cite=chicago')
  })

  it('has no accessibility violations', async () => {
    render()
    await expect.element(page.getByLabelText('Format')).toBeVisible()
    await expectNoAxeViolations()
  })
})

/** The form's text and the options of its two lists, which `visibleText` can't see while they are closed. */
function formText() {
  const options = [...document.querySelectorAll('option')].map((option) => option.textContent ?? '')
  return { text: visibleText(document.body), options }
}

/** Format and citation names that stay as they are in every language. */
const NAMES = ['Markdown', 'CSV', 'JSON', 'APA', 'MLA', 'Chicago']

describe('the export form’s text', () => {
  it('reads in English as it did before translation', async () => {
    mount(<ExportForm action="/account/highlights/export" label="Ŝómé ĥíĝĥļíĝĥţš" data-testid="export" />)
    await expect.element(page.getByTestId('highlights-export-submit')).toBeVisible()
    expect(formText()).toMatchSnapshot()
  })

  it('leaves no English in the pseudo-locale', async () => {
    mount(<ExportForm action="/account/highlights/export" label="Ŝómé ĥíĝĥļíĝĥţš" data-testid="export" />, {
      locale: 'en-XA',
    })
    await expect.element(page.getByTestId('highlights-export-submit')).toBeVisible()
    const { text, options } = formText()
    expect(untranslatedWords([...text, ...options], NAMES)).toEqual([])
  })
})
