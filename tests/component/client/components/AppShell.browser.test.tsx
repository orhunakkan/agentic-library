import { describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import AppShell from '~/client/components/AppShell'
import type { NavData } from '~/client/components/AppSidebar'
import { CommandPaletteProvider } from '~/client/components/CommandPalette'
import { ToastProvider, useToast } from '~/client/components/Toast'
import PlayerHost from '~/client/features/player/PlayerHost'
import { usePlayer } from '~/client/features/player/PlayerProvider'
import RootSync from '~/client/features/sync/RootSync'
import { mountAt } from '../../../support/client/router'

vi.mock('~/server/functions', () => ({ getSearchIndex: vi.fn(() => new Promise(() => {})) }))
vi.mock('~/server/account-functions', () => ({
  getMySearchIndex: vi.fn(() => new Promise(() => {})),
  getListenQueue: vi.fn(() => Promise.resolve({ state: 'signed_out' })),
  getSyncState: vi.fn(() => Promise.resolve({ state: 'signed_out' })),
}))

const NAV: NavData = {
  stats: { books: 1, series: 1, audiobooks: 0 },
  collections: [],
  featured: [],
  sourceUrl: null,
  aiReports: false,
}

function PlayerProbe() {
  const player = usePlayer()
  return (
    <button
      type="button"
      onClick={() =>
        player.play(
          {
            slug: 'sample',
            title: 'Sample Audio',
            author: 'Author',
            href: '/library/series/sample',
            coverUrl: '/covers/sample.svg',
            cover: { background: ['#111', '#222'], ink: '#fff', motif: 'rings' },
            image: null,
          },
          [
            {
              id: 'ep-1',
              number: 1,
              title: 'Chapter 1',
              audioUrl: '/audio/ep1.mp3',
              durationMs: 60_000,
              startMs: 0,
              pageHref: null,
            },
          ],
          'ep-1',
        )
      }
    >
      Start audio
    </button>
  )
}

function ToastTrigger() {
  const show = useToast()
  return (
    <button type="button" onClick={() => show('Saved offline')}>
      Show toast
    </button>
  )
}

describe('AppShell, PlayerHost, RootSync, and ToastProvider', () => {
  it('renders sidebar, top bar, content, and footer for the app shell', async () => {
    await mountAt(
      '/library',
      <CommandPaletteProvider>
        <AppShell nav={NAV} viewer={null} shell="app">
          <main>Library body</main>
        </AppShell>
      </CommandPaletteProvider>,
      { viewer: null },
    )
    await expect.element(page.getByText('Library body')).toBeVisible()
    await expect.element(page.getByRole('complementary', { name: 'Site navigation' })).toBeInTheDocument()
    await expect.element(page.getByRole('contentinfo')).toBeVisible()
  })

  it('hides the sidebar in the reader shell', async () => {
    await mountAt(
      '/read/sample/ch1/1',
      <CommandPaletteProvider>
        <AppShell nav={NAV} viewer={null} shell="reader">
          <main>Reader body</main>
        </AppShell>
      </CommandPaletteProvider>,
      { viewer: null },
    )
    await expect.element(page.getByText('Reader body')).toBeVisible()
    await expect.element(page.getByRole('complementary', { name: 'Site navigation' })).not.toBeInTheDocument()
  })

  it('mounts PlayerDock only after playback starts inside PlayerHost', async () => {
    await mountAt(
      '/library',
      <ToastProvider>
        <RootSync username={null} offline={false} />
        <PlayerHost signedIn={false}>
          <PlayerProbe />
          <ToastTrigger />
        </PlayerHost>
      </ToastProvider>,
      { viewer: null },
    )
    await expect.element(page.getByTestId('player-back')).not.toBeInTheDocument()

    await userEvent.click(page.getByRole('button', { name: 'Show toast' }))
    await expect.element(page.getByTestId('toast')).toHaveTextContent('Saved offline')

    await userEvent.click(page.getByRole('button', { name: 'Start audio' }))
    await expect.element(page.getByTestId('player-back')).toBeVisible()
  })
})
