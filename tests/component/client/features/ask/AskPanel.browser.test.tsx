import { useState } from 'react'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { AskPanel } from '~/client/features/ask/AskPanel'
import { type AskPlace, askPlaceOf } from '~/client/features/ask/ask-place'
import { failureMessage, PROBLEM_MESSAGES } from '~/client/features/ask/ask-problems'
import { HISTORY_OFFER_KEY } from '~/client/features/ask/history'
import { PROMPTS_HINT } from '~/client/features/ask/prompts'
import { QUIZ_QUESTION, REMIND, TUTOR_QUESTION } from '~/client/features/ask/suggestions'
import { clearUnsavedThreads, loadThread, threadKey } from '~/client/features/ask/thread-store'
import { useAsk } from '~/client/features/ask/use-ask'
import type { AskVoice } from '~/client/features/ask-voice/use-ask-voice'
import type { AskSetup } from '~/server/ask/setup'
import { type AskEvent, citationMarker, type QuizQuestion } from '~/shared/ask/events'
import type { Thread } from '~/shared/ask/thread'
import { buildReaderView, positionOf } from '~/shared/content/reader-view'
import { aiModelName } from '~/shared/lib/ai-models'
import { isObject as isRecord } from '~/shared/lib/json-shape'
import '~/client/styles/app.css'
import { chapterFixture, metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { reportSentBy, takingReports } from '../../../../support/client/ai-reports'
import { json } from '../../../../support/client/answers'
import { CLAUDE_SETUP, voiceAt } from '../../../../support/client/ask-voice'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, testI18n, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

/** Which model and key the reader has, as the server function reports it. The panel asks for it when it opens. */
const setupMock = vi.hoisted(() => ({ getAskSetup: vi.fn<() => Promise<AskSetup>>() }))

vi.mock('~/server/account-functions', () => ({ getAskSetup: setupMock.getAskSetup, getSpeechVoices: vi.fn() }))
/** Saving an answer to the book's journal, #91's one call, answered as each test sets it. */
const journalMock = vi.hoisted(() => ({
  addJournalEntry: vi.fn<typeof import('~/client/features/book-journal/journal-client')['addJournalEntry']>(),
}))
vi.mock('~/client/features/book-journal/journal-client', () => ({ addJournalEntry: journalMock.addJournalEntry }))
/** The quiz results endpoint, answered as each test sets it: no results, and every save kept, unless it says. */
const quizMock = vi.hoisted(() => ({
  listQuizResults: vi.fn<typeof import('~/client/features/quizzes/quiz-results-client')['listQuizResults']>(),
  saveQuizResult: vi.fn<typeof import('~/client/features/quizzes/quiz-results-client')['saveQuizResult']>(),
  deleteQuizResults: vi.fn<typeof import('~/client/features/quizzes/quiz-results-client')['deleteQuizResults']>(),
  deleteStudyGuide: vi.fn<typeof import('~/client/features/quizzes/quiz-results-client')['deleteStudyGuide']>(),
  markAnswer: vi.fn<typeof import('~/client/features/quizzes/quiz-results-client')['markAnswer']>(),
}))
vi.mock('~/client/features/quizzes/quiz-results-client', () => quizMock)

/** The prompts menu reaches the player through its menu styles, and the player loads read-aloud's server functions. */
vi.mock('~/server/functions', () => ({ getSpeechChapter: vi.fn() }))

const builtView = buildReaderView({ meta: metaFor('essays'), catalog: fixtureCatalog }, chapterFixture, 'history', '2')
if (!builtView) throw new Error('The essays fixture has no page 2 of History')
const VIEW = builtView
const ASK_URL = `/read/${VIEW.book.slug}/ask`

const GPT: AskSetup = {
  ...CLAUDE_SETUP,
  keys: { anthropic: false, openai: true, gemini: false, compatible: false },
  model: 'gpt-6.2-astra',
  provider: 'openai',
}
const ENDPOINT: AskSetup = {
  ...CLAUDE_SETUP,
  keys: { anthropic: false, openai: false, gemini: false, compatible: true },
  model: 'compatible',
  endpointModel: 'llama3.3',
  provider: 'compatible',
}

/** English as the panel shows it, to find a problem's sentence by its message. */
const english = testI18n('en')

const CITATION = { pageHref: '/read/essays/history/1', label: 'Ch. 1 · p. 1', citedText: 'h1' }

function Harness({
  signedIn,
  initialQuote,
  onClose,
  width,
  active = true,
  title = 'Ask this book',
  voice,
}: {
  signedIn: boolean
  initialQuote: string | null
  onClose: () => void
  /** The panel's width in pixels, as the reader's sidebar sets it; the page's width when left out. */
  width?: number
  /** Whether the panel is open; the reader keeps its sidebar's panel mounted while closed. */
  active?: boolean
  /** The sidebar's name and heading, which the reader gives the panel. */
  title?: string
  /** Asking by voice, standing still; the panel has none when left out. */
  voice?: AskVoice
}) {
  const ask = useAsk(VIEW.book.slug, positionOf(VIEW), { signedIn, active })
  const [quote, setQuote] = useState(initialQuote)
  return (
    <ToastProvider>
      <aside aria-label={title} style={width ? { width } : undefined}>
        <AskPanel
          place={askPlaceOf(VIEW)}
          signedIn={signedIn}
          ask={ask}
          voice={voice}
          heading={<h2>{title}</h2>}
          onClose={onClose}
          currentHref={VIEW.canonicalPath}
          quote={quote}
          onClearQuote={() => setQuote(null)}
        />
      </aside>
    </ToastProvider>
  )
}

const panel = page.getByRole('complementary', { name: 'Ask this book' })
const questionBox = panel.getByRole('textbox', { name: 'Your question about this book' })
const sendButton = panel.getByRole('button', { name: 'Send question' })
const stopButton = panel.getByRole('button', { name: 'Stop the answer' })
const thread = panel.getByRole('list', { name: 'Questions and answers' })
/** A failed answer's turn. Its message is plain text inside, found with `alert.getByText`. */
const alert = panel.getByRole('alert')
/** The panel's own live region; the toast's sits outside the panel. */
const status = panel.getByRole('status')

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  const forget = () => {
    localStorage.removeItem(threadKey(VIEW.book.slug))
    localStorage.removeItem(HISTORY_OFFER_KEY)
    clearUnsavedThreads(localStorage)
  }
  forget()
  setupMock.getAskSetup.mockResolvedValue(CLAUDE_SETUP)
  quizMock.listQuizResults.mockReset().mockResolvedValue({ state: 'ready', chapters: [], guide: null })
  quizMock.saveQuizResult
    .mockReset()
    .mockImplementation(async (_book, result) => ({ ok: true, value: { id: result.id } }))
  quizMock.deleteQuizResults.mockReset().mockResolvedValue({ ok: true, value: { deleted: 0 } })
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No answer was set up for this request'))
  return forget
})

async function openPanel({
  signedIn = true,
  quote = null,
  setup,
  width,
  voice,
}: {
  signedIn?: boolean
  quote?: string | null
  setup?: AskSetup
  width?: number
  voice?: AskVoice
} = {}) {
  if (setup) setupMock.getAskSetup.mockResolvedValue(setup)
  const onClose = vi.fn()
  await mountAt(
    VIEW.canonicalPath,
    takingReports(<Harness signedIn={signedIn} initialQuote={quote} onClose={onClose} width={width} voice={voice} />),
    {
      viewer: signedIn ? { username: 'reader' } : null,
    },
  )
  await expect.element(panel).toBeVisible()
  return onClose
}

/** Waits for the setup to arrive, which the model's name under the heading shows. */
async function openReadyPanel(
  options: { quote?: string | null; setup?: AskSetup; width?: number; voice?: AskVoice } = {},
) {
  const ready = options.setup ?? CLAUDE_SETUP
  if (!ready.signedIn) throw new Error('A ready panel needs a signed-in setup')
  const onClose = await openPanel(options)
  const modelName = ready.endpointModel ? `Your endpoint: ${ready.endpointModel}` : aiModelName(ready.model)
  await expect.element(panel.getByRole('link', { name: modelName })).toBeVisible()
  return onClose
}

const encoder = new TextEncoder()

/**
 * Answers the next question with a stream the test writes to, one JSON event per line as /read/:slug/ask sends them.
 * Hanging up (Stop) errors the stream, as the browser does when a fetch is aborted.
 */
function streamNextAnswer() {
  const writer: { controller: ReadableStreamDefaultController<Uint8Array> | null } = { controller: null }
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      writer.controller = controller
    },
  })
  fetchSpy.mockImplementationOnce(async (_input, init) => {
    init?.signal?.addEventListener('abort', () => writer.controller?.error(new DOMException('Aborted', 'AbortError')))
    return new Response(body, { headers: { 'content-type': 'application/x-ndjson' } })
  })
  return {
    send: (...events: AskEvent[]) => {
      for (const event of events) writer.controller?.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
    },
    end: () => writer.controller?.close(),
  }
}

/** The body of the nth question sent to the ask route, parsed. */
function sentQuestion(n = 0): unknown {
  const asks = fetchSpy.mock.calls.filter(([input]) => input === ASK_URL)
  const body = asks[n]?.[1]?.body
  return typeof body === 'string' ? JSON.parse(body) : null
}

async function askByTyping(question: string) {
  await questionBox.fill(question)
  await userEvent.keyboard('{Enter}')
}

