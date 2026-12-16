import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { QuizResults } from '~/client/features/quizzes/QuizResults'
import { positionOf } from '~/shared/content/reader-view'
import type { QuizChapterView } from '~/shared/quizzes/contract'
import { chapterFixture } from '../../../../fixtures/books'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'
import { readerViewAt } from '../../../../support/client/reader-view'

const client = vi.hoisted(() => ({
  listQuizResults: vi.fn<typeof import('~/client/features/quizzes/quiz-results-client')['listQuizResults']>(),
  deleteQuizResults: vi.fn<typeof import('~/client/features/quizzes/quiz-results-client')['deleteQuizResults']>(),
}))
vi.mock('~/client/features/quizzes/quiz-results-client', () => client)

const VIEW = readerViewAt(chapterFixture, '/read/essays/history/2')

/**
 * The reader's results in three chapters: one with an accented title of its own, worth another look after two tries;
 * one whose title is only its number; and one answered well. The titles and page labels are the book's, so accented.
 */
const CHAPTERS: QuizChapterView[] = [
  {
    chapterIndex: 0,
    chapterTitle: 'Ţĥē Ƀāļļ',
    attempts: 2,
    latest: { id: 'r1', correct: 2, total: 5, missed: 3, createdAt: '2026-12-01T10:00:00.000Z', label: 'Çĥ. 1' },
    canFollowUp: true,
  },
  {
    chapterIndex: 1,
    chapterTitle: 'Chapter 2',
    attempts: 1,
    latest: { id: 'r2', correct: 4, total: 5, missed: 1, createdAt: '2026-12-02T10:00:00.000Z', label: 'Çĥ. 2' },
    canFollowUp: false,
  },
  {
    chapterIndex: 2,
    chapterTitle: '',
    attempts: 1,
    latest: { id: 'r3', correct: 5, total: 5, missed: 0, createdAt: '2026-12-03T10:00:00.000Z', label: 'Çĥ. 3' },
    canFollowUp: false,
  },
]

async function showResults(locale: 'en' | 'en-XA' = 'en') {
  client.listQuizResults.mockResolvedValue({ state: 'ready', chapters: CHAPTERS, guide: null })
  mount(<QuizResults book="essays" position={positionOf(VIEW)} enabled reloadKey={0} onFollowUp={vi.fn()} />, {
    locale,
  })
  await expect.element(page.getByTestId('ask-quiz-results')).toBeVisible()
}

/** Every state of the quiz results: the list, the confirm step, and the line after a delete that worked or didn't. */
const QUIZ_STATES: [string, (locale: 'en' | 'en-XA') => Promise<void>][] = [
  ['the list', (locale) => showResults(locale)],
  [
    'confirming a delete',
    async (locale) => {
      await showResults(locale)
      await page.getByTestId('ask-quiz-results-delete').click()
      await expect.element(page.getByTestId('ask-quiz-results-delete-confirm')).toBeVisible()
    },
  ],
  [
    'deleted',
    async (locale) => {
      client.deleteQuizResults.mockResolvedValue({ ok: true, value: { deleted: 3 } })
      await showResults(locale)
      await page.getByTestId('ask-quiz-results-delete').click()
      await page.getByTestId('ask-quiz-results-delete-confirm').click()
      await expect.element(page.getByTestId('ask-quiz-results-status')).not.toBeEmptyDOMElement()
    },
  ],
  [
    'a delete that failed',
    async (locale) => {
      client.deleteQuizResults.mockResolvedValue({ ok: false, problem: 'failed' })
      await showResults(locale)
      await page.getByTestId('ask-quiz-results-delete').click()
      await page.getByTestId('ask-quiz-results-delete-confirm').click()
      await expect.element(page.getByTestId('ask-quiz-results-status')).not.toBeEmptyDOMElement()
    },
  ],
]

describe('the quiz results’ text', () => {
  it.each(QUIZ_STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    await show('en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(QUIZ_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    await show('en-XA')
    expect(untranslatedWords(visibleText(document.body), ['Anthropic', 'OpenAI'])).toEqual([])
  })
})
