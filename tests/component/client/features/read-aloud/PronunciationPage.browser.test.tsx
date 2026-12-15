import '~/client/styles/app.css'
import { beforeEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { PronunciationPage } from '~/client/features/read-aloud/PronunciationPage'
import { readReplacements } from '~/client/features/read-aloud/position-store'
import { MAX_REPLACEMENTS, type SpeechReplacementView } from '~/shared/read-aloud/replacements'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mountAt } from '../../../../support/client/router'

const NGUYEN = { id: '6f1c0000-0000-4000-8000-000000000001', phrase: 'Nguyen', say: 'win' }
const AHEM = { id: '6f1c0000-0000-4000-8000-000000000002', phrase: 'ahem', say: '' }

const PATH = '/account/pronunciation'
const add = page.getByRole('region', { name: 'Add a word' })
const list = page.getByRole('region', { name: 'Your words' })
const row = (phrase: string) => list.getByRole('listitem').filter({ hasText: phrase })

type Notice = Parameters<typeof PronunciationPage>[0]['notice']

const open = (replacements: SpeechReplacementView[], notice?: Notice) =>
  mountAt(PATH, <PronunciationPage replacements={replacements} notice={notice} />, { viewer: { username: 'ada' } })

/** What the button's form posts, and where. */
function posted(button: Element) {
  const { form } = button as HTMLButtonElement
  if (!form) throw new Error('no form')
  expect([form.method, form.getAttribute('action')]).toEqual(['post', PATH])
  return Object.fromEntries(new FormData(form))
}

beforeEach(() => {
  localStorage.clear()
})

describe('PronunciationPage', () => {
  it('adds a word with a plain form, which works without JavaScript', async () => {
    await open([])
    await expect.element(page.getByRole('heading', { level: 1, name: 'Pronunciation' })).toBeVisible()
    const phrase = add.getByRole('textbox', { name: 'Word or phrase' })
    const say = add.getByRole('textbox', { name: 'Say it as' })
    await expect.element(phrase).toBeRequired()
    await expect.element(phrase).toHaveAttribute('maxlength', '100')
    await expect.element(say).not.toBeRequired()
    await expect.element(say).toHaveAttribute('maxlength', '100')
    await expect.element(say).toHaveAccessibleDescription('Leave it empty to skip the word.')
    await phrase.fill('Nguyen')
    await say.fill('win')
    expect(posted(add.getByRole('button', { name: 'Add' }).element())).toEqual({
      intent: 'add',
      phrase: 'Nguyen',
      say: 'win',
    })
  })

  it('lists each word with what is said for it, how many there are, and a way to delete it', async () => {
    await open([AHEM, NGUYEN])
    /** The count and what is said are plain text, with no role of their own. */
    await expect.element(list.getByText('2 of 200', { exact: true })).toBeVisible()
    await expect.element(row('Nguyen').getByText('Said as “win”')).toBeVisible()
    await expect.element(row('ahem').getByText('Skipped')).toBeVisible()
    const button = row('Nguyen').getByRole('button', { name: 'Delete Nguyen' })
    expect(posted(button.element())).toEqual({ intent: 'delete', id: NGUYEN.id })
  })

  it('says so when there are none', async () => {
    await open([])
    await expect.element(list.getByText('No words yet.')).toBeVisible()
    await expect.element(list.getByRole('list')).not.toBeInTheDocument()
  })

  it('takes no more once the list is full', async () => {
    const full = Array.from({ length: MAX_REPLACEMENTS }, (_, i) => ({ ...NGUYEN, id: `${i}`, phrase: `word ${i}` }))
    await open(full)
    await expect.element(list.getByText('200 of 200', { exact: true })).toBeVisible()
    await expect.element(add.getByRole('button')).not.toBeInTheDocument()
    await expect.element(add.getByText('Your list is full. Delete a word to add another.')).toBeVisible()
  })

  it.each([
    ['added', 'Added. Voices say it from the next chapter you listen to.'],
    ['deleted', 'Deleted. Voices say the word as written from the next chapter you listen to.'],
  ] as const)('confirms the change when the notice is %s', async (notice, text) => {
    await open([NGUYEN], notice)
    await expect.element(page.getByRole('status')).toHaveTextContent(text)
  })

  it.each([
    ['exists', 'That word is already in your list. Delete it first to change how it’s said.'],
    ['quota', 'Your list is full. Delete a word to add another.'],
    ['invalid', 'Give a word or phrase, and what to say, each of up to 100 characters on one line.'],
    ['missing', 'That word wasn’t found. It may have been deleted already.'],
    ['unavailable', 'Something went wrong. Try again in a few minutes.'],
  ] as const)('says what went wrong when the notice is %s', async (notice, text) => {
    await open([NGUYEN], notice)
    await expect.element(page.getByRole('alert')).toHaveTextContent(text)
  })

  it('keeps this browser’s copy as the list shown, for speech the server sends no list with', async () => {
    await open([AHEM, NGUYEN])
    await expect
      .poll(() => readReplacements(localStorage))
      .toEqual([
        { phrase: 'ahem', say: '' },
        { phrase: 'Nguyen', say: 'win' },
      ])
  })

  it('has no accessibility problems', async () => {
    await open([AHEM, NGUYEN], 'exists')
    await expect.element(row('Nguyen')).toBeVisible()
    await expectNoAxeViolations()
  })
})