describe('AskPanel', () => {
  it('has no accessibility problems empty', async () => {
    await openReadyPanel()
    await expectNoAxeViolations()
  })

  it('has no accessibility problems with an answer and its sources', async () => {
    await openReadyPanel()
    const stream = streamNextAnswer()
    await askByTyping('Why does history matter?')
    stream.send({ type: 'text', text: 'Every mind is one mind.' }, { type: 'citation', ...CITATION })
    stream.send({ type: 'done', stop: 'end_turn' })
    await expect.element(thread.getByRole('link', { name: 'Source: Ch. 1 · p. 1' })).toBeVisible()
    await expect.element(thread.getByRole('button', { name: 'Copy' })).toBeVisible()
    await expectNoAxeViolations()
  })

  it('has no accessibility problems with a source’s preview open', async () => {
    await openReadyPanel()
    const stream = streamNextAnswer()
    await askByTyping('Why does history matter?')
    stream.send({ type: 'text', text: 'Every mind is one mind.' }, { type: 'citation', ...CITATION })
    stream.send({ type: 'done', stop: 'end_turn' })
    await thread.getByRole('link', { name: 'Source: Ch. 1 · p. 1' }).hover()
    const preview = page.getByTestId('ask-citation-preview')
    await expect.element(preview).toBeVisible()
    /** The preview fades in from transparent, and axe would read its colours part-way through the fade. */
    await expect.poll(() => getComputedStyle(preview.element()).opacity).toBe('1')
    await expectNoAxeViolations(document.body)
  })

  it('streams the answer in as it comes, with its source, and keeps it in the thread', async () => {
    await openReadyPanel()
    const stream = streamNextAnswer()
    await expect.element(questionBox).toHaveAccessibleDescription(/sent to Anthropic with your API key/)
    await askByTyping('Why does history matter?')

    await expect.element(thread.getByText('You asked: Why does history matter?')).toBeVisible()
    /** The waiting line is plain text in the thread; the live region says the same to a screen reader. */
    await expect.element(thread.getByText('Reading the book…')).toBeVisible()
    await expect.element(status).toHaveTextContent('Reading the book…')
    await expect.element(stopButton).toBeVisible()
    await expect.element(sendButton).not.toBeInTheDocument()
    await expect.element(questionBox).toHaveValue('')
    expect(sentQuestion()).toMatchObject({
      question: 'Why does history matter?',
      quote: null,
      wholeBook: false,
      history: [],
      position: positionOf(VIEW),
    })
    expect(fetchSpy).toHaveBeenCalledWith(ASK_URL, expect.objectContaining({ method: 'POST' }))

    stream.send({ type: 'text', text: 'Every mind is one ' })
    /** The answer so far is plain text in the thread. */
    await expect.element(thread.getByText('Every mind is one')).toBeVisible()
    await expect.element(status).toHaveTextContent('')
    stream.send({ type: 'text', text: 'mind, the essay says.' }, { type: 'citation', ...CITATION })
    /** The source chip follows the words in the same paragraph. */
    await expect.element(thread.getByText('Every mind is one mind, the essay says.', { exact: false })).toBeVisible()
    const source = thread.getByRole('link', { name: 'Source: Ch. 1 · p. 1' })
    await expect.element(source).toHaveAttribute('href', CITATION.pageHref)
    await expect.element(stopButton).toBeVisible()

    stream.send({ type: 'done', stop: 'end_turn' })
    await expect.element(sendButton).toBeVisible()
    await expect.element(thread.getByRole('button', { name: 'Copy' })).toBeVisible()
    await expect.element(panel.getByRole('button', { name: 'Clear' })).toBeVisible()
    await expect.element(panel.getByRole('group', { name: 'Quick questions' })).toBeVisible()
    const saved: unknown = JSON.parse(localStorage.getItem(threadKey(VIEW.book.slug)) ?? 'null')
    expect(saved).toMatchObject({
      turns: [
        { role: 'user', text: 'Why does history matter?' },
        { role: 'assistant', text: expect.stringContaining('Every mind is one mind'), citations: [CITATION] },
      ],
    })
  })

  it('sends the earlier turns with a follow-up question', async () => {
    await openReadyPanel()
    const first = streamNextAnswer()
    await askByTyping('Who wrote this?')
    first.send({ type: 'text', text: 'Emerson.' }, { type: 'done', stop: 'end_turn' })
    await expect.element(thread.getByText('Emerson.')).toBeVisible()

    const second = streamNextAnswer()
    await askByTyping('When?')
    expect(sentQuestion(1)).toMatchObject({
      question: 'When?',
      history: [
        { role: 'user', text: 'Who wrote this?' },
        { role: 'assistant', text: 'Emerson.' },
      ],
    })
    second.send({ type: 'text', text: 'In 1841.' }, { type: 'done', stop: 'end_turn' })
    await expect.element(thread.getByText('In 1841.')).toBeVisible()
  })

  it('stops an answer part way and keeps what came, marked Stopped', async () => {
    await openReadyPanel()
    const stream = streamNextAnswer()
    await askByTyping('Tell me everything')
    stream.send({ type: 'text', text: 'It begins with' })
    await expect.element(thread.getByText('It begins with')).toBeVisible()

    await stopButton.click()
    /** The badge is plain text beside the kept answer. */
    await expect.element(thread.getByText('Stopped')).toBeVisible()
    await expect.element(thread.getByText('It begins with')).toBeVisible()
    await expect.element(sendButton).toBeVisible()
    await expect.element(alert).not.toBeInTheDocument()
  })

  it('copies an answer as plain text and says so', async () => {
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await openReadyPanel()
    const stream = streamNextAnswer()
    await askByTyping('Quote it')
    stream.send(
      { type: 'text', text: 'It says **this**.' },
      { type: 'citation', ...CITATION },
      { type: 'done', stop: 'end_turn' },
    )
    await thread.getByRole('button', { name: 'Copy' }).click()
    /** The citation's marker goes; the answer's own markdown stays. */
    expect(write).toHaveBeenCalledWith('It says **this**.')
    const toast = page.getByTestId('toast')
    await expect.element(toast).toHaveRole('status')
    await expect.element(toast).toHaveTextContent('Answer copied')

    write.mockRejectedValue(new Error('denied'))
    await thread.getByRole('button', { name: 'Copy' }).click()
    await expect.element(toast).toHaveTextContent('Couldn’t copy the answer')
  })

  it('reports an answer without its source marks', async () => {
    await openReadyPanel()
    const stream = streamNextAnswer()
    await askByTyping('Why does history matter?')
    stream.send({ type: 'text', text: 'Every mind is one mind.' }, { type: 'citation', ...CITATION })
    expect(thread.getByRole('button', { name: 'Report' }).query()).toBeNull()
    stream.send({ type: 'done', stop: 'end_turn' })
    expect(await reportSentBy(thread.getByTestId('ai-report'))).toEqual({
      surface: 'ask',
      reason: 'other',
      answer: 'Every mind is one mind.',
    })
  })

  it('reports a set of flashcards', async () => {
    const source = { position: positionOf(VIEW), label: 'Ch. 1 · p. 2' }
    const cards = [{ front: 'Who?', back: `Everyone.${citationMarker(0)}`, citations: [CITATION], source }]
    const saved: Thread = {
      v: 1,
      wholeBook: false,
      turns: [
        { role: 'user', text: 'Make flashcards', citations: [], at: 1 },
        {
          role: 'assistant',
          text: 'Flashcards',
          citations: [],
          at: 2,
          study: { kind: 'cards', span: 'chapter', cards },
        },
      ],
    }
    localStorage.setItem(threadKey(VIEW.book.slug), JSON.stringify(saved))
    await openReadyPanel()
    expect(await reportSentBy(thread.getByTestId('ai-report'))).toEqual({
      surface: 'cards',
      reason: 'other',
      answer: 'Flashcards from this chapter so far:\n\n1. Who?\nEveryone.',
    })
  })

  it('clears the thread back to the suggestions, and forgets it', async () => {
    await openReadyPanel()
    const stream = streamNextAnswer()
    await askByTyping('A question')
    stream.send({ type: 'text', text: 'An answer.' }, { type: 'done', stop: 'end_turn' })
    await expect.element(thread.getByText('An answer.')).toBeVisible()

    await panel.getByRole('button', { name: 'Clear' }).click()
    await expect.element(thread).not.toBeInTheDocument()
    await expect.element(panel.getByRole('button', { name: 'Summarise this chapter so far' })).toBeVisible()
    await expect.element(panel.getByRole('button', { name: 'Clear' })).not.toBeInTheDocument()
    expect(localStorage.getItem(threadKey(VIEW.book.slug))).toBeNull()
  })

  it('shows the thread saved on this device when it opens', async () => {
    localStorage.setItem(
      threadKey(VIEW.book.slug),
      JSON.stringify({
        v: 1,
        wholeBook: true,
        turns: [
          { role: 'user', text: 'What came before?', citations: [], at: 1 },
          { role: 'assistant', text: '', citations: [], at: 2, stopped: true },
        ],
      }),
    )
    await openReadyPanel()
    await expect.element(thread.getByText('You asked: What came before?')).toBeVisible()
    /** A stopped answer with no words is only its badge, in plain text. */
    await expect.element(thread.getByText('Stopped')).toBeVisible()
    await expect.element(thread.getByRole('button', { name: 'Copy' })).not.toBeInTheDocument()
    await expect.element(panel.getByRole('switch', { name: 'Use the whole book' })).toBeChecked()
  })

  describe('empty thread', () => {
    it('offers suggestions, a link to make prompts, and the model in use', async () => {
      await openReadyPanel()
      const model = panel.getByRole('link', { name: 'Claude Opus 5.5' })
      await expect.element(model).toHaveAttribute('href', '/account/api-keys#model')
      await expect.element(thread).not.toBeInTheDocument()
      /** The intro and the scope line are plain text. */
      await expect.element(panel.getByText('Answers link to the pages they use.', { exact: false })).toBeVisible()
      await expect.element(panel.getByText('Using pages up to Ch. 1 · p. 2')).toBeVisible()
      for (const name of [
        'Summarise this chapter so far',
        'Quiz me on this chapter so far',
        'Make flashcards from this chapter so far',
        'Remind me what the book has said about …',
      ])
        await expect.element(panel.getByRole('button', { name })).toBeEnabled()
      /** The essays' first chapter has no earlier chapter to recap. */
      await expect.element(panel.getByRole('button', { name: 'Recap the book so far' })).not.toBeInTheDocument()
      /** The hint is plain text before its link. */
      await expect.element(panel.getByText(english._(PROMPTS_HINT), { exact: false })).toBeVisible()
      await expect
        .element(panel.getByRole('link', { name: 'Your prompts' }))
        .toHaveAttribute('href', '/account/prompts')
      await expect.element(sendButton).toBeDisabled()
      await expect.element(panel.getByRole('button', { name: 'Clear' })).not.toBeInTheDocument()
    })

    it('asks a suggestion as it is, with its action', async () => {
      await openReadyPanel()
      const stream = streamNextAnswer()
      await panel.getByRole('button', { name: 'Summarise this chapter so far' }).click()
      await expect.element(thread.getByText('You asked: Summarise this chapter so far.')).toBeVisible()
      expect(sentQuestion()).toMatchObject({ question: 'Summarise this chapter so far.', action: 'summary' })
      stream.send({ type: 'text', text: 'It is about history.' }, { type: 'done', stop: 'end_turn' })
      await expect.element(thread.getByText('It is about history.')).toBeVisible()
    })

    it('makes a quiz from the suggestion, and marks the choice picked', async () => {
      const question: QuizQuestion = {
        question: 'What is history, the essay says?',
        choices: ['A list of kings', 'One mind', 'A war', 'A map'],
        answer: 1,
        why: 'The essay says all minds are one.',
        citations: [CITATION],
        source: { position: positionOf(VIEW), label: 'Ch. 1 · p. 2' },
      }
      await openReadyPanel()
      const stream = streamNextAnswer()
      await panel.getByRole('button', { name: 'Quiz me on this chapter so far' }).click()
      await expect.element(thread.getByText('Writing your quiz…')).toBeVisible()
      await expect.element(status).toHaveTextContent('Writing your quiz…')
      expect(sentQuestion()).toMatchObject({ action: 'quiz' })

      stream.send({ type: 'quiz', span: 'chapter', questions: [question] }, { type: 'done', stop: 'end_turn' })
      const quizQuestion = thread.getByRole('group', { name: '1. What is history, the essay says?' })
      await expect.element(quizQuestion).toBeVisible()
      await quizQuestion.getByRole('button', { name: /One mind/ }).click()
      /** The verdict is plain text under the question. */
      await expect.element(quizQuestion.getByText('Right.')).toBeVisible()
      await expect.element(quizQuestion.getByRole('button', { name: /One mind/ })).toBeDisabled()
      /** The score line is plain text under the quiz. */
      await expect.element(thread.getByText('You got 1 of 1 right.')).toBeVisible()
      await expect.element(thread.getByText('Saved to your quiz results.')).toBeVisible()
      expect(quizMock.saveQuizResult).toHaveBeenCalledTimes(1)
      expect(quizMock.saveQuizResult).toHaveBeenCalledWith(
        VIEW.book.slug,
        expect.objectContaining({ upTo: positionOf(VIEW), span: 'chapter', followUpOf: null }),
      )
    })

    it('says a quiz that never came failed', async () => {
      await openReadyPanel()
      const stream = streamNextAnswer()
      await panel.getByRole('button', { name: 'Make flashcards from this chapter so far' }).click()
      await expect.element(thread.getByText('Writing your flashcards…')).toBeVisible()
      stream.send({ type: 'done', stop: 'end_turn' })
      await expect.element(alert.getByText(english._(PROBLEM_MESSAGES.failed))).toBeVisible()
      await expect.element(alert.getByRole('button', { name: 'Retry' })).toBeVisible()
    })

    it('offers quizzes and flashcards with a GPT model, and names OpenAI', async () => {
      await openReadyPanel({ setup: GPT })
      for (const name of ['Quiz me on this chapter so far', 'Make flashcards from this chapter so far'])
        await expect.element(panel.getByRole('button', { name, exact: true })).toBeEnabled()
      await expect.element(panel.getByText(/need a Claude model/)).not.toBeInTheDocument()
      await expect.element(panel.getByRole('button', { name: 'Summarise this chapter so far' })).toBeEnabled()
      await expect
        .element(panel.getByText('Answers link to the pages they use.', { exact: false }))
        .not.toBeInTheDocument()
      await expect.element(questionBox).toHaveAccessibleDescription(/sent to OpenAI with your API key/)
    })
  })

  describe('tutor mode', () => {
    const tutor = panel.getByRole('switch', { name: 'Tutor mode' })
    const scope = panel.getByTestId('ask-scope')
    /** Turns a switch with Space, as the whole-book test does: without the app's styles a switch has no width to click. */
    async function turn(control: typeof tutor) {
      control.element().focus()
      await userEvent.keyboard(' ')
    }

    it('is off at first, beside the whole-book switch', async () => {
      await openReadyPanel()
      await expect.element(tutor).not.toBeChecked()
      await expect.element(scope).toHaveTextContent('Using pages up to Ch. 1 · p. 2')
      await expect.element(questionBox).toHaveAttribute('placeholder', 'Ask a question about the book')
      await expect
        .element(panel.getByRole('button', { name: 'Tutor me on this chapter so far' }))
        .not.toBeInTheDocument()
    })

    it('says so in the scope line, asks for an answer in the box, and offers a tutor question first', async () => {
      await openReadyPanel()
      await turn(tutor)
      await expect.element(tutor).toBeChecked()
      await expect
        .element(scope)
        .toHaveTextContent('Using pages up to Ch. 1 · p. 2. Tutor mode: Ask answers with questions.')
      await expect.element(questionBox).toHaveAttribute('placeholder', 'Ask, or answer the tutor')
      const suggestions = panel.getByTestId('ask-suggestion')
      await expect.element(suggestions.first()).toHaveTextContent('Tutor me on this chapter so far')
      await turn(panel.getByRole('switch', { name: 'Use the whole book' }))
      await expect
        .element(scope)
        .toHaveTextContent('Using the whole book (may include spoilers). Tutor mode: Ask answers with questions.')
      await expectNoAxeViolations()
    })

    it('asks the tutor suggestion as a plain question with tutor: true, and a button without it', async () => {
      await openReadyPanel()
      await turn(tutor)
      const first = streamNextAnswer()
      await panel.getByRole('button', { name: 'Tutor me on this chapter so far' }).click()
      expect(sentQuestion()).toMatchObject({ question: english._(TUTOR_QUESTION), tutor: true })
      expect(sentQuestion()).not.toHaveProperty('action')
      first.send({ type: 'text', text: 'What does the essay say history is for?' }, { type: 'done', stop: 'end_turn' })
      await expect.element(thread.getByText('What does the essay say history is for?')).toBeVisible()

      const second = streamNextAnswer()
      await panel.getByRole('button', { name: 'Quiz me' }).click()
      expect(sentQuestion(1)).toMatchObject({ action: 'quiz' })
      expect(sentQuestion(1)).not.toHaveProperty('tutor')
      second.end()
    })

    it('is saved with the conversation, and stays on after Clear', async () => {
      await openReadyPanel()
      await turn(tutor)
      const stream = streamNextAnswer()
      await askByTyping('What is history?')
      expect(sentQuestion()).toMatchObject({ tutor: true })
      stream.send({ type: 'text', text: 'What do you think?' }, { type: 'done', stop: 'end_turn' })
      await expect.element(thread.getByText('What do you think?')).toBeVisible()
      expect(loadThread(localStorage, VIEW.book.slug).tutor).toBe(true)

      await panel.getByRole('button', { name: 'Clear' }).click()
      await expect.element(tutor).toBeChecked()
      await expect.element(panel.getByRole('button', { name: 'Tutor me on this chapter so far' })).toBeVisible()
    })

    it('leaves the scope text the panel’s width, with both switches on a row below it, in the desktop sidebar', async () => {
      await page.viewport(1024, 800)
      await openReadyPanel({ width: 380 })
      await turn(tutor)
      await turn(panel.getByRole('switch', { name: 'Use the whole book' }))
      await expect.element(tutor).toBeChecked()
      const text = scope.element().getBoundingClientRect()
      const panelBox = panel.element().getBoundingClientRect()
      expect(text.width).toBeGreaterThan(panelBox.width * 0.8)
      for (const control of [tutor, panel.getByRole('switch', { name: 'Use the whole book' })]) {
        const box = control.element().getBoundingClientRect()
        expect(box.width).toBeGreaterThan(0)
        expect(box.top).toBeGreaterThanOrEqual(text.bottom)
      }
      await expect.element(panel.getByText('Tutor mode', { exact: true })).toBeVisible()
    })

    it('reads tutor mode from the conversation saved on this device', async () => {
      localStorage.setItem(
        threadKey(VIEW.book.slug),
        JSON.stringify({ v: 1, wholeBook: false, tutor: true, turns: [] }),
      )
      await openReadyPanel()
      await expect.element(tutor).toBeChecked()
      await expect
        .element(scope)
        .toHaveTextContent('Using pages up to Ch. 1 · p. 2. Tutor mode: Ask answers with questions.')
    })
  })

  describe('on the reader’s own endpoint', () => {
    it('names the endpoint’s model, and says the question goes to the endpoint, with no key', async () => {
      await openReadyPanel({ setup: ENDPOINT })
      await expect.element(panel.getByTestId('ask-model')).toHaveTextContent('Your endpoint: llama3.3')
      await expect
        .element(questionBox)
        .toHaveAccessibleDescription('Your question and the book’s text are sent to your endpoint.')
    })

    it('says when Folio couldn’t reach the endpoint', async () => {
      await openReadyPanel({ setup: ENDPOINT })
      const stream = streamNextAnswer()
      await askByTyping('Why?')
      stream.send({ type: 'error', code: 'unreachable' })
      await expect.element(alert.getByText(english._(PROBLEM_MESSAGES.unreachable))).toBeVisible()
    })
  })

  describe('blocked', () => {
    it('asks a signed-out reader to sign in, and returns them here after', async () => {
      await openPanel({ signedIn: false })
      /** The reason is plain text above the link. */
      await expect.element(panel.getByText(english._(PROBLEM_MESSAGES.signed_out))).toBeVisible()
      const signIn = panel.getByRole('link', { name: 'Sign in' })
      await expect.element(signIn).toHaveAttribute('href', `/login?next=${encodeURIComponent(VIEW.canonicalPath)}`)
      await expect.element(questionBox).not.toBeInTheDocument()
      await expect.element(panel.getByRole('button', { name: 'Close Ask this book' })).toBeVisible()
      expect(setupMock.getAskSetup).not.toHaveBeenCalled()
    })

    it('treats a setup that failed to load as signed out', async () => {
      setupMock.getAskSetup.mockRejectedValue(new Error('offline'))
      await openPanel()
      await expect.element(panel.getByRole('link', { name: 'Sign in' })).toBeVisible()
      await expect.element(questionBox).not.toBeInTheDocument()
    })

    it('asks for an API key for the chosen model’s provider', async () => {
      await openPanel({ setup: { ...CLAUDE_SETUP, hasKey: false } })
      await expect.element(panel.getByText(english._(PROBLEM_MESSAGES.no_key))).toBeVisible()
      await expect
        .element(panel.getByRole('link', { name: 'Add an API key' }))
        .toHaveAttribute('href', '/account/api-keys')
      await expect.element(questionBox).not.toBeInTheDocument()
    })

    it('names OpenAI when a GPT model has no key', async () => {
      await openPanel({ setup: { ...GPT, hasKey: false } })
      await expect.element(panel.getByText('Add an OpenAI API key to ask questions with a GPT model.')).toBeVisible()
    })

    it('checks the setup again when the server says the key is gone, and asks for one', async () => {
      await openReadyPanel()
      setupMock.getAskSetup.mockResolvedValue({ ...CLAUDE_SETUP, hasKey: false })
      fetchSpy.mockResolvedValueOnce(json(400, { error: 'no_key' }))
      await askByTyping('Still there?')
      await expect.element(panel.getByRole('link', { name: 'Add an API key' })).toBeVisible()
      expect(setupMock.getAskSetup).toHaveBeenCalledTimes(2)
    })
  })

  describe('errors', () => {
    it('says the hourly limit is reached and when to try again, with no Retry', async () => {
      const retryAt = '2026-11-26T15:30:00.000Z'
      await openReadyPanel()
      fetchSpy.mockResolvedValueOnce(json(429, { error: 'limit', retryAt }))
      await askByTyping('One more')
      await expect.element(alert.getByText(english._(failureMessage('limit', retryAt)))).toBeVisible()
      await expect.element(alert.getByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
      await expect.element(sendButton).toBeVisible()
    })

    it('says the provider is busy, and Retry asks the same question again', async () => {
      await openReadyPanel()
      const busy = streamNextAnswer()
      await askByTyping('Are you there?')
      busy.send({ type: 'error', code: 'busy' })
      await expect.element(alert.getByText(english._(PROBLEM_MESSAGES.busy))).toBeVisible()

      const answer = streamNextAnswer()
      await alert.getByRole('button', { name: 'Retry' }).click()
      expect(sentQuestion(1)).toEqual(sentQuestion(0))
      answer.send({ type: 'text', text: 'Yes.' }, { type: 'done', stop: 'end_turn' })
      await expect.element(thread.getByText('Yes.')).toBeVisible()
      await expect.element(alert).not.toBeInTheDocument()
    })

    it('points to the API keys page when the key is rejected', async () => {
      await openReadyPanel()
      const stream = streamNextAnswer()
      await askByTyping('Hello?')
      stream.send({ type: 'error', code: 'key_rejected' })
      await expect.element(alert.getByText(english._(PROBLEM_MESSAGES.key_rejected))).toBeVisible()
      await expect.element(alert.getByRole('link', { name: 'API keys' })).toHaveAttribute('href', '/account/api-keys')
      await expect.element(alert.getByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    })

    it('says when the model refused to answer', async () => {
      await openReadyPanel()
      const stream = streamNextAnswer()
      await askByTyping('Something it won’t answer')
      stream.send({ type: 'done', stop: 'refusal' })
      await expect.element(alert.getByText(english._(PROBLEM_MESSAGES.refusal))).toBeVisible()
    })

    it('fails an answer whose stream ends early, or that never arrives', async () => {
      await openReadyPanel()
      const stream = streamNextAnswer()
      await askByTyping('Cut off')
      stream.send({ type: 'text', text: 'Half' })
      stream.end()
      await expect.element(alert.getByText(english._(PROBLEM_MESSAGES.failed))).toBeVisible()

      /** The stand-in server has no second answer set up, so the retry's request fails before it arrives. */
      await alert.getByRole('button', { name: 'Retry' }).click()
      await expect.poll(() => fetchSpy.mock.calls.filter(([input]) => input === ASK_URL)).toHaveLength(2)
      await expect.element(alert.getByText(english._(PROBLEM_MESSAGES.failed))).toBeVisible()
    })
  })

  describe('the question box', () => {
    it('sends nothing for an empty question, and Shift+Enter starts a new line', async () => {
      await openReadyPanel()
      await questionBox.fill('   ')
      await expect.element(sendButton).toBeDisabled()
      await userEvent.keyboard('{Enter}')
      expect(fetchSpy).not.toHaveBeenCalled()

      await questionBox.fill('First line')
      await userEvent.keyboard('{Shift>}{Enter}{/Shift}Second line')
      await expect.element(questionBox).toHaveValue('First line\nSecond line')
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('counts the characters as a long question nears the limit', async () => {
      await openReadyPanel()
      await questionBox.fill('a'.repeat(1_799))
      /** The count is plain text under the box, read out as it changes. */
      await expect.element(panel.getByText('1,799 / 2,000')).not.toBeInTheDocument()
      await questionBox.fill('a'.repeat(1_800))
      await expect.element(panel.getByText('1,800 / 2,000')).toBeVisible()
      await expect.element(questionBox).toHaveAttribute('maxlength', '2000')
    })

    it('asks about a quoted passage, which can be removed first', async () => {
      await openReadyPanel({ quote: 'To believe your own thought' })
      /** The quote is a blockquote, which has no accessible name. */
      await expect.element(panel.getByText('To believe your own thought')).toBeVisible()
      await panel.getByRole('button', { name: 'Remove the quoted passage' }).click()
      await expect.element(panel.getByText('To believe your own thought')).not.toBeInTheDocument()
    })

    it('sends the quote with the question, then lets it go', async () => {
      await openReadyPanel({ quote: 'To believe your own thought' })
      const stream = streamNextAnswer()
      await askByTyping('What does this mean?')
      expect(sentQuestion()).toMatchObject({ question: 'What does this mean?', quote: 'To believe your own thought' })
      await expect.element(panel.getByRole('button', { name: 'Remove the quoted passage' })).not.toBeInTheDocument()
      await expect
        .element(thread.getByText(/You asked: “To believe your own thought”\s+What does this mean\?/))
        .toBeVisible()
      stream.send({ type: 'text', text: 'Trust yourself.' }, { type: 'done', stop: 'end_turn' })
      await expect.element(thread.getByText('Trust yourself.')).toBeVisible()
    })
  })

  describe('keyboard', () => {
    it('sends with Enter, and Tab goes from the box to Send', async () => {
      await openReadyPanel()
      await questionBox.fill('Typed then tabbed')
      await userEvent.keyboard('{Tab}')
      await expect.element(sendButton).toHaveFocus()
      const stream = streamNextAnswer()
      await userEvent.keyboard('{Enter}')
      expect(sentQuestion()).toMatchObject({ question: 'Typed then tabbed' })
      await expect.element(stopButton).toBeVisible()
      stream.send({ type: 'text', text: 'Done.' }, { type: 'done', stop: 'end_turn' })
      await expect.element(thread.getByText('Done.')).toBeVisible()
    })

    it('reaches the box from the suggestions with Tab, and back with Shift+Tab', async () => {
      await openReadyPanel()
      panel.getByRole('link', { name: 'Your prompts' }).element().focus()
      await userEvent.keyboard('{Tab}')
      await expect.element(questionBox).toHaveFocus()
      await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
      await expect.element(panel.getByRole('link', { name: 'Your prompts' })).toHaveFocus()
    })

    it('starts a Remind me question in the box, focused with the caret at the end', async () => {
      await openReadyPanel()
      panel.getByRole('button', { name: 'Remind me what the book has said about …' }).element().focus()
      await userEvent.keyboard('{Enter}')
      await expect.element(questionBox).toHaveFocus()
      await expect.element(questionBox).toHaveValue(`${english._(REMIND)} `)
      await userEvent.keyboard('self-reliance')
      await expect.element(questionBox).toHaveValue(`${english._(REMIND)} self-reliance`)
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('switches to the whole book with Space, and asks about it', async () => {
      await openReadyPanel()
      const wholeBook = panel.getByRole('switch', { name: 'Use the whole book' })
      await expect.element(wholeBook).not.toBeChecked()
      wholeBook.element().focus()
      await userEvent.keyboard(' ')
      await expect.element(wholeBook).toBeChecked()
      await expect.element(panel.getByText('Using the whole book (may include spoilers)')).toBeVisible()
      await expect.element(panel.getByRole('button', { name: 'Summarise this chapter', exact: true })).toBeVisible()

      const stream = streamNextAnswer()
      await askByTyping('How does it end?')
      expect(sentQuestion()).toMatchObject({ wholeBook: true })
      stream.send({ type: 'done', stop: 'end_turn' })
      await expect.element(sendButton).toBeVisible()
    })

    it('closes with Enter on its Close button', async () => {
      const onClose = await openReadyPanel()
      panel.getByRole('button', { name: 'Close Ask this book' }).element().focus()
      await userEvent.keyboard('{Enter}')
      expect(onClose).toHaveBeenCalledOnce()
    })

    it('runs a saved prompt from its menu with the arrow keys, and Escape closes the menu', async () => {
      await openReadyPanel({
        setup: {
          ...CLAUDE_SETUP,
          prompts: [
            { id: 'plain', name: 'Explain like I’m new', appliesTo: 'pages' },
            { id: 'argument', name: 'Find the argument', appliesTo: 'pages' },
            { id: 'passage', name: 'Reword this passage', appliesTo: 'passage' },
          ],
        },
      })
      await expect.element(panel.getByText(english._(PROMPTS_HINT), { exact: false })).not.toBeInTheDocument()
      const trigger = panel.getByRole('button', { name: 'Your prompts' })
      const menu = page.getByRole('menu', { name: 'Your prompts' })

      trigger.element().focus()
      await userEvent.keyboard('{ArrowDown}')
      await expect.element(menu).toBeVisible()
      await expect.element(menu.getByRole('menuitem', { name: 'Reword this passage' })).not.toBeInTheDocument()
      await expect.element(menu.getByRole('menuitem', { name: 'Explain like I’m new' })).toHaveFocus()
      await userEvent.keyboard('{Escape}')
      await expect.element(menu).not.toBeInTheDocument()
      await expect.element(trigger).toHaveFocus()

      await userEvent.keyboard('{ArrowDown}')
      await expect.element(menu.getByRole('menuitem', { name: 'Explain like I’m new' })).toHaveFocus()
      await userEvent.keyboard('{ArrowDown}')
      await expect.element(menu.getByRole('menuitem', { name: 'Find the argument' })).toHaveFocus()
      const stream = streamNextAnswer()
      await userEvent.keyboard('{Enter}')
      await expect.element(menu).not.toBeInTheDocument()
      expect(sentQuestion()).toMatchObject({ question: 'Find the argument', prompt: 'argument' })
      stream.send({ type: 'text', text: 'The argument is…' }, { type: 'done', stop: 'end_turn' })
      await expect.element(thread.getByText('The argument is…')).toBeVisible()
    })

    it('has no accessibility problems with the prompts menu open', async () => {
      await openReadyPanel({
        setup: { ...CLAUDE_SETUP, prompts: [{ id: 'plain', name: 'Explain like I’m new', appliesTo: 'pages' }] },
      })
      await panel.getByRole('button', { name: 'Your prompts' }).click()
      const menu = page.getByRole('menu', { name: 'Your prompts' })
      await expect.element(menu).toBeVisible()
      /** The menu fades in from transparent, and axe reads no colours on an element that isn't shown yet. */
      await expect.poll(() => getComputedStyle(menu.element()).opacity).toBe('1')
      await expectNoAxeViolations(document.body)
    })
  })
})

describe('AskPanel conversations kept in the account', () => {
  const KEEPING: AskSetup = { ...CLAUDE_SETUP, keepAskHistory: true }
  const idOf = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const conversation = (question: string, answer: string): Thread => ({
    v: 1,
    wholeBook: false,
    turns: [
      { role: 'user', text: question, citations: [], at: 1 },
      { role: 'assistant', text: answer, citations: [], at: 2 },
    ],
  })

  /** The fake account: kept conversations by id, newest last, and every request to its two endpoints. */
  let kept: Map<string, { thread: Thread; title: string; updatedAt: string }>
  let requests: { url: string; body: Record<string, unknown> }[]

  /** Keeps a conversation of one question and its answer in the fake account, titled by its question. */
  function keep(n: number, question: string, answer: string, updatedAt: string) {
    kept.set(idOf(n), { thread: conversation(question, answer), title: question, updatedAt })
  }

  function account(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const url = String(input)
    const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
    requests.push({ url, body })
    if (url === '/account/ask-history') {
      const deleted = body.deleteKept ? kept.size : 0
      if (body.deleteKept) kept.clear()
      return Promise.resolve(json(200, { keep: body.keep, deleted }))
    }
    const id = String(body.id)
    if (body.action === 'list') {
      const threads = [...kept]
        .reverse()
        .map(([key, k]) => ({ id: key, title: k.title, turns: k.thread.turns.length, updatedAt: k.updatedAt }))
      return Promise.resolve(json(200, { keep: true, threads }))
    }
    if (body.action === 'open') {
      const found = kept.get(id)
      return Promise.resolve(
        found ? json(200, { id, thread: found.thread, updatedAt: found.updatedAt }) : json(404, { error: 'not_found' }),
      )
    }
    if (body.action === 'save') {
      const thread = body.thread as Thread
      kept.delete(id)
      kept.set(id, { thread, title: thread.turns[0]?.text ?? 'Conversation', updatedAt: '2026-12-08T12:00:00.000Z' })
      return Promise.resolve(json(200, { updatedAt: '2026-12-08T12:00:00.000Z' }))
    }
    return Promise.resolve(json(200, { deleted: kept.delete(id) ? 1 : 0 }))
  }

  const historyButton = panel.getByRole('button', { name: 'History' })
  const list = panel.getByRole('list', { name: 'Conversations about this book' })
  const keepSwitch = panel.getByRole('switch', { name: 'Keep conversations in your account' })
  const offer = panel.getByRole('region', { name: 'Keep your conversations in your account?' })
  const settingBodies = () => requests.filter((r) => r.url === '/account/ask-history').map((r) => r.body)

  beforeEach(() => {
    kept = new Map()
    requests = []
  })

  async function answerOnce() {
    const stream = streamNextAnswer()
    await askByTyping('Who wrote this?')
    stream.send({ type: 'text', text: 'Emerson did.' }, { type: 'done', stop: 'end_turn' })
    await expect.element(thread.getByText('Emerson did.')).toBeVisible()
  }

  describe('the offer', () => {
    it('shows after a first answer with keeping off, not before, and not again after Not now', async () => {
      await openReadyPanel()
      await expect.element(offer).not.toBeInTheDocument()
      await answerOnce()
      await expect.element(offer).toBeVisible()
      await expect
        .poll(() => offer.query()?.textContent)
        .toMatch(/questions and the answers, in your account.*Until then, they stay in this browser\./)
      await expectNoAxeViolations()
      fetchSpy.mockImplementation(account)
      await offer.getByRole('button', { name: 'Not now' }).click()
      await expect.element(offer).not.toBeInTheDocument()
      await expect.element(questionBox).toHaveFocus()
      expect(localStorage.getItem(HISTORY_OFFER_KEY)).toBe('dismissed')
      expect(requests).toEqual([])
    })

    it('stays away once dismissed in this browser, and the switch is still in History', async () => {
      localStorage.setItem(HISTORY_OFFER_KEY, 'dismissed')
      await openReadyPanel()
      await answerOnce()
      await expect.element(thread.getByText('Emerson did.')).toBeVisible()
      await expect.element(offer).not.toBeInTheDocument()
      await historyButton.click()
      await expect.element(keepSwitch).not.toBeChecked()
    })

    it('turns keeping on from its switch, brings the conversation in and says so', async () => {
      await openReadyPanel()
      await answerOnce()
      fetchSpy.mockImplementation(account)
      await offer.getByRole('switch', { name: 'Keep conversations in your account' }).click()
      const done = panel.getByText('Your conversations are now kept in your account.')
      await expect.element(done).toBeVisible()
      /** Said by a live region that was already on the page, so screen readers announce it. */
      expect(done.element().closest('[aria-live="polite"]')).not.toBeNull()
      await expect.element(questionBox).toHaveFocus()
      expect(settingBodies()).toEqual([{ keep: true }])
      await vi.waitFor(() => expect(kept.size).toBe(1))
      expect([...kept.values()][0]?.thread.turns[1]?.text).toBe('Emerson did.')
      expect(localStorage.getItem(HISTORY_OFFER_KEY)).toBe('dismissed')
      await expect.element(panel.getByRole('button', { name: 'New' })).toBeVisible()
    })
  })

  describe('History', () => {
    it('with keeping off shows only the switch, saying conversations stay in this browser', async () => {
      fetchSpy.mockImplementation(account)
      await openReadyPanel()
      await historyButton.click()
      await expect.element(panel.getByText('Your conversations are kept in this browser only.')).toBeVisible()
      await expect.element(keepSwitch).not.toBeChecked()
      await expect.element(list).not.toBeInTheDocument()
      await expectNoAxeViolations()
      expect(requests).toEqual([])
    })

    it('says it is loading until the setup says whether keeping is on', async () => {
      let answer: (setup: AskSetup) => void = () => {}
      setupMock.getAskSetup.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
      fetchSpy.mockImplementation(account)
      await openPanel()
      await historyButton.click()
      await expect.element(panel.getByText('Loading your conversations…')).toBeVisible()
      await expect.element(keepSwitch).toBeDisabled()
      await expect.element(panel.getByText('Your conversations are kept in this browser only.')).not.toBeInTheDocument()
      answer(KEEPING)
      await expect.element(panel.getByText('Your conversations about this book will appear here.')).toBeVisible()
      await expect.element(keepSwitch).toBeChecked()
    })

    it('isn’t offered signed out', async () => {
      await openPanel({ signedIn: false })
      await expect.element(panel.getByTestId('ask-blocked')).toBeVisible()
      await expect.element(historyButton).not.toBeInTheDocument()
    })

    it('lists this book’s conversations newest first, marks the open one, and opens another', async () => {
      keep(1, 'Older?', 'Old answer.', '2026-11-12T12:00:00.000Z')
      keep(2, 'Newer?', 'New answer.', '2026-12-01T12:00:00.000Z')
      fetchSpy.mockImplementation(account)
      await openReadyPanel({ setup: KEEPING })
      await expect.element(thread.getByText('New answer.')).toBeVisible()
      await expect.element(panel.getByRole('button', { name: 'Clear' })).not.toBeInTheDocument()

      await historyButton.click()
      await expect.element(list).toBeVisible()
      const rows = list.getByRole('listitem')
      await expect.poll(() => rows.nth(0).query()?.textContent).toMatch(/Newer\?.*1 Dec · 2 messages.*Open now/)
      await expect.poll(() => rows.nth(1).query()?.textContent).toMatch(/Older\?.*12 Nov · 2 messages/)
      await expect.poll(() => rows.nth(1).query()?.textContent).not.toMatch(/Open now/)
      await expect.element(panel.getByText('Folio keeps your latest 50 conversations for each book.')).toBeVisible()
      await expect.element(keepSwitch).toBeChecked()
      await expectNoAxeViolations()

      await rows
        .nth(1)
        .getByRole('button', { name: /^Older\?/ })
        .click()
      await expect.element(list).not.toBeInTheDocument()
      await expect.element(thread.getByText('Old answer.')).toBeVisible()
    })

    it('starts a new conversation with New, keeping the last one in the list', async () => {
      keep(1, 'First?', 'One.', '2026-12-01T12:00:00.000Z')
      fetchSpy.mockImplementation(account)
      await openReadyPanel({ setup: KEEPING })
      await expect.element(thread.getByText('One.')).toBeVisible()
      await panel.getByRole('button', { name: 'New' }).click()
      await expect.element(thread).not.toBeInTheDocument()
      await expect.element(panel.getByRole('button', { name: 'Summarise this chapter so far' })).toBeVisible()
      await historyButton.click()
      await expect.poll(() => list.getByRole('listitem').query()?.textContent).toMatch(/First\?/)
      await expect.poll(() => list.getByRole('listitem').query()?.textContent).not.toMatch(/Open now/)
    })

    it('says so when there are no conversations yet, and closes with Escape', async () => {
      fetchSpy.mockImplementation(account)
      await openReadyPanel({ setup: KEEPING })
      await historyButton.click()
      await expect.element(panel.getByText('Your conversations about this book will appear here.')).toBeVisible()
      await userEvent.keyboard('{Escape}')
      await expect
        .element(panel.getByText('Your conversations about this book will appear here.'))
        .not.toBeInTheDocument()
      await expect.element(questionBox).toBeVisible()
      await expect.element(historyButton).toHaveFocus()
    })

    it('deletes a conversation only after the reader confirms', async () => {
      keep(1, 'Gone?', 'Soon.', '2026-11-12T12:00:00.000Z')
      keep(2, 'Open?', 'Here.', '2026-12-01T12:00:00.000Z')
      fetchSpy.mockImplementation(account)
      await openReadyPanel({ setup: KEEPING })
      await historyButton.click()
      const row = list.getByRole('listitem').nth(1)
      await row.getByRole('button', { name: 'Delete “Gone?”' }).click()
      const confirm = row.getByRole('group', { name: 'Delete this conversation? This can’t be undone.' })
      await expect.element(confirm.getByRole('button', { name: 'Cancel' })).toHaveFocus()
      await row.getByRole('button', { name: 'Cancel' }).click()
      expect(kept.has(idOf(1))).toBe(true)
      await row.getByRole('button', { name: 'Delete “Gone?”' }).click()
      await row.getByRole('button', { name: 'Delete', exact: true }).click()
      await expect.poll(() => list.getByRole('listitem').query()?.textContent).toMatch(/Open\?/)
      expect(kept.has(idOf(1))).toBe(false)
    })

    it('asks before turning keeping off, and Cancel keeps it on', async () => {
      fetchSpy.mockImplementation(account)
      await openReadyPanel({ setup: KEEPING })
      await historyButton.click()
      await keepSwitch.click()
      const turnOff = panel.getByRole('group', {
        name: 'Stop keeping conversations in your account? You can also delete the ones already kept.',
      })
      await expect.element(turnOff.getByRole('button', { name: 'Cancel' })).toHaveFocus()
      await panel.getByRole('button', { name: 'Cancel' }).click()
      await expect.element(keepSwitch).toBeChecked()
      expect(settingBodies()).toEqual([])
    })

    it('turns keeping off and keeps what was kept, going back to this browser with the open conversation', async () => {
      keep(1, 'Kept?', 'Yes.', '2026-12-01T12:00:00.000Z')
      fetchSpy.mockImplementation(account)
      await openReadyPanel({ setup: KEEPING })
      await expect.element(thread.getByText('Yes.')).toBeVisible()
      await historyButton.click()
      await keepSwitch.click()
      await panel.getByRole('button', { name: 'Turn off and keep them' }).click()
      await expect.element(panel.getByText('Your conversations are kept in this browser only.')).toBeVisible()
      expect(settingBodies()).toEqual([{ keep: false }])
      expect(kept.size).toBe(1)
      expect(loadThread(localStorage, VIEW.book.slug).turns[1]?.text).toBe('Yes.')
      await userEvent.keyboard('{Escape}')
      await expect.element(panel.getByRole('button', { name: 'Clear' })).toBeVisible()
    })

    it('turns keeping off and deletes what was kept', async () => {
      keep(1, 'Kept?', 'Yes.', '2026-12-01T12:00:00.000Z')
      fetchSpy.mockImplementation(account)
      await openReadyPanel({ setup: KEEPING })
      await historyButton.click()
      await keepSwitch.click()
      await panel.getByRole('button', { name: 'Turn off and delete them' }).click()
      await expect.element(panel.getByText('Your conversations are kept in this browser only.')).toBeVisible()
      expect(settingBodies()).toEqual([{ keep: false, deleteKept: true }])
      expect(kept.size).toBe(0)
    })
  })
})

describe('AskPanel saving an answer to the journal', () => {
  const saveButton = thread.getByRole('button', { name: 'Save to journal' })
  const toast = page.getByTestId('toast')
  const ENTRY = {
    id: 'e1',
    book: VIEW.book.slug,
    day: '2026-12-08',
    text: 'Emerson did.',
    source: 'ask' as const,
    question: 'Who wrote this?',
    createdAt: '2026-12-08T12:00:00.000Z',
    updatedAt: '2026-12-08T12:00:00.000Z',
  }

  async function answered() {
    await openReadyPanel({ quote: 'Every mind is one mind.' })
    const stream = streamNextAnswer()
    await askByTyping('Who wrote this?')
    stream.send({ type: 'text', text: 'Emerson did.' }, { type: 'done', stop: 'end_turn' })
    await expect.element(thread.getByText('Emerson did.')).toBeVisible()
  }

  it('saves the answer as plain text with its question, then says so', async () => {
    const { promise, resolve: finish } = Promise.withResolvers<{ ok: true; value: typeof ENTRY }>()
    journalMock.addJournalEntry.mockReturnValueOnce(promise)
    await answered()
    await saveButton.click()
    await expect.element(thread.getByRole('button', { name: 'Saving…' })).toBeDisabled()
    expect(journalMock.addJournalEntry).toHaveBeenCalledWith({
      book: VIEW.book.slug,
      text: 'Emerson did.',
      source: 'ask',
      question: 'Who wrote this?',
    })
    finish({ ok: true, value: ENTRY })
    await expect.element(thread.getByRole('button', { name: 'Saved to journal' })).toBeDisabled()
    await expect.element(toast).toHaveTextContent('Saved to journal')
  })

  it('says when the book’s journal or the whole journal is full', async () => {
    journalMock.addJournalEntry.mockResolvedValueOnce({ ok: false, problem: 'quota-book' })
    await answered()
    await saveButton.click()
    await expect.element(toast).toHaveTextContent('This book’s journal is full.')
    journalMock.addJournalEntry.mockResolvedValueOnce({ ok: false, problem: 'quota-user' })
    await saveButton.click()
    await expect.element(toast).toHaveTextContent('Your journal is full.')
  })

  it('says a save failed and leaves the button to try again', async () => {
    journalMock.addJournalEntry.mockResolvedValueOnce({ ok: false, problem: 'failed' })
    await answered()
    await saveButton.click()
    await expect.element(toast).toHaveTextContent('Couldn’t save to your journal.')
    await expect.element(saveButton).toBeEnabled()
    journalMock.addJournalEntry.mockResolvedValueOnce({ ok: true, value: ENTRY })
    await saveButton.click()
    await expect.element(thread.getByRole('button', { name: 'Saved to journal' })).toBeVisible()
  })

  it('isn’t offered on a quiz or flashcards turn, nor signed out', async () => {
    const source = { position: positionOf(VIEW), label: 'Ch. 2 · p. 2' }
    localStorage.setItem(
      threadKey(VIEW.book.slug),
      JSON.stringify({
        v: 1,
        wholeBook: false,
        turns: [
          { role: 'user', text: 'Quiz me', citations: [], at: 1 },
          {
            role: 'assistant',
            text: 'Quiz',
            citations: [],
            at: 2,
            study: {
              kind: 'quiz',
              span: 'chapter',
              questions: [
                {
                  question: 'Q?',
                  choices: ['a', 'b', 'c', 'd'],
                  answer: 0,
                  why: 'w',
                  citations: [],
                  source,
                  picked: null,
                },
              ],
            },
          },
          { role: 'user', text: 'Cards', citations: [], at: 3 },
          {
            role: 'assistant',
            text: 'Cards',
            citations: [],
            at: 4,
            study: { kind: 'cards', span: 'chapter', cards: [{ front: 'f', back: 'b', citations: [], source }] },
          },
        ],
      }),
    )
    await openReadyPanel()
    await expect.element(thread.getByRole('group', { name: '1. Q?' })).toBeVisible()
    await expect.element(saveButton).not.toBeInTheDocument()
  })

  it('isn’t offered signed out', async () => {
    await openPanel({ signedIn: false })
    await expect.element(panel.getByTestId('ask-blocked')).toBeVisible()
    await expect.element(panel.getByRole('button', { name: 'Save to journal' })).not.toBeInTheDocument()
  })
})

describe('Your quizzes in this book', () => {
  const chapter = (index: number, title: string, correct: number, attempts = 1) => ({
    chapterIndex: index,
    chapterTitle: title,
    attempts,
    latest: {
      id: `00000000-0000-4000-8000-00000000000${index}`,
      correct,
      total: 5,
      missed: 5 - correct,
      createdAt: '2026-12-08T10:00:00.000Z',
      label: `Ch. ${index + 1} · p. 1`,
    },
    canFollowUp: correct < 5,
  })
  const results = panel.getByRole('region', { name: 'Your quizzes in this book' })

  it('lists the latest score per chapter, the tries, and marks a chapter under 60%', async () => {
    quizMock.listQuizResults.mockResolvedValue({
      state: 'ready',
      guide: null,
      chapters: [chapter(0, 'History', 3, 2), chapter(2, 'Chapter 3', 2)],
    })
    await openReadyPanel()
    await expect.element(results).toBeVisible()
    expect(quizMock.listQuizResults).toHaveBeenCalledWith(VIEW.book.slug, positionOf(VIEW))
    const rows = results.getByTestId('ask-quiz-result')
    await expect
      .element(rows.nth(0))
      .toHaveTextContent('Chapter 1: History3 of 5 right · 2 triesQuiz me on what I missed')
    await expect
      .element(rows.nth(1))
      .toHaveTextContent('Chapter 32 of 5 rightWorth another lookQuiz me on what I missed')
    await expect.element(rows.nth(0).getByText('Worth another look')).not.toBeInTheDocument()
    await expectNoAxeViolations()
  })

  it('isn’t shown with no results', async () => {
    await openReadyPanel()
    await expect.element(panel.getByTestId('ask-intro')).toBeVisible()
    await expect.poll(() => quizMock.listQuizResults.mock.calls.length).toBe(1)
    await expect.element(results).not.toBeInTheDocument()
  })

  it('asks for no results signed out', async () => {
    quizMock.listQuizResults.mockResolvedValue({ state: 'ready', chapters: [chapter(0, 'History', 4)], guide: null })
    await openPanel({ signedIn: false })
    await expect.element(panel.getByTestId('ask-blocked')).toBeVisible()
    expect(quizMock.listQuizResults).not.toHaveBeenCalled()
  })

  it('asks for no results while the panel is closed, as the reader’s sidebar keeps it mounted', async () => {
    quizMock.listQuizResults.mockResolvedValue({ state: 'ready', chapters: [chapter(0, 'History', 4)], guide: null })
    await mountAt(VIEW.canonicalPath, <Harness signedIn initialQuote={null} onClose={vi.fn()} active={false} />, {
      viewer: { username: 'reader' },
    })
    await expect.element(panel.getByTestId('ask-intro')).toBeVisible()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(quizMock.listQuizResults).not.toHaveBeenCalled()
  })

  it('deletes the book’s results after asking first, and Cancel keeps them', async () => {
    quizMock.listQuizResults.mockResolvedValue({ state: 'ready', chapters: [chapter(0, 'History', 4)], guide: null })
    await openReadyPanel()
    const remove = results.getByRole('button', { name: 'Delete quiz results' })
    await remove.click()
    await expect
      .element(results.getByText('Delete your quiz results and study guide for this book? Your conversation stays.'))
      .toBeVisible()
    await expect.element(results.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await results.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(remove).toHaveFocus()
    expect(quizMock.deleteQuizResults).not.toHaveBeenCalled()

    quizMock.deleteQuizResults.mockResolvedValue({ ok: true, value: { deleted: 1 } })
    await remove.click()
    await results.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect.element(results).not.toBeInTheDocument()
    await expect.element(questionBox).toHaveFocus()
    expect(quizMock.deleteQuizResults).toHaveBeenCalledWith(VIEW.book.slug)
    await expect.element(panel.getByTestId('ask-quiz-results-status')).toHaveTextContent('Quiz results deleted.')
  })

  it('offers a quiz on what was missed on each row that can have one, and asks it with that result', async () => {
    quizMock.listQuizResults.mockResolvedValue({
      state: 'ready',
      guide: null,
      chapters: [chapter(0, 'History', 3), chapter(1, 'Self-Reliance', 5)],
    })
    await openReadyPanel()
    const rows = results.getByTestId('ask-quiz-result')
    await expect.element(rows.nth(1)).toBeVisible()
    await expect.element(rows.nth(1).getByRole('button', { name: /what I missed/ })).not.toBeInTheDocument()
    const stream = streamNextAnswer()
    await rows.nth(0).getByRole('button', { name: 'Quiz me on what I missed in Chapter 1: History' }).click()
    await expect.element(thread.getByText('You asked: Quiz me again on what I missed.')).toBeVisible()
    expect(sentQuestion()).toMatchObject({
      question: 'Quiz me again on what I missed.',
      action: 'quiz',
      followUp: chapter(0, 'History', 3).latest.id,
    })
    stream.end()
  })

  it('keeps the results when the delete fails, and says so', async () => {
    quizMock.listQuizResults.mockResolvedValue({ state: 'ready', chapters: [chapter(0, 'History', 4)], guide: null })
    quizMock.deleteQuizResults.mockResolvedValue({ ok: false, problem: 'failed' })
    await openReadyPanel()
    await results.getByRole('button', { name: 'Delete quiz results' }).click()
    await results.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect
      .element(panel.getByTestId('ask-quiz-results-status'))
      .toHaveTextContent('Couldn’t delete your quiz results. Try again.')
    await expect.element(results.getByTestId('ask-quiz-result')).toBeVisible()
    await expect.element(results.getByRole('button', { name: 'Delete quiz results' })).toHaveFocus()
  })
})

describe('Quiz me on what I missed, under a quiz', () => {
  const question = (n: number): QuizQuestion => ({
    question: `Question ${n}?`,
    choices: [`Right ${n}`, `Wrong ${n}a`, `Wrong ${n}b`, `Wrong ${n}c`],
    answer: 0,
    why: 'The essay says so.',
    citations: [CITATION],
    source: { position: positionOf(VIEW), label: 'Ch. 1 · p. 2' },
  })

  async function finishQuiz(picks: number[]) {
    await openReadyPanel()
    const stream = streamNextAnswer()
    await panel.getByRole('button', { name: 'Quiz me on this chapter so far' }).click()
    stream.send(
      { type: 'quiz', span: 'chapter', questions: picks.map((_, i) => question(i + 1)) },
      {
        type: 'done',
        stop: 'end_turn',
      },
    )
    for (const [i, choice] of picks.entries()) {
      const group = thread.getByRole('group', { name: `${i + 1}. Question ${i + 1}?` })
      await group.getByTestId('quiz-choice').nth(choice).click()
    }
  }

  it('is offered once a quiz with a mistake is saved, and asks on what was missed with its result', async () => {
    await finishQuiz([0, 2])
    await expect.element(thread.getByText('Saved to your quiz results.')).toBeVisible()
    const saved = quizMock.saveQuizResult.mock.calls[0]?.[1]
    const stream = streamNextAnswer()
    await thread.getByRole('button', { name: 'Quiz me on what I missed' }).click()
    await expect.element(thread.getByText('You asked: Quiz me again on what I missed.')).toBeVisible()
    expect(sentQuestion(1)).toMatchObject({ action: 'quiz', followUp: saved?.id })
    stream.end()
  })

  it('comes with a study guide, written up to the reader’s page, after which the list loads again', async () => {
    await finishQuiz([0, 2])
    const stream = streamNextAnswer()
    await panel.getByRole('switch', { name: 'Use the whole book' }).click()
    await thread.getByRole('button', { name: 'Write a study guide' }).click()
    await expect.element(thread.getByText('Writing your study guide…')).toBeVisible()
    await expect.element(thread.getByText('You asked: Write a study guide from what I missed.')).toBeVisible()
    expect(sentQuestion(1)).toMatchObject({ action: 'guide', wholeBook: false })
    stream.send({ type: 'text', text: 'Look at chapter one again.' }, { type: 'done', stop: 'end_turn' })
    await expect.element(thread.getByText('Look at chapter one again.')).toBeVisible()

    const guide = {
      text: 'Kept.',
      citations: [],
      label: 'p. 2',
      createdAt: '2026-12-16T10:00:00.000Z',
      outdated: false,
    }
    quizMock.listQuizResults.mockResolvedValue({ state: 'ready', chapters: [], guide })
    await panel.getByRole('button', { name: 'Clear' }).click()
    await expect.element(panel.getByTestId('ask-guide')).toBeVisible()
  })

  it('isn’t offered when every answer was right', async () => {
    await finishQuiz([0, 0])
    await expect.element(thread.getByTestId('quiz-guide')).not.toBeInTheDocument()
    await expect.element(thread.getByText('Saved to your quiz results.')).toBeVisible()
    await expect.element(thread.getByRole('button', { name: 'Quiz me on what I missed' })).not.toBeInTheDocument()
  })

  it('isn’t offered while the result isn’t saved', async () => {
    quizMock.saveQuizResult.mockResolvedValue({ ok: false, problem: 'failed' })
    await finishQuiz([2, 0])
    await expect.element(thread.getByText('You got 1 of 2 right.')).toBeVisible()
    await expect.poll(() => quizMock.saveQuizResult.mock.calls.length).toBeGreaterThan(0)
    await expect.element(thread.getByRole('button', { name: 'Quiz me on what I missed' })).not.toBeInTheDocument()
    await expect.element(thread.getByRole('button', { name: 'New quiz' })).toBeVisible()
  })
})

describe('the Ask panel’s text', () => {
  /**
   * The reader names the sidebar, not the panel, so the text tests give it an accented name: the pseudo-locale check
   * then meets only the panel's own words.
   */
  const SIDEBAR = 'Àśķ ţĥĩś ƀōōķ'
  const QUESTION = 'Ŵĥý đōēś ĥĩśţōŕý màţţēŕ?'
  const ANSWER = 'Ēvēŕý mĩñđ ĩś ōñē mĩñđ.'
  const KEEPING: AskSetup = { ...CLAUDE_SETUP, keepAskHistory: true }
  const PROMPTED: AskSetup = {
    ...CLAUDE_SETUP,
    prompts: [
      { id: 'plain', name: 'Ēxƥĺàĩñ ĺĩķē Ĩ’m ñēŵ', appliesTo: 'pages' },
      { id: 'passage', name: 'Ŕēŵōŕđ ţĥĩś ƥàśśàĝē', appliesTo: 'passage' },
    ],
  }
  const QUIZ: QuizQuestion[] = [
    {
      question: 'Ŵĥàţ ĩś ĥĩśţōŕý?',
      choices: ['Ķĩñĝś', 'Ōñē mĩñđ', 'À ŵàŕ', 'À màƥ'],
      answer: 1,
      why: 'Ţĥē ēśśàý śàýś śō.',
      citations: [CITATION],
      source: { position: positionOf(VIEW), label: 'Ĉĥ. 1 · ƥ. 2' },
    },
    {
      question: 'Ŵĥō ŵŕōţē ĩţ?',
      choices: ['Ēmēŕśōñ', 'Ţĥōŕēàū', 'Ƥōē', 'Ŵĥĩţmàñ'],
      answer: 0,
      why: 'Ĩţ ĩś śĩĝñēđ.',
      citations: [],
      source: { position: positionOf(VIEW), label: 'Ĉĥ. 1 · ƥ. 2' },
    },
  ]
  const RESULT = {
    chapterIndex: 0,
    chapterTitle: 'Ĥĩśţōŕý',
    attempts: 2,
    latest: {
      id: '00000000-0000-4000-8000-000000000001',
      correct: 2,
      total: 5,
      missed: 3,
      createdAt: '2026-12-08T10:00:00.000Z',
      label: 'Ĉĥ. 1 · ƥ. 1',
    },
    canFollowUp: true,
  }

  /** When asking works again after the hourly limit, which the panel writes as a time in the device's own zone. */
  const RETRY_AT = '2026-11-26T15:30:00.000Z'

  const textPanel = page.getByRole('complementary')

  /** Opens the panel in `locale` as `setup`'s reader, and waits for the setup to arrive. */
  async function openText(
    locale: TestLocale,
    {
      setup = CLAUDE_SETUP,
      signedIn = true,
      quote = null,
    }: { setup?: AskSetup; signedIn?: boolean; quote?: string | null },
  ) {
    setupMock.getAskSetup.mockResolvedValue(setup)
    await mountAt(
      VIEW.canonicalPath,
      <Harness signedIn={signedIn} initialQuote={quote} onClose={vi.fn()} title={SIDEBAR} />,
      { viewer: signedIn ? { username: 'ŕēàđēŕ' } : null, locale },
    )
    const settled = !setup.signedIn || !setup.hasKey ? 'ask-blocked' : 'ask-model'
    await expect.element(textPanel.getByTestId(settled)).toBeVisible()
  }

  /** The suggestion with `key`, such as `quiz`, as a locator to press. */
  function suggestion(key: string) {
    const found = document.querySelector(`[data-testid="ask-suggestion"][data-key="${key}"]`)
    if (!found) throw new Error(`No ${key} suggestion`)
    return page.elementLocator(found)
  }

  const typed = async (question: string) => {
    await textPanel.getByTestId('ask-question-input').fill(question)
    await userEvent.keyboard('{Enter}')
  }

  /** Asks a question and lets its answer come in full, with a source. */
  async function answered() {
    const stream = streamNextAnswer()
    await typed(QUESTION)
    stream.send({ type: 'text', text: ANSWER }, { type: 'citation', ...CITATION }, { type: 'done', stop: 'end_turn' })
    await expect.element(textPanel.getByTestId('ask-copy')).toBeVisible()
  }

  /** Asks for a quiz from the suggestions and lets it come; `picks` are the choices then made, question by question. */
  async function quiz(picks: number[]) {
    const stream = streamNextAnswer()
    await suggestion('quiz').click()
    stream.send({ type: 'quiz', span: 'two', questions: QUIZ }, { type: 'done', stop: 'end_turn' })
    await expect.element(textPanel.getByTestId('quiz-heading')).toBeVisible()
    for (const [i, choice] of picks.entries())
      await textPanel.getByTestId('quiz-question').nth(i).getByTestId('quiz-choice').nth(choice).click()
  }

  /** When the two kept conversations last changed. */
  const KEPT_DAYS = ['2026-12-08T12:00:00.000Z', '2026-12-01T12:00:00.000Z'] as const

  /** What /account/ask-threads and /account/ask-history answer, with two kept conversations. */
  function keptAccount(listed = true) {
    fetchSpy.mockImplementation(async (_input, init) => {
      const body: unknown = JSON.parse(String(init?.body ?? '{}'))
      const action = isRecord(body) ? body.action : undefined
      if (action === 'list') {
        if (!listed) return json(500, { error: 'failed' })
        return json(200, {
          keep: true,
          threads: [
            {
              id: '00000000-0000-4000-8000-000000000001',
              title: QUESTION,
              turns: 2,
              updatedAt: KEPT_DAYS[0],
            },
            {
              id: '00000000-0000-4000-8000-000000000002',
              title: 'Ŵĥō?',
              turns: 1,
              updatedAt: KEPT_DAYS[1],
            },
          ],
        })
      }
      if (action === 'save') return json(200, { updatedAt: '2026-12-08T12:00:00.000Z' })
      return json(200, { keep: false, deleted: 0 })
    })
  }

  const history = async () => {
    await textPanel.getByTestId('ask-history').click()
    await expect.element(textPanel.getByTestId('ask-history-view')).toBeVisible()
  }

  const STATES: [string, (locale: TestLocale) => Promise<void>][] = [
    ['empty, on Claude', (locale) => openText(locale, {})],
    ['empty, on a GPT model', (locale) => openText(locale, { setup: GPT })],
    ['empty, on the reader’s own endpoint', (locale) => openText(locale, { setup: ENDPOINT })],
    [
      'empty, with quiz results in this book',
      async (locale) => {
        quizMock.listQuizResults.mockResolvedValue({ state: 'ready', chapters: [RESULT], guide: null })
        await openText(locale, {})
        await expect.element(textPanel.getByTestId('ask-quiz-result')).toBeVisible()
      },
    ],
    [
      'the whole book, in tutor mode',
      async (locale) => {
        await openText(locale, {})
        await textPanel.getByTestId('ask-whole-book').click()
        await textPanel.getByTestId('ask-tutor').click()
        await expect.element(textPanel.getByTestId('ask-tutor')).toBeChecked()
      },
    ],
    [
      'a quoted passage and a long question',
      async (locale) => {
        await openText(locale, { setup: PROMPTED, quote: 'Ţĥēŕē ĩś ōñē mĩñđ ćōmmōñ ţō àĺĺ.' })
        await textPanel.getByTestId('ask-question-input').fill('ŵ'.repeat(1_900))
        await expect.element(textPanel.getByTestId('ask-count')).toBeVisible()
      },
    ],
    [
      'the prompts menu, open',
      async (locale) => {
        await openText(locale, { setup: PROMPTED })
        await textPanel.getByTestId('ask-prompts-menu').click()
        await expect.element(page.getByRole('menu')).toBeVisible()
      },
    ],
    ['signed out', (locale) => openText(locale, { setup: { signedIn: false }, signedIn: false })],
    ['no key', (locale) => openText(locale, { setup: { ...CLAUDE_SETUP, hasKey: false } })],
    ['no key, on a GPT model', (locale) => openText(locale, { setup: { ...GPT, hasKey: false } })],
    ['no endpoint', (locale) => openText(locale, { setup: { ...ENDPOINT, hasKey: false } })],
    [
      'waiting for an answer',
      async (locale) => {
        await openText(locale, {})
        streamNextAnswer()
        await typed(QUESTION)
        await expect.element(textPanel.getByTestId('ask-pending')).toBeVisible()
      },
    ],
    [
      'an answer with its source',
      async (locale) => {
        await openText(locale, {})
        await answered()
      },
    ],
    [
      'an answer, then the offer to keep conversations',
      async (locale) => {
        await openText(locale, { setup: { ...CLAUDE_SETUP, keepAskHistory: false } })
        await answered()
        await expect.element(textPanel.getByTestId('ask-history-offer')).toBeVisible()
      },
    ],
    [
      'an answer saved to the journal',
      async (locale) => {
        localStorage.setItem(HISTORY_OFFER_KEY, 'dismissed')
        journalMock.addJournalEntry.mockResolvedValue({ ok: true, value: { id: 'ĵ' } as never })
        await openText(locale, {})
        await answered()
        await textPanel.getByTestId('ask-save-journal').click()
        await expect.element(page.getByRole('status').last()).toBeVisible()
      },
    ],
    [
      'a stopped answer',
      async (locale) => {
        await openText(locale, {})
        const stream = streamNextAnswer()
        await typed(QUESTION)
        stream.send({ type: 'text', text: ANSWER })
        await expect.element(textPanel.getByText(ANSWER)).toBeVisible()
        await textPanel.getByTestId('ask-stop').click()
        await expect.element(textPanel.getByTestId('ask-stopped')).toBeVisible()
      },
    ],
    [
      'writing a quiz',
      async (locale) => {
        await openText(locale, {})
        streamNextAnswer()
        await suggestion('quiz').click()
        await expect.element(textPanel.getByTestId('ask-pending')).toBeVisible()
      },
    ],
    [
      'a quiz, half answered',
      async (locale) => {
        await openText(locale, {})
        await quiz([0])
      },
    ],
    [
      'a quiz, answered and saved',
      async (locale) => {
        await openText(locale, {})
        await quiz([0, 0])
        await expect.element(textPanel.getByTestId('quiz-follow-up')).toBeVisible()
      },
    ],
    [
      'flashcards, one saved',
      async (locale) => {
        await openText(locale, {})
        const stream = streamNextAnswer()
        await suggestion('flashcards').click()
        stream.send(
          {
            type: 'cards',
            span: 'chapter',
            cards: [
              {
                front: 'Ŵĥàţ ĩś ĥĩśţōŕý?',
                back: 'Ōñē mĩñđ.',
                citations: [],
                source: { position: positionOf(VIEW), label: 'Ĉĥ. 1 · ƥ. 2' },
              },
              {
                front: 'Ŵĥō ŵŕōţē ĩţ?',
                back: 'Ēmēŕśōñ.',
                citations: [],
                source: { position: positionOf(VIEW), label: 'Ĉĥ. 1 · ƥ. 2' },
              },
            ],
          },
          { type: 'done', stop: 'end_turn' },
        )
        fetchSpy.mockResolvedValueOnce(json(201, { card: { id: 'ćàŕđ' }, existed: false }))
        await textPanel.getByTestId('ask-save-card').first().click()
        await expect.element(textPanel.getByTestId('cards-review-link')).toBeVisible()
      },
    ],
    [
      'the hourly limit',
      async (locale) => {
        await openText(locale, {})
        fetchSpy.mockResolvedValueOnce(json(429, { error: 'limit', retryAt: RETRY_AT }))
        await typed(QUESTION)
        await expect.element(textPanel.getByTestId('ask-error')).toBeVisible()
      },
    ],
    [
      'the provider busy',
      async (locale) => {
        await openText(locale, { setup: GPT })
        const stream = streamNextAnswer()
        await typed(QUESTION)
        stream.send({ type: 'error', code: 'busy' })
        await expect.element(textPanel.getByTestId('ask-retry')).toBeVisible()
      },
    ],
    [
      'the key rejected',
      async (locale) => {
        await openText(locale, {})
        const stream = streamNextAnswer()
        await typed(QUESTION)
        stream.send({ type: 'error', code: 'key_rejected' })
        await expect.element(textPanel.getByTestId('ask-error-api-keys')).toBeVisible()
      },
    ],
    [
      'History, with keeping off',
      async (locale) => {
        await openText(locale, {})
        await history()
        await expect.element(textPanel.getByTestId('ask-history-browser-only')).toBeVisible()
      },
    ],
    [
      'History, with two conversations kept',
      async (locale) => {
        keptAccount()
        await openText(locale, { setup: KEEPING })
        await history()
        await expect.element(textPanel.getByTestId('ask-history-list')).toBeVisible()
      },
    ],
    [
      'History, asking before deleting a conversation',
      async (locale) => {
        keptAccount()
        await openText(locale, { setup: KEEPING })
        await history()
        await textPanel.getByTestId('ask-history-delete').first().click()
        await expect.element(textPanel.getByTestId('ask-history-delete-confirm')).toBeVisible()
      },
    ],
    [
      'History, asking before turning keeping off',
      async (locale) => {
        keptAccount()
        await openText(locale, { setup: KEEPING })
        await history()
        await expect.element(textPanel.getByTestId('ask-history-list')).toBeVisible()
        await textPanel.getByTestId('ask-history-keep').click()
        await expect.element(textPanel.getByTestId('ask-history-off')).toBeVisible()
      },
    ],
    [
      'History, when the list fails to load',
      async (locale) => {
        keptAccount(false)
        await openText(locale, { setup: KEEPING })
        await history()
        await expect.element(textPanel.getByRole('alert')).toBeVisible()
      },
    ],
  ]

  /**
   * The panel's text, with the time after the hourly limit written as its ISO timestamp: it's in the zone of whoever
   * renders it, which differs between machines.
   */
  function panelText(): string[] {
    const time = new Date(RETRY_AT).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    return visibleText(document.body).map((line) => line.replace(time, RETRY_AT))
  }

  it('sends a suggestion’s question in the page’s language, and still shows the quiz that comes back', async () => {
    await openText('en-XA', {})
    await quiz([])
    const sent = (sentQuestion() as { question: string; action: string }) ?? { question: '', action: '' }
    expect(sent.action).toBe('quiz')
    expect(sent.question).toBe(testI18n('en-XA')._(QUIZ_QUESTION))
    expect(untranslatedWords([sent.question])).toEqual([])
  })

  it.each(STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    await show('en')
    expect(panelText()).toMatchSnapshot()
  })

  /** Allowed: the names of Folio, the providers and their models. */
  const ALLOWED = ['Folio', 'Claude', 'Opus', 'Anthropic', 'OpenAI', 'GPT', 'Astra', 'llama']

  /**
   * The text in the pseudo-locale, with the time after the hourly limit and each kept conversation's day written as
   * their ISO timestamps: Intl writes them with words of its own, such as a month's name or AM, which the
   * pseudo-locale's catalogue doesn't accent.
   */
  function pseudoText(): string[] {
    const written: [string, string][] = [
      [new Date(RETRY_AT).toLocaleTimeString('en-XA', { hour: '2-digit', minute: '2-digit' }), RETRY_AT],
      ...KEPT_DAYS.map((day): [string, string] => [
        new Date(day).toLocaleDateString('en-XA', { day: 'numeric', month: 'short' }),
        day,
      ]),
    ]
    return visibleText(document.body).map((line) => written.reduce((text, [from, to]) => text.replace(from, to), line))
  }

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    await show('en-XA')
    expect(untranslatedWords(pseudoText(), ALLOWED)).toEqual([])
  })

  it('writes the time asking works again and the question’s length in the page’s locale', async () => {
    await openText('en-XA', {})
    await textPanel.getByTestId('ask-question-input').fill('ŵ'.repeat(1_900))
    const numbers = new Intl.NumberFormat('en-XA')
    await expect
      .element(textPanel.getByTestId('ask-count'))
      .toHaveTextContent(`${numbers.format(1_900)} / ${numbers.format(2_000)}`)
    fetchSpy.mockResolvedValueOnce(json(429, { error: 'limit', retryAt: RETRY_AT }))
    await typed(QUESTION)
    const time = new Date(RETRY_AT).toLocaleTimeString('en-XA', { hour: '2-digit', minute: '2-digit' })
    await expect.poll(() => textPanel.getByTestId('ask-error').element().textContent).toContain(time)
  })
})

const LISTENING_SCOPE = 'Using the book up to 12:34 in chapter 5'
const LISTENING: AskPlace = {
  kind: 'listening',
  book: VIEW.book.slug,
  chapterIndex: 4,
  page: 0,
  position: null,
  scope: LISTENING_SCOPE,
  hasCode: false,
}
const listeningSend = vi.fn<NonNullable<Parameters<typeof useAsk>[2]>['send'] & {}>()
const onCite = vi.fn<(href: string) => boolean>()
const onNavigate = vi.fn()

function Listening() {
  const ask = useAsk(VIEW.book.slug, null, { signedIn: true, active: true, send: listeningSend })
  return (
    <ToastProvider>
      <aside aria-label="Ask this book">
        <AskPanel
          place={LISTENING}
          signedIn
          ask={ask}
          heading={<h2>Ask this book</h2>}
          onClose={() => {}}
          onCite={onCite}
          onNavigate={onNavigate}
          currentHref="/"
        />
      </aside>
    </ToastProvider>
  )
}

describe('AskPanel for a listener', () => {
  async function listen(saved?: Thread) {
    if (saved) localStorage.setItem(threadKey(VIEW.book.slug), JSON.stringify(saved))
    if (!CLAUDE_SETUP.signedIn) throw new Error('The player’s panel needs a signed-in setup')
    const setup: AskSetup = {
      ...CLAUDE_SETUP,
      prompts: [{ id: '6f1c0000-0000-4000-8000-000000000000', name: 'In my words', appliesTo: 'pages' }],
    }
    setupMock.getAskSetup.mockResolvedValue(setup)
    listeningSend.mockReset().mockResolvedValue({ ok: false, problem: 'too_early' })
    onCite.mockReset()
    onNavigate.mockReset()
    const router = await mountAt('/account/books', <Listening />)
    await expect.element(panel.getByTestId('ask-model')).toBeVisible()
    return router
  }

  const answered = (text: string, over: object = {}): Thread => ({
    v: 1,
    wholeBook: false,
    turns: [
      { role: 'user', text: 'Who is that?', citations: [], at: 1 },
      { role: 'assistant', text, citations: [], at: 2, ...over },
    ],
  })

  it('says how far it draws on, and offers only what a listener can ask', async () => {
    await listen()
    await expect.element(panel.getByTestId('ask-scope')).toHaveTextContent(LISTENING_SCOPE)
    await expect
      .element(panel.getByTestId('ask-intro'))
      .toHaveTextContent('Ask about what you’ve heard. Answers link to the place they come from.')
    expect(
      panel
        .getByTestId('ask-suggestion')
        .elements()
        .map((chip) => chip.textContent),
    ).toEqual([
      'What was just said?',
      'Recap so far',
      'Summarise this chapter so far',
      'Remind me what the book has said about …',
    ])
    expect(panel.getByRole('switch').elements()).toEqual([])
    expect(panel.getByTestId('ask-prompts-menu').query()).toBeNull()
    expect(quizMock.listQuizResults).not.toHaveBeenCalled()
  })

  it('asks what was just said as its own request, and words a place too early', async () => {
    await listen()
    await panel.getByRole('button', { name: 'What was just said?' }).click()
    await vi.waitFor(() => expect(listeningSend).toHaveBeenCalledOnce())
    expect(listeningSend.mock.calls[0]?.[0]).toMatchObject({
      question: 'What was just said?',
      action: 'explain',
      quote: null,
    })
    await expect.element(alert.getByText(/^Listen a little further first/)).toBeVisible()
  })

  it('puts the start of a reminder in the box, from the quick questions too', async () => {
    await listen(answered('Marlow.'))
    await panel.getByRole('button', { name: 'Remind me what the book has said about …' }).click()
    await expect.element(questionBox).toHaveValue(`${english._(REMIND)} `)
    await expect.element(questionBox).toHaveFocus()
  })

  it('shows a quiz taken in the reader, without offering another', async () => {
    const question = {
      question: 'Where does it start?',
      choices: ['Here', 'There', 'Nowhere', 'Elsewhere'],
      answer: 0,
      why: 'It says so.',
      citations: [],
      source: { position: positionOf(VIEW), label: 'Ch. 1 · p. 2' },
      picked: 1,
    }
    await listen(answered('Quiz', { study: { kind: 'quiz', span: 'chapter', questions: [question] } }))
    await expect.element(panel.getByTestId('quiz-score')).toBeVisible()
    expect(panel.getByTestId('quiz-new').query()).toBeNull()
    expect(panel.getByTestId('quiz-follow-up').query()).toBeNull()
  })

  it('lets the player follow a citation, and opens its page when the player doesn’t', async () => {
    const heard = { pageHref: '/account/books/3f2b8c1e-5f0a-4b6e-9c7d-1a2b3c4d5e6f?listen=3&at=240' }
    const router = await listen(
      answered(`He said so.${citationMarker(0)}${citationMarker(1)}`, {
        citations: [{ ...heard, label: 'Ch. 3 · 4:00', citedText: 'x' }, CITATION],
      }),
    )
    onCite.mockImplementation((href) => href === heard.pageHref)
    await panel.getByRole('link', { name: 'Source: Ch. 3 · 4:00' }).click()
    expect(onCite).toHaveBeenCalledWith(heard.pageHref)
    expect(onNavigate).not.toHaveBeenCalled()
    expect(router.state.location.pathname).toBe('/account/books')
    await panel.getByRole('link', { name: 'Source: Ch. 1 · p. 1' }).click()
    expect(onNavigate).toHaveBeenCalledOnce()
    await expect.poll(() => router.state.location.pathname).toBe(CITATION.pageHref)
  })
})

describe('a spoken conversation in the panel', () => {
  it('leaves the waiting line out of the panel’s live region, as the conversation’s bar says it', async () => {
    await openReadyPanel({ voice: voiceAt({ phase: 'sending', talking: true }) })
    streamNextAnswer()
    await askByTyping('Why does history matter?')
    await expect.element(thread.getByText('Reading the book…')).toBeVisible()
    await expect.element(panel.getByTestId('ask-status')).toHaveTextContent('')
    await expect.element(panel.getByText('Thinking…')).toBeVisible()
  })

  it('ends when History takes the place of its controls', async () => {
    const reset = vi.fn()
    await openReadyPanel({ voice: voiceAt({ phase: 'speaking', talking: true }, { reset }) })
    await panel.getByRole('button', { name: 'History' }).click()
    expect(reset).toHaveBeenCalledOnce()
    await panel.getByRole('button', { name: 'History' }).click()
    expect(reset).toHaveBeenCalledOnce()
  })
})
