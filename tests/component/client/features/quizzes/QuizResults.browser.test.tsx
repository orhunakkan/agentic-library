import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { QuizResults } from '~/client/features/quizzes/QuizResults'
import { citationMarker } from '~/shared/ask/events'
import { positionOf } from '~/shared/content/reader-view'
import type { QuizChapterView, StudyGuideView } from '~/shared/quizzes/contract'
import '~/client/styles/app.css'
import { chapterFixture } from '../../../../fixtures/books'
import { reportSentBy, takingReports } from '../../../../support/client/ai-reports'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { readerViewAt } from '../../../../support/client/reader-view'
import { mountAt } from '../../../../support/client/router'

const client = vi.hoisted(() => ({
  listQuizResults: vi.fn<typeof import('~/client/features/quizzes/quiz-results-client')['listQuizResults']>(),
  deleteQuizResults: vi.fn<typeof import('~/client/features/quizzes/quiz-results-client')['deleteQuizResults']>(),
  deleteStudyGuide: vi.fn<typeof import('~/client/features/quizzes/quiz-results-client')['deleteStudyGuide']>(),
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

const GUIDE: StudyGuideView = {
  text: `Ŕēàđ àĝàĩñ.\n\n**Ţĥē Ƀàĺĺ**\n\nŜĥē śţàýś ĥōmē.${citationMarker(0)}`,
  citations: [{ pageHref: '/read/essays/history/1', label: 'Çĥ. 1', citedText: 'ĥ1' }],
  label: 'p. 41',
  createdAt: '2026-12-14T10:00:00.000Z',
  outdated: false,
}

const onWriteGuide = vi.fn()
const onDeleted = vi.fn()

async function showResults(
  locale: 'en' | 'en-XA' = 'en',
  {
    chapters = CHAPTERS,
    guide = null,
    busy = false,
    reports = false,
  }: { chapters?: QuizChapterView[]; guide?: StudyGuideView | null; busy?: boolean; reports?: boolean } = {},
) {
  client.listQuizResults.mockResolvedValue({ state: 'ready', chapters, guide })
  await mountAt(
    VIEW.canonicalPath,
    takingReports(
      <ToastProvider>
        <QuizResults
          book="essays"
          position={positionOf(VIEW)}
          enabled
          reloadKey={0}
          busy={busy}
          onFollowUp={vi.fn()}
          onWriteGuide={onWriteGuide}
          onDeleted={onDeleted}
        />
      </ToastProvider>,
      reports,
    ),
    { locale },
  )
  await expect.element(page.getByTestId('ask-quiz-results')).toBeVisible()
}

const guideBox = page.getByTestId('ask-guide')
const openGuide = () => guideBox.getByText(/^Study guide/).click()
const status = page.getByTestId('ask-quiz-results-status')

/** The accent the reader's own page sets from its settings; without it a button in it has no colour to check. */
beforeEach(() => {
  document.documentElement.style.setProperty('--r-accent', 'var(--r-accent-default)')
  return () => document.documentElement.style.removeProperty('--r-accent')
})

beforeEach(() => {
  onWriteGuide.mockReset()
  onDeleted.mockReset()
  client.deleteStudyGuide.mockReset().mockResolvedValue({ ok: true, value: { deleted: 1 } })
})

describe('the study guide', () => {
  it('can be written once something was missed up to the reader’s page', async () => {
    await showResults()
    await expect.element(guideBox).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Write a study guide' }).click()
    expect(onWriteGuide).toHaveBeenCalledTimes(1)
  })

  it('can’t be written while Ask is busy', async () => {
    await showResults('en', { busy: true })
    await expect.element(page.getByTestId('ask-guide-write')).toBeDisabled()
  })

  it('isn’t offered with nothing missed', async () => {
    await showResults('en', { chapters: CHAPTERS.slice(1) })
    await expect.element(page.getByTestId('ask-guide-write')).not.toBeInTheDocument()
  })

  it('is shown folded, with the place it goes up to and its date, then its text with links to pages', async () => {
    await showResults('en', { guide: GUIDE })
    const heading = guideBox.getByText(/^Study guide/)
    await expect.element(heading).toHaveTextContent('Study guide, up to p. 41, 14 Dec 2026')
    await expect.element(guideBox.getByTestId('ask-guide-text')).not.toBeVisible()
    await openGuide()
    await expect.element(guideBox.getByText('Ŕēàđ àĝàĩñ.')).toBeVisible()
    await expect.element(guideBox.getByRole('link', { name: 'Source: Çĥ. 1' })).toBeVisible()
    await expect.element(guideBox.getByTestId('ask-guide-outdated')).not.toBeInTheDocument()
    await expectNoAxeViolations()
  })

  it('says when quizzes were finished since, and can be written again', async () => {
    await showResults('en', { guide: { ...GUIDE, outdated: true } })
    await openGuide()
    await expect.element(guideBox.getByText('New quiz results since this was written.')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Write a study guide' })).not.toBeInTheDocument()
    await guideBox.getByRole('button', { name: 'Write it again' }).click()
    expect(onWriteGuide).toHaveBeenCalledTimes(1)
  })

  it('is shown without its place when a re-import took the page away, and without any results', async () => {
    await showResults('en', { chapters: [], guide: { ...GUIDE, label: null } })
    await expect.element(guideBox.getByText(/^Study guide/)).toHaveTextContent('Study guide, 14 Dec 2026')
    await expect.element(page.getByTestId('ask-guide-write')).not.toBeInTheDocument()
  })

  it('is copied as plain text, without its markers', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await showResults('en', { guide: GUIDE })
    await openGuide()
    await guideBox.getByRole('button', { name: 'Copy' }).click()
    expect(write).toHaveBeenCalledWith('Ŕēàđ àĝàĩñ.\n\nŢĥē Ƀàĺĺ\n\nŜĥē śţàýś ĥōmē.')
    await expect.element(page.getByTestId('toast')).toHaveTextContent('Study guide copied')
    write.mockRejectedValue(new Error('denied'))
    await guideBox.getByRole('button', { name: 'Copy' }).click()
    await expect.element(page.getByTestId('toast').getByText('Couldn’t copy the study guide')).toBeVisible()
  })

  it('can be reported, without its markers', async () => {
    await showResults('en', { guide: GUIDE, reports: true })
    await openGuide()
    expect(await reportSentBy(guideBox.getByTestId('ai-report'))).toEqual({
      surface: 'guide',
      reason: 'other',
      answer: 'Ŕēàđ àĝàĩñ.\n\n**Ţĥē Ƀàĺĺ**\n\nŜĥē śţàýś ĥōmē.',
    })
  })

  it('is deleted after asking, leaving the results', async () => {
    await showResults('en', { guide: GUIDE })
    await openGuide()
    await guideBox.getByRole('button', { name: 'Delete guide' }).click()
    await expect.element(guideBox.getByText('Delete this study guide? Your quiz results stay.')).toBeVisible()
    await expect.element(guideBox.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await expectNoAxeViolations()
    await guideBox.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.element(guideBox).not.toBeInTheDocument()
    expect(client.deleteStudyGuide).toHaveBeenCalledWith('essays')
    await expect.element(status).toHaveTextContent('Study guide deleted.')
    await expect.element(page.getByTestId('ask-quiz-result').first()).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Write a study guide' })).toBeVisible()
    expect(onDeleted).toHaveBeenCalledTimes(1)
  })

  it('stays when it can’t be deleted, and says so', async () => {
    client.deleteStudyGuide.mockResolvedValue({ ok: false, problem: 'failed' })
    await showResults('en', { guide: GUIDE })
    await openGuide()
    await guideBox.getByRole('button', { name: 'Delete guide' }).click()
    await guideBox.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.element(status).toHaveTextContent('Couldn’t delete your study guide. Try again.')
    /** In sight too, as nothing else on screen says so. */
    expect(status.element().clientHeight).toBeGreaterThan(10)
    await expect.element(guideBox.getByRole('button', { name: 'Delete guide' })).toHaveFocus()
  })
})

/** Every state of the quiz results: the list, the confirm step, and the line after a delete that worked or didn't. */
const QUIZ_STATES: [string, (locale: 'en' | 'en-XA') => Promise<void>][] = [
  ['the list', (locale) => showResults(locale)],
  [
    'an outdated study guide, open',
    async (locale) => {
      await showResults(locale, { guide: { ...GUIDE, outdated: true } })
      guideBox.element().querySelector('summary')?.click()
      await expect.element(page.getByTestId('ask-guide-text')).toBeVisible()
    },
  ],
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
