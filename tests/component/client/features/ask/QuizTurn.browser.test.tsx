import { useCallback, useRef, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { QuizTurn } from '~/client/features/ask/QuizTurn'
import { newQuiz, pick } from '~/client/features/ask/study'
import type { MarkResult } from '~/client/features/quizzes/quiz-results-client'
import { useQuizMarks } from '~/client/features/quizzes/use-quiz-marks'
import { type BlankQuestion, type ChoiceQuestion, citationMarker, type ShortQuestion } from '~/shared/ask/events'
import type { Thread, ThreadQuiz } from '~/shared/ask/thread'
import type { AiProvider } from '~/shared/lib/ai-models'
import '~/client/styles/app.css'
import { reportSentBy, takingReports } from '../../../../support/client/ai-reports'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

const client = vi.hoisted(() => ({
  markAnswer: vi.fn<typeof import('~/client/features/quizzes/quiz-results-client')['markAnswer']>(),
}))
vi.mock('~/client/features/quizzes/quiz-results-client', () => client)
vi.mock('~/server/functions', () => ({ getSpeechChapter: vi.fn() }))

const POSITION = { chapter: 'history', page: 1 }
const RESULT = '00000000-0000-4000-8000-000000000001'

/** The questions' own words are the book's, so accented: the pseudo-locale check then meets only the panel's. */
const common = {
  why: `Ţĥē ƥàĝē śàýś śō.${citationMarker(0)}`,
  citations: [{ pageHref: '/read/essays/history/1', label: 'Çĥ. 1', citedText: 'ĥ1' }],
  source: { position: POSITION, label: 'Çĥ. 1' },
}
const choice: ChoiceQuestion = { ...common, question: 'Ŵĥō?', choices: ['Ēmmà', 'Ĵàñē', 'Ļýđĩà', 'Ķĩţţý'], answer: 0 }
const blank: BlankQuestion = {
  ...common,
  kind: 'blank',
  question: 'Śĥē ĺĩvēś àţ ____ ţōđàý.',
  accepted: ['Ĥàŕţƒĩēĺđ', 'Ĥàŕţƒĩēĺđ Ĥōũśē'],
}
const short: ShortQuestion = {
  ...common,
  kind: 'short',
  question: 'Ŵĥý ĥēĺƥ ĥēŕ?',
  expected: 'Ţō ĩmƥŕōvē ĥēŕ.',
  points: ['Ĩmƥŕōvē ĥēŕ', 'Ƒĩñđ à ĥũśƀàñđ'],
}

const GROUP_BLANK = page.getByRole('group', { name: '1. Śĥē ĺĩvēś àţ blank ţōđàý.' })
const GROUP_SHORT = page.getByRole('group', { name: '1. Ŵĥý ĥēĺƥ ĥēŕ?' })
const status = page.getByTestId('quiz-status')

/** A quiz in a conversation of its own, with its written questions answered and marked as Ask marks them. */
function Harness({ quiz, provider }: { quiz: ThreadQuiz; provider: AiProvider }) {
  const [thread, setThread] = useState<Thread>({
    v: 1,
    wholeBook: false,
    turns: [{ role: 'assistant', text: 'Quiz', citations: [], at: 1, study: quiz }],
  })
  const live = useRef(thread)
  const current = useCallback(() => live.current, [])
  const store = useCallback((next: Thread) => {
    live.current = next
    setThread(next)
  }, [])
  const marks = useQuizMarks('essays', thread, current, store)
  const study = thread.turns[0]?.study as ThreadQuiz
  return (
    <ol>
      <QuizTurn
        study={study}
        bookSlug="essays"
        busy={false}
        marks={marks}
        provider={provider}
        onPick={(question, picked) =>
          store({ ...thread, turns: thread.turns.map((turn) => ({ ...turn, study: pick(study, question, picked) })) })
        }
      />
    </ol>
  )
}

const show = (
  quiz: ThreadQuiz,
  { provider = 'anthropic', locale }: { provider?: AiProvider; locale?: 'en' | 'en-XA' } = {},
) => mountAt('/read/essays/history', takingReports(<Harness quiz={quiz} provider={provider} />), { locale })

const quizOf = (...questions: (ChoiceQuestion | BlankQuestion | ShortQuestion)[]) =>
  newQuiz('chapter', questions, { upTo: POSITION, resultId: RESULT })

/** The next mark, answered when the test says. */
function nextMark() {
  let answer = (_result: MarkResult) => {}
  client.markAnswer.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answer = resolve
      }),
  )
  return (result: MarkResult) => answer(result)
}

