import { expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { PlayerDock } from '~/client/features/player/PlayerDock'
import { PlayerProvider, usePlayer } from '~/client/features/player/PlayerProvider'
import '~/client/styles/app.css'
import { privateAudiobook } from '../../../../fixtures/private-books'
import { playAtOnce } from '../../../../support/client/player'
import { mountAt } from '../../../../support/client/router'

vi.mock('~/server/account-functions', () => ({
  getAudioBookmarks: vi.fn(async () => ({ state: 'ready', bookmarks: [] })),
  getOverlayClips: vi.fn(async () => ({ state: 'none' })),
}))
vi.mock('~/server/functions', () => ({ getSpeechChapter: vi.fn() }))

/** The drawer's own file, which the first press loads: it waits for the test, and then fails as a lost connection does. */
const chunk = vi.hoisted(() => {
  let fail = () => {}
  const loading = new Promise<never>((_, reject) => {
    fail = () => reject(new Error('Failed to fetch dynamically imported module'))
  })
  return { loading, fail: () => fail() }
})
vi.mock('~/client/features/player/PlayerAskSheet', () => chunk.loading)

let playing = false
function Start() {
  const player = usePlayer()
  playing = player.playing
  const { book, episodes } = privateAudiobook().player
  return (
    <button type="button" onClick={() => player.play(book, episodes, '1')}>
      Start
    </button>
  )
}

it('shows that Ask is on its way, and says so and plays on when it can’t be loaded', async () => {
  await page.viewport(1280, 800)
  playAtOnce()
  await mountAt(
    '/account/books/x',
    <ToastProvider>
      <PlayerProvider signedIn>
        <Start />
        <PlayerDock />
      </PlayerProvider>
    </ToastProvider>,
    { viewer: { username: 'ada' } },
  )
  await page.getByRole('button', { name: 'Start' }).click()
  const button = page.getByTestId('player-ask')
  await button.click()
  await expect.element(button).toHaveAttribute('aria-busy', 'true')
  expect(playing).toBe(false)
  chunk.fail()
  await expect.element(page.getByText('Couldn’t open Ask. Try again.')).toBeVisible()
  await expect.element(button).not.toHaveAttribute('aria-busy')
  await expect.poll(() => playing).toBe(true)
})
