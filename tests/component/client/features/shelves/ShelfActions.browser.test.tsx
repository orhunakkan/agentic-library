import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, type Mock, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { listenQueue } from '~/client/features/listen-queue/use-listen-queue'
import { ShelfActions } from '~/client/features/shelves/ShelfActions'
import { useShelves } from '~/client/features/shelves/use-shelves'
import type { QueueAnswer, QueueErrorAnswer, QueueItem, QueueState } from '~/shared/listen-queue/contract'
import type { ShelfAnswer, ShelfDeletedAnswer, ShelfErrorAnswer, ShelfView } from '~/shared/shelves/contract'
import { pathsAndBodies } from '../../../../support/client/answers'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'
import { intlWords } from '../../../../support/client/text-states'

/**
 * The hook loads the shelves itself only when the page has none; these tests always give it the page's list. The
 * listening queue, which Queue this shelf adds to, loads its own.
 */
const server = vi.hoisted(() => ({ getShelves: vi.fn(), getListenQueue: vi.fn<() => Promise<QueueState>>() }))
vi.mock('~/server/account-functions', () => server)

const TO_READ = {
  id: '6f1c0000-0000-4000-8000-000000000001',
  name: 'To read',
  books: ['moby-dick'],
  rules: null,
} satisfies ShelfView
const FAVOURITES = {
  id: '6f1c0000-0000-4000-8000-000000000002',
  name: 'Favourites',
  books: [],
  rules: null,
} satisfies ShelfView
const DONE = {
  id: '6f1c0000-0000-4000-8000-000000000003',
  name: 'Done',
  books: [],
  rules: { statuses: ['finished'] },
} satisfies ShelfView
const SHELVES: readonly ShelfView[] = [TO_READ, FAVOURITES, DONE]

const changeUrl = `/account/shelves/${TO_READ.id}`

/** The shelf endpoint's answers, typed by its contract so a renamed code or field fails the typecheck. */
const answer = (
  status: number,
  body: ShelfAnswer | ShelfDeletedAnswer | ShelfErrorAnswer | QueueAnswer | QueueErrorAnswer,
) => Response.json(body, { status })

let fetchSpy: MockInstance<typeof fetch>

const sent = () => pathsAndBodies(fetchSpy)

beforeEach(async () => {
  await listenQueue.start(false)
  server.getListenQueue.mockResolvedValue({ state: 'ready', items: [] })
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No answer was set up'))
})

/** Each shelf as the library page shows it: a section named by its heading, with the actions and notice inside. */
function Shelves({ onDeleted }: { onDeleted: (name: string) => void }) {
  const api = useShelves({ initial: SHELVES })
  return api.shelves.map((shelf) => {
    const titleId = `shelf-${shelf.id}-title`
    return (
      <section key={shelf.key} aria-labelledby={titleId}>
        <ShelfActions shelf={shelf} titleId={titleId} api={api} onDeleted={() => onDeleted(shelf.name)}>
          {({ heading, actions, notice }) => (
            <>
              {heading}
              {actions}
              {notice}
            </>
          )}
        </ShelfActions>
      </section>
    )
  })
}

/** What the page is told when a shelf is deleted: the name of the shelf. */
let onDeleted: Mock<(name: string) => void>

const mountShelves = async (locale?: 'en-XA') => {
  onDeleted = vi.fn<(name: string) => void>()
  await mountAt(
    '/library',
    <ToastProvider>
      <Shelves onDeleted={onDeleted} />
    </ToastProvider>,
    { viewer: { username: 'reader' }, ...(locale && { locale }) },
  )
}

const toRead = page.getByRole('region', { name: 'To read' })
const renameButton = toRead.getByRole('button', { name: 'Rename' })
const deleteButton = toRead.getByRole('button', { name: 'Delete' })
const nameField = page.getByRole('textbox', { name: 'Shelf name' })
const save = page.getByRole('button', { name: 'Save' })
const renameError = page.getByRole('alert')
const confirm = page.getByRole('dialog', { name: 'Delete “To read”?' })

async function startRename() {
  await mountShelves()
  await renameButton.click()
  await expect.element(nameField).toHaveFocus()
}

