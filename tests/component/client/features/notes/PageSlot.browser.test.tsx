import { I18nProvider } from '@lingui/react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { expect, it, onTestFinished, vi } from 'vitest'
import { page } from 'vitest/browser'
import { PageSlot } from '~/client/features/notes/PageSlot'
import { testI18n } from '../../../../support/client/i18n'

it('is found by the id the browser chose for a new note’s page, not the one the server drew it with', async () => {
  const slot = (id: string) => (
    <I18nProvider i18n={testI18n('en')}>
      <PageSlot
        id={id}
        number={1}
        total={1}
        nearAtFirst={false}
        canvas={{
          strokes: [],
          template: 'grid',
          pageColor: 'light',
          mode: { kind: 'erase' },
          onStrokes: vi.fn(),
          onErase: vi.fn(),
          onEraseDropped: vi.fn(),
          onSelect: vi.fn(),
          onMove: vi.fn(),
          onResize: vi.fn(),
          selected: [],
        }}
      />
    </I18nProvider>
  )
  const host = document.createElement('div')
  host.innerHTML = renderToString(slot('from-the-server'))
  document.body.append(host)
  onTestFinished(() => host.remove())
  /** React reports the two ids as a mismatch in development, which is what this is about. */
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const root = hydrateRoot(host, slot('from-the-browser'))
  onTestFinished(() => root.unmount())
  await expect.element(page.getByRole('region', { name: 'Page 1' })).toHaveAttribute('data-page-id', 'from-the-browser')
})
