import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { SITE_CREDIT, SiteFooter } from '~/client/components/SiteFooter'
import { type TestLocale, testI18n, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountAt } from '../../../support/client/router'

/** The command palette's search index is a server function; nothing here searches, so it is never called. */
vi.mock('~/server/functions', () => ({ getSearchIndex: vi.fn() }))

const SOURCE = 'https://github.com/example/folio'
/** The page's footer landmark, which every footer link sits in. */
const footer = page.getByRole('contentinfo')
/** The credit as an English page shows it. */
const credit = testI18n('en')._(SITE_CREDIT)
const footerLink = (name: string) => footer.getByRole('link', { name, exact: true })

describe('SiteFooter', () => {
  it('says uploads stay private, and links Privacy, Terms, Copyright and Credits', async () => {
    await mountAt('/library', <SiteFooter sourceUrl={null} />)
    /** The credit is plain text in the footer landmark, with no role or name of its own to check. */
    await expect.element(footer.getByText(credit)).toBeVisible()
    expect(credit).not.toMatch(/public domain/)
    for (const [name, path] of [
      ['Privacy', '/privacy'],
      ['Terms', '/terms'],
      ['Copyright', '/copyright'],
      ['Credits', '/credits'],
    ] as const)
      await expect.element(footerLink(name)).toHaveAttribute('href', path)
  })

  it('links the code when SOURCE_URL is set, as an external link', async () => {
    await mountAt('/library', <SiteFooter sourceUrl={SOURCE} />)
    const source = page.getByRole('link', { name: 'Source code' })
    await expect.element(source).toHaveAttribute('href', SOURCE)
    await expect.element(source).toHaveAttribute('rel', 'noopener')
    await expect.element(source).toHaveAttribute('data-key', 'source')
  })

  it('shows no Source code link when SOURCE_URL is unset', async () => {
    await mountAt('/library', <SiteFooter sourceUrl={null} />)
    await expect.element(footerLink('Credits')).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Source code' })).not.toBeInTheDocument()
  })
})

const FOOTER_STATES: [string, string | null][] = [
  ['with the code linked', SOURCE],
  ['with no code linked', null],
]

async function openFooter(locale: TestLocale, sourceUrl: string | null) {
  await mountAt('/library', <SiteFooter sourceUrl={sourceUrl} />, { locale })
  await expect.element(footer).toBeVisible()
}

describe('SiteFooter’s text', () => {
  it.each(FOOTER_STATES)('reads in English as it did before translation: %s', async (_state, sourceUrl) => {
    await openFooter('en', sourceUrl)
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(FOOTER_STATES)('leaves no English in the pseudo-locale: %s', async (_state, sourceUrl) => {
    await openFooter('en-XA', sourceUrl)
    expect(untranslatedWords(visibleText(document.body), ['Folio'])).toEqual([])
  })
})