describe('ShelfActions: queueing a shelf', () => {
  const queueToRead = toRead.getByRole('button', { name: 'Queue this shelf' })
  const MOBY: QueueItem = {
    book: 'moby-dick',
    title: 'Moby-Dick',
    author: 'Herman Melville',
    kind: 'book',
    href: '/library/sea-stories/moby-dick',
  }

  it('offers Queue this shelf on a manual shelf, not on a smart one', async () => {
    await mountShelves()
    await expect.element(queueToRead).toBeVisible()
    expect(page.getByRole('region', { name: 'Done' }).getByTestId('queue-shelf').query()).toBeNull()
  })

  it('adds the shelf’s books to the end of the queue and says how many', async () => {
    await mountShelves()
    await expect.element(queueToRead).toBeVisible()
    fetchSpy.mockResolvedValueOnce(answer(200, { items: [MOBY] }))
    await queueToRead.click()
    await expect.element(page.getByText('Added 1 book to your queue')).toBeVisible()
    expect(sent()).toEqual([['/account/listen-queue', { intent: 'add-shelf', shelf: TO_READ.id, at: 'end' }]])
  })

  it('says when the queue is full', async () => {
    await mountShelves()
    await expect.element(queueToRead).toBeVisible()
    fetchSpy.mockResolvedValueOnce(answer(409, { error: 'full', max: 200 }))
    await queueToRead.click()
    await expect.element(page.getByText('Your queue is full (200)')).toBeVisible()
  })
})

describe('ShelfActions: a smart shelf’s rules', () => {
  const done = page.getByRole('region', { name: 'Done' })
  const editRules = done.getByRole('button', { name: 'Edit rules' })
  const rulesDialog = page.getByRole('dialog', { name: 'Edit rules for “Done”' })
  const doneUrl = `/account/shelves/${DONE.id}`

  it('offers Edit rules on a smart shelf only', async () => {
    await mountShelves()
    await expect.element(editRules).toBeVisible()
    await expect.element(done.getByRole('button', { name: 'Rename' })).toBeVisible()
    expect(toRead.getByRole('button', { name: 'Edit rules' }).query()).toBeNull()
  })

  it('edits the rules in the dialog, filled in, and gives focus back to Edit rules once they are kept', async () => {
    await mountShelves()
    await editRules.click()
    await expect.element(rulesDialog).toBeVisible()
    await expect.element(rulesDialog.getByRole('checkbox', { name: 'Finished' })).toBeChecked()
    expect(rulesDialog.getByTestId('smart-shelf-name').query()).toBeNull()
    await rulesDialog.getByRole('checkbox', { name: 'Reading', exact: true }).click()
    fetchSpy.mockResolvedValueOnce(answer(200, { shelf: { ...DONE, rules: { statuses: ['reading', 'finished'] } } }))
    await rulesDialog.getByRole('button', { name: 'Save' }).click()
    await expect.element(rulesDialog).not.toBeInTheDocument()
    expect(sent()).toEqual([[doneUrl, { rules: { statuses: ['reading', 'finished'] } }]])
    await expect.element(editRules).toHaveFocus()
  })

  it('says in the dialog when the server refuses the rules', async () => {
    await mountShelves()
    await editRules.click()
    await rulesDialog.getByRole('checkbox', { name: 'Has audiobook' }).click()
    fetchSpy.mockResolvedValueOnce(answer(400, { error: 'invalid' }))
    await rulesDialog.getByRole('button', { name: 'Save' }).click()
    await expect.element(rulesDialog.getByRole('alert')).toHaveTextContent('Couldn’t save that. Try again.')
  })
})

