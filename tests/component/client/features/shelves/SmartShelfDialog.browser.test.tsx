import '~/client/styles/app.css'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { SmartShelfDialog } from '~/client/features/shelves/SmartShelfDialog'
import type { ShelfProblem } from '~/client/features/shelves/shelves-client'
import type { ShelfView } from '~/shared/shelves/contract'
import type { SmartRules } from '~/shared/shelves/smart-rules'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'
import { intlWords } from '../../../../support/client/text-states'

const DONE: ShelfView = {
  id: '6f1c0000-0000-4000-8000-000000000001',
  name: 'Done',
  books: [],
  rules: { statuses: ['finished'] },
}
const TO_READ: ShelfView = { id: '6f1c0000-0000-4000-8000-000000000002', name: 'To read', books: [], rules: null }

type Save = (name: string | null, rules: SmartRules) => Promise<ShelfProblem | null>

/** A page with a button that opens the dialog, as the library page and a shelf's actions do. */
function Opener({ save, initial = {}, editing = null }: { save: Save; initial?: SmartRules; editing?: string | null }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open && (
        <SmartShelfDialog
          shelves={[DONE, TO_READ]}
          initial={initial}
          editing={editing}
          onSave={save}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

async function open(props: Parameters<typeof Opener>[0], locale?: 'en-XA') {
  await mountAt('/library', <Opener {...props} />, { viewer: { username: 'ada' }, ...(locale && { locale }) })
  await userEvent.click(page.getByRole('button', { name: 'Open' }))
  await expect.element(dialog).toBeVisible()
}

const dialog = page.getByRole('dialog')
const nameField = page.getByTestId('smart-shelf-name')
const statusBox = (name: string) => dialog.getByRole('checkbox', { name, exact: true })
const kind = page.getByTestId('smart-shelf-kind')
const author = page.getByTestId('smart-shelf-author')
const rating = page.getByTestId('smart-shelf-rating')
const audio = page.getByTestId('smart-shelf-audio')
const save = page.getByTestId('smart-shelf-save')
const error = page.getByTestId('smart-shelf-error')

describe('SmartShelfDialog', () => {
  it('has no accessibility problems open', async () => {
    await open({ save: vi.fn<Save>() })
    await expectNoAxeViolations(document.body)
  })

  it('sends each field as its rule, with the shelf’s name, and closes once the shelf is kept', async () => {
    const saved = vi.fn<Save>(async () => null)
    await open({ save: saved })
    await expect.element(dialog).toHaveAccessibleName('New smart shelf')
    await expect.element(dialog).toHaveAccessibleDescription('It lists every book that meets all the rules you choose.')
    await expect.element(nameField).not.toHaveAttribute('aria-invalid')
    await expect.element(nameField).toHaveFocus()
    expect(
      page
        .getByTestId('smart-shelf-status')
        .elements()
        .map((box) => box.getAttribute('data-key')),
    ).toEqual(['none', 'to_read', 'reading', 'finished', 'did_not_finish'])
    await userEvent.fill(nameField, '  Austen  done ')
    await userEvent.click(statusBox('Finished'))
    await userEvent.click(statusBox('Did not finish'))
    await userEvent.selectOptions(kind, 'Articles')
    await userEvent.fill(author, 'Austen')
    await userEvent.selectOptions(rating, '4 stars or more')
    await userEvent.click(audio)
    await userEvent.click(save)
    expect(saved).toHaveBeenCalledWith('Austen done', {
      statuses: ['finished', 'did_not_finish'],
      kind: 'article',
      author: 'Austen',
      rating: 4,
      audio: true,
    })
    await expect.element(dialog).not.toBeInTheDocument()
  })

  it('asks for at least one rule, and for a name, sending nothing', async () => {
    const saved = vi.fn<Save>(async () => null)
    await open({ save: saved })
    await userEvent.fill(nameField, 'Anything')
    await userEvent.click(save)
    await expect.element(error).toHaveTextContent('Choose at least one rule.')
    await expect.element(nameField).not.toHaveAttribute('aria-invalid')
    await userEvent.fill(nameField, '   ')
    await userEvent.click(audio)
    await userEvent.click(save)
    await expect.element(error).toHaveTextContent('Give the shelf a name.')
    await expect.element(nameField).toHaveAttribute('aria-invalid', 'true')
    await expect.element(nameField).toHaveAccessibleDescription('Give the shelf a name.')
    expect(saved).not.toHaveBeenCalled()
    await expect.element(dialog).toBeVisible()
  })

  it('says a name another shelf has, a manual one too, before asking the server', async () => {
    const saved = vi.fn<Save>(async () => null)
    await open({ save: saved })
    await userEvent.click(audio)
    await userEvent.fill(nameField, 'TO READ')
    await userEvent.click(save)
    await expect.element(error).toHaveTextContent('You already have a shelf called “To read”.')
    expect(saved).not.toHaveBeenCalled()
  })

  it('says why the server refused the shelf, keeping the dialog open', async () => {
    const saved = vi.fn<Save>()
    await open({ save: saved })
    await userEvent.fill(nameField, 'Listened')
    await userEvent.click(audio)
    saved.mockResolvedValueOnce('duplicate')
    await userEvent.click(save)
    await expect.element(error).toHaveTextContent('You already have a shelf called “Listened”.')
    saved.mockResolvedValueOnce('limit_shelves')
    await userEvent.click(save)
    await expect.element(error).toHaveTextContent('You can have up to 50 shelves.')
    saved.mockResolvedValueOnce('signed_out')
    await userEvent.click(save)
    await expect.element(error).toHaveTextContent('Your session ended. Sign in')
    await expect.element(page.getByTestId('smart-shelf-sign-in')).toBeVisible()
    await expect.element(dialog).toBeVisible()
  })

  it('says Saving… and can’t be sent twice while the server answers', async () => {
    const answer = Promise.withResolvers<ShelfProblem | null>()
    const saved = vi.fn<Save>(() => answer.promise)
    await open({ save: saved })
    await userEvent.fill(nameField, 'Listened')
    await userEvent.click(audio)
    await userEvent.click(save)
    await expect.element(save).toBeDisabled()
    await expect.element(save).toHaveTextContent('Saving…')
    answer.resolve(null)
    await expect.element(dialog).not.toBeInTheDocument()
    expect(saved).toHaveBeenCalledTimes(1)
  })

  it('can’t be cancelled while the server answers, so a refusal still shows in it', async () => {
    const answer = Promise.withResolvers<ShelfProblem | null>()
    await open({ save: vi.fn<Save>(() => answer.promise) })
    await userEvent.fill(nameField, 'Listened')
    await userEvent.click(audio)
    await userEvent.click(save)
    await expect.element(page.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).toBeVisible()
    answer.resolve('limit_shelves')
    await expect.element(error).toHaveTextContent('You can have up to 50 shelves.')
    await expect.element(page.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  })

  it('edits a shelf’s rules filled in, without the name, which Rename changes', async () => {
    const saved = vi.fn<Save>(async () => null)
    const initial: SmartRules = { statuses: ['reading'], kind: 'book', author: 'Eliot', rating: 'unrated' }
    await open({ save: saved, initial, editing: 'Middlemarch and more' })
    await expect.element(dialog).toHaveAccessibleName('Edit rules for “Middlemarch and more”')
    expect(nameField.query()).toBeNull()
    await expect.element(statusBox('Reading')).toBeChecked()
    await expect.element(statusBox('Finished')).not.toBeChecked()
    await expect.element(kind).toHaveValue('book')
    await expect.element(author).toHaveValue('Eliot')
    await expect.element(rating).toHaveValue('unrated')
    await expect.element(audio).not.toBeChecked()
    await userEvent.click(statusBox('Reading'))
    await userEvent.click(statusBox('To read'))
    await userEvent.click(save)
    expect(saved).toHaveBeenCalledWith(null, { ...initial, statuses: ['to_read'] })
  })

  it('starts with the statuses it is given ticked', async () => {
    await open({ save: vi.fn<Save>(), initial: { statuses: ['finished'] } })
    await expect.element(statusBox('Finished')).toBeChecked()
    await expect.element(statusBox('Reading')).not.toBeChecked()
  })

  it('closes on Cancel and on Escape, sending nothing and giving focus back', async () => {
    const saved = vi.fn<Save>()
    await open({ save: saved })
    const opener = page.getByRole('button', { name: 'Open' })
    await userEvent.click(page.getByRole('button', { name: 'Cancel' }))
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(opener).toHaveFocus()
    await userEvent.click(opener)
    await expect.element(dialog).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(opener).toHaveFocus()
    expect(saved).not.toHaveBeenCalled()
  })
})

describe('SmartShelfDialog in the pseudo-locale', () => {
  /** The shelves' names, and the button that opens the dialog, are the test's own. */
  const allowed = [...intlWords(DONE.name, TO_READ.name), 'Open']

  it('leaves no English in a new shelf’s fields and each thing that stops it', async () => {
    await open({ save: async () => 'signed_out' }, 'en-XA')
    await save.click()
    await expect.element(error).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), allowed)).toEqual([])
    await nameField.fill('Done')
    await save.click()
    expect(untranslatedWords(visibleText(document.body), allowed)).toEqual([])
    await nameField.fill('Ńéŵ')
    await save.click()
    expect(untranslatedWords(visibleText(document.body), allowed)).toEqual([])
    await page.getByTestId('smart-shelf-status').first().click()
    await save.click()
    await expect.element(page.getByTestId('smart-shelf-sign-in')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), allowed)).toEqual([])
  })

  it('leaves no English when editing a shelf’s rules', async () => {
    await open({ save: async () => null, initial: DONE.rules ?? {}, editing: DONE.name }, 'en-XA')
    expect(untranslatedWords(visibleText(document.body), allowed)).toEqual([])
  })
})
