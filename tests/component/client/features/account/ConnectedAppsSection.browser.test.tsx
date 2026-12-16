import '~/client/styles/app.css'
import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { type ConnectedAppItem, ConnectedAppsSection } from '~/client/features/account/ConnectedAppsSection'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

const URL = 'https://folio.example/api/mcp'
const CLAUDE: ConnectedAppItem = {
  id: '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
  name: 'Claude',
  host: 'claude.ai',
  scope: 'write',
  connectedAt: '2026-11-01T09:00:00Z',
  lastUsedAt: '2026-12-01T09:00:00Z',
}
const OTHER: ConnectedAppItem = {
  ...CLAUDE,
  id: '1b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f',
  name: 'Claude',
  host: 'apps.example.com',
  scope: 'read',
  lastUsedAt: null,
}

const open = (props: Partial<Parameters<typeof ConnectedAppsSection>[0]> = {}) =>
  mountAt('/account', <ConnectedAppsSection url={URL} apps={[CLAUDE, OTHER]} ended={false} {...props} />)

const section = page.getByRole('region', { name: 'Connected apps' })

describe('ConnectedAppsSection', () => {
  it('gives the address to add to Claude, and says when a connection ends', async () => {
    await open()
    await expect.element(page.getByTestId('connected-apps-url')).toHaveTextContent(URL)
    await expect.element(section).toMatchTextContent(/In Claude, add a custom connector with this address/)
    await expect.element(section).toMatchTextContent(/after 30 days unused/)
  })

  it('lists each app with its host, what it may do, and when it connected and was last used', async () => {
    await open()
    const apps = page.getByTestId('connected-app')
    await expect.element(apps.nth(0)).toMatchTextContent(/Claude.*claude\.ai.*Read and write/)
    await expect.element(apps.nth(0)).toMatchTextContent(/Connected 1 Nov 2026 · Last used 1 Dec 2026/)
    await expect.element(apps.nth(1)).toMatchTextContent(/Claude.*apps\.example\.com.*Read only/)
    await expect.element(apps.nth(1)).toMatchTextContent(/Connected 1 Nov 2026 · Never used/)
    await expectNoAxeViolations()
  })

  it('disconnects with a plain form, its button naming the app by its host', async () => {
    await open()
    const remove = page.getByTestId('connected-app-remove').nth(1)
    await expect.element(remove).toHaveAccessibleName('Disconnect Claude, at apps.example.com')
    const form = remove.element().closest('form') as HTMLFormElement
    expect([form.getAttribute('method'), form.getAttribute('action')]).toEqual(['post', '/account'])
    expect([...new FormData(form)]).toEqual([
      ['intent', 'app-disconnect'],
      ['app', OTHER.id],
    ])
  })

  it('says when there are none, and when one was disconnected', async () => {
    await open({ apps: [], ended: true })
    await expect.element(section.getByText('You have no connected apps.')).toBeVisible()
    await expect.element(section.getByRole('status')).toHaveTextContent('App disconnected.')
    await expectNoAxeViolations()
  })

  it.each([
    [[]],
    [
      [
        { ...CLAUDE, name: '1', host: '2.3' },
        { ...OTHER, name: '4', host: '5.6' },
      ],
    ],
  ])('leaves no English in the pseudo-locale', async (apps) => {
    await mountAt('/account', <ConnectedAppsSection url="1.2/3" apps={apps} ended />, { locale: 'en-XA' })
    await expect.element(page.getByTestId('connected-apps-url')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), ['Folio', 'Claude'])).toEqual([])
  })
})