describe('ShelfActions: renaming', () => {
  it('shows the shelf’s name as its heading, with Rename and Delete', async () => {
    await mountShelves()
    await expect.element(toRead.getByRole('heading', { name: 'To read', level: 2 })).toBeVisible()
    await expect.element(renameButton).toBeVisible()
    await expect.element(deleteButton).toBeVisible()
  })

  it('renames the shelf, showing the new name at once and giving focus back to Rename', async () => {
    const kept = Promise.withResolvers<Response>()
    fetchSpy.mockReturnValue(kept.promise)
    await startRename()
    await expect.element(nameField).toHaveValue('To read')
    await expect.element(nameField).toHaveSelection('To read')
    await nameField.fill('  Up   next ')
    await save.click()

    const upNext = page.getByRole('region', { name: 'Up next' })
    await expect.element(upNext.getByRole('heading', { name: 'Up next' })).toBeVisible()
    await expect.element(upNext.getByRole('button', { name: 'Rename' })).toHaveFocus()
    expect(sent()).toEqual([[changeUrl, { name: 'Up next' }]])
    kept.resolve(answer(200, { shelf: { ...TO_READ, name: 'Up next' } }))
    await expect.element(upNext.getByRole('heading', { name: 'Up next' })).toBeVisible()
  })

  it('can’t save an empty name', async () => {
    await startRename()
    await nameField.fill('   ')
    await expect.element(save).toBeDisabled()
    await userEvent.keyboard('{Enter}')
    await expect.element(nameField).toBeVisible()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('closes without sending when the name is the same, or on Cancel or Escape', async () => {
    await startRename()
    await save.click()
    await expect.element(nameField).not.toBeInTheDocument()

    await renameButton.click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(nameField).not.toBeInTheDocument()
    await expect.element(renameButton).toHaveFocus()

    await renameButton.click()
    await nameField.fill('Something else')
    await userEvent.keyboard('{Escape}')
    await expect.element(nameField).not.toBeInTheDocument()
    await expect.element(toRead.getByRole('heading', { name: 'To read' })).toBeVisible()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('stops a name another shelf has, without asking the server, until the name changes', async () => {
    await startRename()
    await nameField.fill('favourites')
    await save.click()
    await expect.element(renameError).toHaveTextContent('You already have a shelf called “Favourites”.')
    await expect.element(nameField).toHaveAttribute('aria-invalid', 'true')
    await expect.element(nameField).toHaveAccessibleDescription('You already have a shelf called “Favourites”.')
    expect(fetchSpy).not.toHaveBeenCalled()

    await nameField.fill('Favourite books')
    await expect.element(renameError).not.toBeInTheDocument()
    await expect.element(nameField).not.toHaveAttribute('aria-invalid')
  })

  it('opens the rename again with what was typed when the server has that name already', async () => {
    fetchSpy.mockResolvedValue(answer(409, { error: 'duplicate' }))
    await startRename()
    await nameField.fill('Classics ')
    await save.click()
    await expect.element(renameError).toHaveTextContent('You already have a shelf called “Classics”.')
    await expect.element(nameField).toHaveValue('Classics ')
    await expect.element(page.getByRole('heading', { name: 'Classics' })).not.toBeInTheDocument()
  })

  it('says a session that ended', async () => {
    fetchSpy.mockResolvedValue(answer(401, { error: 'signed_out' }))
    await startRename()
    await nameField.fill('Up next')
    await save.click()
    await expect.element(renameError).toHaveTextContent('Your session ended.')
    await expect.element(nameField).toHaveValue('Up next')
  })

  it('puts the old name back when the server fails, and says to try again', async () => {
    fetchSpy.mockResolvedValue(answer(500, { error: 'failed' }))
    await startRename()
    await nameField.fill('Up next')
    await save.click()
    await expect.element(renameError).toHaveTextContent('Couldn’t save that. Try again.')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(toRead.getByRole('heading', { name: 'To read' })).toBeVisible()
  })

  it('says to try again when the reader is offline', async () => {
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
    await startRename()
    await nameField.fill('Up next')
    await save.click()
    await expect.element(renameError).toHaveTextContent('Couldn’t save that. Try again.')
  })

  it('drops a shelf another device deleted, without an error', async () => {
    fetchSpy.mockResolvedValue(answer(404, { error: 'not_found' }))
    await startRename()
    await nameField.fill('Up next')
    await save.click()
    await expect.element(page.getByRole('region', { name: 'Up next' })).not.toBeInTheDocument()
    await expect.element(toRead).not.toBeInTheDocument()
    await expect.element(page.getByRole('region', { name: 'Favourites' })).toBeVisible()
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument()
  })
})

describe('ShelfActions: deleting', () => {
  it('has no accessibility problems with the delete question open', async () => {
    await mountShelves()
    await deleteButton.click()
    await expect.element(confirm).toBeVisible()
    await expectNoAxeViolations(document.body)
  })

  it('asks first, with Cancel focused, and Cancel or Escape keeps the shelf', async () => {
    await mountShelves()
    await deleteButton.click()
    await expect.element(confirm).toBeVisible()
    await expect.element(confirm).toHaveAccessibleDescription('The books stay in your library.')
    const cancel = confirm.getByRole('button', { name: 'Cancel' })
    await expect.element(cancel).toHaveFocus()
    await cancel.click()
    await expect.element(confirm).not.toBeInTheDocument()
    await expect.element(deleteButton).toHaveFocus()

    await deleteButton.click()
    await expect.element(confirm).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(confirm).not.toBeInTheDocument()
    await expect.element(deleteButton).toHaveFocus()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('deletes the shelf once the server has, then tells the page', async () => {
    const deleted = Promise.withResolvers<Response>()
    fetchSpy.mockReturnValue(deleted.promise)
    await mountShelves()
    await deleteButton.click()
    const deleteShelf = confirm.getByRole('button', { name: 'Delete shelf' })
    await deleteShelf.click()
    await expect.element(deleteShelf).toBeDisabled()
    expect(sent()).toEqual([[changeUrl, { intent: 'delete' }]])
    expect(onDeleted).not.toHaveBeenCalled()

    deleted.resolve(answer(200, { deleted: true }))
    await expect.element(toRead).not.toBeInTheDocument()
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith('To read')
  })

  it('counts a shelf another device deleted as deleted', async () => {
    fetchSpy.mockResolvedValue(answer(404, { error: 'not_found' }))
    await mountShelves()
    await deleteButton.click()
    await confirm.getByRole('button', { name: 'Delete shelf' }).click()
    await expect.element(toRead).not.toBeInTheDocument()
    expect(onDeleted).toHaveBeenCalledExactlyOnceWith('To read')
  })

  it.each([
    ['the server fails', () => answer(500, { error: 'failed' })],
    ['the session ended', () => answer(401, { error: 'signed_out' })],
  ])('keeps the shelf and says to try again when %s', async (_, reply) => {
    fetchSpy.mockResolvedValue(reply())
    await mountShelves()
    await deleteButton.click()
    await confirm.getByRole('button', { name: 'Delete shelf' }).click()
    const notice = toRead.getByRole('alert')
    await expect.element(notice).toHaveTextContent('Couldn’t delete the shelf. Try again.')
    await expect.element(confirm).not.toBeInTheDocument()
    await expect.element(deleteButton).toHaveFocus()
    expect(onDeleted).not.toHaveBeenCalled()

    await renameButton.click()
    await expect.element(notice).not.toBeInTheDocument()
  })

  it('keeps the shelf when the reader is offline, and clears the notice on the next Delete', async () => {
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
    await mountShelves()
    await deleteButton.click()
    await confirm.getByRole('button', { name: 'Delete shelf' }).click()
    const notice = toRead.getByRole('alert')
    await expect.element(notice).toHaveTextContent('Couldn’t delete the shelf. Try again.')
    await expect.element(toRead.getByRole('heading', { name: 'To read' })).toBeVisible()

    await deleteButton.click()
    await expect.element(notice).not.toBeInTheDocument()
  })
})

describe('ShelfActions in the pseudo-locale', () => {
  /** The shelves' names are data, which the page shows as they are. */
  const names = intlWords(...SHELVES.map((shelf) => shelf.name))
  const actions = page.getByTestId('shelf-rename').first()

  it('leaves no English in the actions, the rename form and a refused name', async () => {
    fetchSpy.mockResolvedValue(answer(500, { error: 'failed' }))
    await mountShelves('en-XA')
    await actions.click()
    await page.getByTestId('shelf-rename-input').fill('Up next')
    await page.getByTestId('shelf-rename-save').click()
    await expect.element(page.getByTestId('shelf-rename-error')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), [...names, 'Up', 'next'])).toEqual([])
  })

  it('leaves no English in the delete question and a failed delete', async () => {
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
    await mountShelves('en-XA')
    await page.getByTestId('shelf-delete').first().click()
    const confirmDelete = page.getByRole('dialog').getByTestId('shelf-delete-confirm')
    await expect.element(confirmDelete).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), names)).toEqual([])
    await confirmDelete.click()
    await expect.element(page.getByTestId('shelf-delete-error')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), names)).toEqual([])
  })
})