beforeEach(() => {
  client.markAnswer.mockReset().mockResolvedValue({ ok: true, value: { right: true, feedback: 'Ŷēś.' } })
})

describe('a blank', () => {
  it('is answered and checked by keyboard, without a request, and says the verdict', async () => {
    await show(quizOf(blank))
    const input = GROUP_BLANK.getByRole('textbox', { name: 'Your answer' })
    await expect.element(GROUP_BLANK.getByRole('button', { name: 'Check' })).toBeDisabled()
    input.element().focus()
    await userEvent.keyboard('ĥàŕţƒĩēĺđ{Enter}')
    await expect.element(GROUP_BLANK.getByTestId('quiz-verdict')).toHaveTextContent('Right.')
    await expect.element(GROUP_BLANK.getByTestId('quiz-given')).toHaveTextContent('Your answerĥàŕţƒĩēĺđ')
    await expect
      .element(GROUP_BLANK.getByTestId('quiz-expected'))
      .toHaveTextContent('Accepted answersĤàŕţƒĩēĺđ, Ĥàŕţƒĩēĺđ Ĥōũśē')
    await expect.element(GROUP_BLANK.getByRole('link', { name: 'Source: Çĥ. 1' })).toBeVisible()
    await expect.element(status).toHaveTextContent('Right.')
    await expect.element(page.getByTestId('quiz-score')).toHaveTextContent('You got 1 of 1 right.')
    expect(client.markAnswer).not.toHaveBeenCalled()
    /** The box is gone, so focus is on the answer that took its place, not lost. */
    expect(GROUP_BLANK.element().contains(document.activeElement)).toBe(true)
  })

  it('can be given up with “I don’t know”, which is wrong and can’t be overruled', async () => {
    await show(quizOf(blank))
    await GROUP_BLANK.getByRole('button', { name: 'I don’t know' }).click()
    await expect
      .element(GROUP_BLANK.getByTestId('quiz-verdict'))
      .toHaveTextContent('Not quite. The answer is Ĥàŕţƒĩēĺđ.')
    await expect.element(GROUP_BLANK.getByTestId('quiz-overrule')).not.toBeInTheDocument()
    await expect.element(GROUP_BLANK.getByTestId('quiz-given')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('quiz-score')).toHaveTextContent('You got 0 of 1 right.')
  })

  it('can be overruled, and back', async () => {
    await show(quizOf(blank))
    await GROUP_BLANK.getByTestId('quiz-blank-input').fill('Ŕàñđàĺĺś')
    await GROUP_BLANK.getByRole('button', { name: 'Check' }).click()
    await expect
      .element(GROUP_BLANK.getByTestId('quiz-verdict'))
      .toHaveTextContent('Not quite. The answer is Ĥàŕţƒĩēĺđ.')
    await GROUP_BLANK.getByRole('button', { name: 'Count it as right' }).click()
    await expect.element(GROUP_BLANK.getByTestId('quiz-verdict')).toHaveTextContent('Right.')
    await expect.element(status).toHaveTextContent('Right.')
    await expect.element(page.getByTestId('quiz-score')).toHaveTextContent('You got 1 of 1 right.')
    await GROUP_BLANK.getByRole('button', { name: 'Count it as wrong' }).click()
    await expect
      .element(GROUP_BLANK.getByTestId('quiz-verdict'))
      .toHaveTextContent('Not quite. The answer is Ĥàŕţƒĩēĺđ.')
  })
})

