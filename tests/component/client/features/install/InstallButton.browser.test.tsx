import '~/client/styles/app.css'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import type { InstallOffer } from '~/client/features/install/install-offer'

const install = vi.hoisted(() => ({ offer: 'ios' as InstallOffer, promptInstall: vi.fn() }))
vi.mock('~/client/features/install/use-install', () => ({ useInstall: () => install }))

import { InstallButton } from '~/client/features/install/InstallButton'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'
import { shownText } from '../../../../support/client/page-text'

describe('InstallButton', () => {
  it('shows nothing when the app can’t be installed', async () => {
    install.offer = null
    mount(<InstallButton />)
    expect(page.getByTestId('install-app').query()).toBeNull()
  })

  it('asks the browser to install where it can', async () => {
    install.offer = 'prompt'
    mount(<InstallButton />)
    await page.getByRole('button', { name: 'Install app' }).click()
    expect(install.promptInstall).toHaveBeenCalledOnce()
  })

  it('shows the steps on an iPhone or iPad, and closes them with Done', async () => {
    install.offer = 'ios'
    mount(<InstallButton />)
    await page.getByRole('button', { name: 'Install app' }).click()
    const steps = page.getByRole('dialog', { name: 'Install Folio' })
    await expect.element(steps).toBeVisible()
    await steps.getByRole('button', { name: 'Done' }).click()
    await expect.element(steps).not.toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Install app' })).toHaveFocus()
  })

  it('has no accessibility problems with the steps open', async () => {
    install.offer = 'ios'
    mount(<InstallButton />)
    await page.getByRole('button', { name: 'Install app' }).click()
    await expect.element(page.getByRole('dialog', { name: 'Install Folio' })).toBeVisible()
    await expectNoAxeViolations(document.body)
  })
})

describe('InstallButton’s text', () => {
  it.each([
    ['offered', false],
    ['the steps', true],
  ] as const)('reads in English as it did before translation: %s', async (_state, open) => {
    install.offer = 'ios'
    mount(<InstallButton />)
    if (open) await page.getByRole('button', { name: 'Install app' }).click()
    await expect.element(page.getByTestId(open ? 'install-app-steps' : 'install-app')).toBeVisible()
    expect(shownText()).toMatchSnapshot()
  })
})

describe('InstallButton in the pseudo-locale', () => {
  it.each([false, true])('leaves no English, with the steps open: %s', async (open) => {
    install.offer = 'ios'
    mount(<InstallButton />, { locale: 'en-XA' })
    if (open) await page.getByTestId('install-app').click()
    await expect.element(page.getByTestId(open ? 'install-app-steps' : 'install-app')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
