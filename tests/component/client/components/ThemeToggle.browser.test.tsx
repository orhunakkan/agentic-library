import { beforeEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { ThemeToggle } from '~/client/components/ThemeToggle'
import { PREFS_KEY } from '~/client/features/reader/prefs'
import { SITE_THEME_KEY } from '~/client/lib/boot-script'
import { useMoreContrast } from '../../../support/client/more-contrast'
import { mount } from '../../../support/client/mount'

const root = document.documentElement

/** Takes the stored themes and what the toggle put on the page away, before each test and after it. */
function clearThemes() {
  localStorage.removeItem(SITE_THEME_KEY)
  localStorage.removeItem(PREFS_KEY)
  root.classList.remove('dark')
  root.removeAttribute('data-reader-theme')
}

beforeEach(() => {
  clearThemes()
  return clearThemes
})

/** Shows the toggle on a dark site, as the boot script leaves the page when nothing is saved. */
async function mountOnDarkSite() {
  root.classList.add('dark')
  mount(<ThemeToggle />)
  await expect.element(page.getByRole('button', { name: 'Light theme' })).toBeVisible()
}

describe('ThemeToggle', () => {
  it('switches the site between dark and light, remembers it, and the reader follows when nothing is saved', async () => {
    await mountOnDarkSite()

    await page.getByRole('button', { name: 'Light theme' }).click()
    expect(root.classList.contains('dark')).toBe(false)
    expect(localStorage.getItem(SITE_THEME_KEY)).toBe('light')
    expect(root.getAttribute('data-reader-theme')).toBe('light')

    await page.getByRole('button', { name: 'Dark theme' }).click()
    expect(root.classList.contains('dark')).toBe(true)
    expect(root.getAttribute('data-reader-theme')).toBe('dark')
  })

  it('moves the reader between the high-contrast themes when the system asks for more contrast', async () => {
    await useMoreContrast()
    await mountOnDarkSite()

    await page.getByRole('button', { name: 'Light theme' }).click()
    expect(root.getAttribute('data-reader-theme')).toBe('contrast-light')

    await page.getByRole('button', { name: 'Dark theme' }).click()
    expect(root.getAttribute('data-reader-theme')).toBe('contrast-dark')
  })

  it('treats unreadable reader settings as none saved, as the boot script does', async () => {
    localStorage.setItem(PREFS_KEY, '{oops')
    await mountOnDarkSite()

    await page.getByRole('button', { name: 'Light theme' }).click()
    expect(root.getAttribute('data-reader-theme')).toBe('light')
  })

  it('leaves the reader’s saved theme alone', async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ theme: 'sepia' }))
    root.setAttribute('data-reader-theme', 'sepia')
    await mountOnDarkSite()

    await page.getByRole('button', { name: 'Light theme' }).click()
    expect(root.classList.contains('dark')).toBe(false)
    expect(root.getAttribute('data-reader-theme')).toBe('sepia')
  })
})