describe('a short answer', () => {
  it('says who it is sent to, is marked by the model, and shows why', async () => {
    const answer = nextMark()
    await show(quizOf(short))
    const box = GROUP_SHORT.getByRole('textbox', { name: 'Your answer' })
    await expect.element(box).toHaveAccessibleDescription('Your answer is sent to Anthropic to be marked.')
    box.element().focus()
    await userEvent.keyboard('Ţō ĥēĺƥ{Tab}{Enter}')
    await expect.element(GROUP_SHORT.getByTestId('quiz-marking')).toHaveTextContent('Marking…')
    await expect.element(GROUP_SHORT.getByTestId('quiz-expected')).not.toBeInTheDocument()
    expect(client.markAnswer).toHaveBeenCalledWith(
      'essays',
      {
        question: short.question,
        expected: short.expected,
        points: short.points,
        position: POSITION,
        given: 'Ţō ĥēĺƥ',
      },
      expect.any(AbortSignal),
    )
    answer({ ok: true, value: { right: false, feedback: 'Śàý ĥōŵ.' } })
    await expect.element(GROUP_SHORT.getByTestId('quiz-verdict')).toHaveTextContent('Not quite.')
    await expect.element(GROUP_SHORT.getByTestId('quiz-feedback')).toHaveTextContent('Śàý ĥōŵ.')
    await expect
      .element(GROUP_SHORT.getByTestId('quiz-expected'))
      .toHaveTextContent('Expected answerŢō ĩmƥŕōvē ĥēŕ.Ĩmƥŕōvē ĥēŕƑĩñđ à ĥũśƀàñđ')
    await expect.element(status).toHaveTextContent('Not quite. Śàý ĥōŵ.')
    expect(GROUP_SHORT.element().contains(document.activeElement)).toBe(true)
    await expect.element(GROUP_SHORT.getByRole('button', { name: 'Save as flashcard' })).toBeVisible()
  })

  it.each([
    ['compatible', 'Your answer is sent to your endpoint to be marked.'],
    ['openai', 'Your answer is sent to OpenAI to be marked.'],
  ] as const)('names who it is sent to: %s', async (provider, text) => {
    await show(quizOf(short), { provider })
    await expect.element(GROUP_SHORT.getByText(text)).toBeVisible()
  })

  it('says why it couldn’t be marked, and is marked when tried again', async () => {
    const answer = nextMark()
    await show(quizOf(short))
    await GROUP_SHORT.getByTestId('quiz-short-input').fill('Ţō ĥēĺƥ')
    await GROUP_SHORT.getByRole('button', { name: 'Check' }).click()
    answer({ ok: false, problem: 'bad_format' })
    const problem = GROUP_SHORT.getByTestId('quiz-mark-problem')
    await expect.element(problem).toHaveTextContent('The marking didn’t come back in a form Folio can read.')
    await expect.element(status).toHaveTextContent('The marking didn’t come back in a form Folio can read.')
    await expect.element(GROUP_SHORT.getByTestId('quiz-expected')).toBeVisible()
    await expect.element(page.getByTestId('quiz-score')).not.toBeInTheDocument()

    const second = nextMark()
    await GROUP_SHORT.getByRole('button', { name: 'Try again' }).click()
    await expect.element(GROUP_SHORT.getByTestId('quiz-marking')).toBeVisible()
    expect(GROUP_SHORT.element().contains(document.activeElement)).toBe(true)
    second({ ok: true, value: { right: true, feedback: 'Ŷēś.' } })
    await expect.element(GROUP_SHORT.getByTestId('quiz-verdict')).toHaveTextContent('Right.')
    expect(client.markAnswer).toHaveBeenCalledTimes(2)
  })

  it('says Anthropic is busy, past the limit when to try again, and offline that it can’t be marked', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get')
    const problems: [MarkResult, boolean, RegExp][] = [
      [{ ok: false, problem: 'busy' }, true, /^Anthropic is busy\./],
      [{ ok: false, problem: 'limit', retryAt: '2026-12-16T10:05:00.000Z' }, true, /Try again at \d\d:\d\d\.$/],
      [{ ok: false, problem: 'failed' }, false, /^You’re offline, so your answer can’t be marked\.$/],
    ]
    await show(quizOf(short))
    await GROUP_SHORT.getByTestId('quiz-short-input').fill('Ţō ĥēĺƥ')
    for (const [i, [result, connected, text]] of problems.entries()) {
      online.mockReturnValue(connected)
      client.markAnswer.mockResolvedValueOnce(result)
      await GROUP_SHORT.getByRole('button', { name: i === 0 ? 'Check' : 'Try again' }).click()
      await expect
        .element(GROUP_SHORT.getByTestId('quiz-mark-problem'))
        .toSatisfy((element: Element) => text.test(element.textContent ?? ''))
    }
  })

  it('can be marked by the reader when the model couldn’t, as after a reload', async () => {
    const waiting = quizOf(short, short)
    waiting.questions = waiting.questions.map((question) => (question.kind ? { ...question, given: 'Ţō' } : question))
    await show(waiting)
    const [first, second] = [page.getByTestId('quiz-question').nth(0), page.getByTestId('quiz-question').nth(1)]
    await expect
      .element(first.getByTestId('quiz-mark-problem'))
      .toHaveTextContent('Your answer hasn’t been marked yet.')
    expect(client.markAnswer).not.toHaveBeenCalled()
    await first.getByRole('button', { name: 'I got it right' }).click()
    await expect.element(first.getByTestId('quiz-verdict')).toHaveTextContent('Right.')
    await second.getByRole('button', { name: 'I missed it' }).click()
    await expect.element(second.getByTestId('quiz-verdict')).toHaveTextContent('Not quite.')
    await expect.element(page.getByTestId('quiz-score')).toHaveTextContent('You got 1 of 2 right.')
  })
})

describe('a report of a quiz', () => {
  it('has the questions and what the model said of an answer, not the answer the reader gave', async () => {
    await show(quizOf(short))
    await GROUP_SHORT.getByRole('textbox', { name: 'Your answer' }).fill('My own words')
    await GROUP_SHORT.getByRole('button', { name: 'Check' }).click()
    await expect.element(GROUP_SHORT.getByTestId('quiz-verdict')).toBeVisible()
    const body = (await reportSentBy(page.getByTestId('ai-report'))) as { surface: string; answer: string }
    expect(body.surface).toBe('quiz')
    expect(body.answer).toContain(short.question)
    expect(body.answer).toContain('Marking of 1: Ŷēś.')
    expect(body.answer).not.toContain('My own words')
  })
})

describe('a mixed quiz', () => {
  const answered: ThreadQuiz = {
    ...quizOf(),
    questions: [
      { ...choice, picked: 1 },
      { ...blank, given: 'Ŕàñđàĺĺś', right: false, markedBy: 'match' as const, feedback: null },
      { ...short, given: 'Ţō ĥēĺƥ', right: true, markedBy: 'model' as const, feedback: 'Ŷēś.' },
    ],
  }
  const waiting: ThreadQuiz = {
    ...quizOf(),
    questions: [{ ...short, given: 'Ţō ĥēĺƥ', right: null, markedBy: null, feedback: null }],
  }
  const STATES: [string, ThreadQuiz][] = [
    ['nothing answered', quizOf(choice, blank, short)],
    ['each type marked', answered],
    ['a short answer not marked', waiting],
  ]

  it.each(STATES)('has no accessibility problems: %s', async (_state, quiz) => {
    await show(quiz)
    await expect.element(page.getByTestId('quiz-question').first()).toBeVisible()
    await expectNoAxeViolations()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, quiz) => {
    await show(quiz, { locale: 'en-XA' })
    await expect.element(page.getByTestId('quiz-question').first()).toBeVisible()
    expect(untranslatedWords(visibleText(document.body), ['Anthropic'])).toEqual([])
  })

  it('says the same verdict again for the next question', async () => {
    await show(quizOf(blank, blank))
    for (const n of [0, 1]) {
      const group = page.getByTestId('quiz-question').nth(n)
      const before = status.element().firstElementChild
      await group.getByTestId('quiz-blank-input').fill('Ĥàŕţƒĩēĺđ')
      await group.getByRole('button', { name: 'Check' }).click()
      await expect.element(status).toHaveTextContent('Right.')
      expect(status.element().firstElementChild).not.toBe(before)
    }
  })
})
