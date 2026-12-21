import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { AiReportsProvider, ReportAnswer } from '~/client/features/ai-reports/ReportAnswer'
import { REPORT_ANSWER_MAX } from '~/shared/ai-reports/contract'
import '~/client/styles/app.css'
import { answer, answering, sent } from '../../../../support/client/answers'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

const ANSWER = 'Ţĥē ḿōōñ ĩś ḿàđē ōƒ ćĥēēśē.'

const button = page.getByTestId('ai-report')
const dialog = page.getByRole('dialog')
const reason = (name: string) => dialog.getByRole('radio', { name })
const comment = dialog.getByRole('textbox', { name: 'Comment (optional)' })
const send = dialog.getByRole('button', { name: 'Send' })

function show({ on = true, text = ANSWER, locale }: { on?: boolean; text?: string; locale?: TestLocale } = {}) {
  mount(
    <ToastProvider>
      <AiReportsProvider value={on}>
        <p>{ANSWER}</p>
        <ReportAnswer surface="ask" text={text} />
      </AiReportsProvider>
    </ToastProvider>,
    { locale },
  )
}

/** An answer another takes the place of, as a study guide written again does. */
function Rewritten() {
  const [text, setText] = useState('First.')
  return (
    <AiReportsProvider value>
      <button type="button" onClick={() => setText('Second.')}>
        Write it again
      </button>
      <ReportAnswer surface="guide" text={text} />
    </AiReportsProvider>
  )
}

const onKey = vi.fn()
afterEach(() => window.removeEventListener('keydown', onKey))

describe('ReportAnswer', () => {
  it('shows nothing where reports can’t be sent', async () => {
    show({ on: false })
    await expect.element(page.getByText(ANSWER)).toBeVisible()
    expect(button.query()).toBeNull()
  })

  it('says what is sent, and what isn’t, before anything is', async () => {
    const fetch = answer(201, { sent: true })
    show()
    await button.click()
    await expect
      .element(
        dialog.getByText(
          'This sends the answer and your comment by email to the people who run this site. It doesn’t include your name, the book or your question.',
        ),
      )
      .toBeVisible()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('sends the reason, the answer and the comment, says so, and gives the button back its focus', async () => {
    const fetch = answer(201, { sent: true })
    show()
    await button.click()
    await reason('False or misleading').click()
    await comment.fill('It is rock.')
    await send.click()
    await expect.element(page.getByTestId('toast')).toHaveTextContent('Report sent. Thank you.')
    expect(sent(fetch)).toEqual([
      '/account/ai-reports',
      'POST',
      { surface: 'ask', reason: 'false', answer: ANSWER, comment: 'It is rock.' },
    ])
    await expect.poll(() => dialog.query()).toBeNull()
    await expect.element(button).toHaveTextContent('Reported')
    await expect.element(button).toHaveFocus()
    /** It has been reported, so pressing it again does nothing. */
    await userEvent.keyboard('{Enter}')
    expect(dialog.query()).toBeNull()
  })

  it('can report the answer that takes a reported one’s place', async () => {
    answer(201, { sent: true })
    mount(<Rewritten />)
    await button.click()
    await reason('Something else').click()
    await send.click()
    await expect.element(button).toHaveTextContent('Reported')
    await page.getByRole('button', { name: 'Write it again' }).click()
    await expect.element(button).toHaveTextContent('Report')
    await button.click()
    await expect.element(dialog).toBeVisible()
  })

  it('leaves out an empty comment and cuts a long answer at a word', async () => {
    const fetch = answer(201, { sent: true })
    show({ text: 'word '.repeat(REPORT_ANSWER_MAX) })
    await button.click()
    await reason('Something else').click()
    await comment.fill('  ')
    await send.click()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    const [, , body] = sent(fetch) as [string, string, { answer: string }]
    expect(body).toEqual({ surface: 'ask', reason: 'other', answer: expect.stringMatching(/word…$/) })
    expect(body.answer.length).toBeLessThanOrEqual(REPORT_ANSWER_MAX)
  })

  it('needs a reason', async () => {
    const fetch = answer(201, { sent: true })
    show()
    await button.click()
    await send.click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('Choose a reason.')
    await expect.element(reason('Harmful or dangerous')).toHaveFocus()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    [500, { error: 'failed' }, 'Couldn’t send the report. Try again.'],
    [503, { error: 'unavailable' }, 'Couldn’t send the report. Try again.'],
    [429, { error: 'limited', retryAt: '2026-12-21T12:00:00Z' }, 'You’ve sent a lot of reports. Try again in an hour.'],
    [401, { error: 'signed_out' }, 'You’ve been signed out. Sign in and try again.'],
  ])('shows a failure (%s) and keeps what was written', async (status, body, words) => {
    answer(status, body)
    show()
    await button.click()
    await reason('Sexual').click()
    await comment.fill('Kept.')
    await send.click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent(words)
    await expect.element(comment).toHaveValue('Kept.')
    await expect.element(reason('Sexual')).toBeChecked()
    /** Focus stays in the dialog, so the next key doesn't reach the page behind it. */
    await expect.element(send).toHaveFocus()
    await expect.element(send).toBeEnabled()
  })

  it('says when Folio can’t be reached', async () => {
    answering(new TypeError('Failed to fetch'))
    show()
    await button.click()
    await reason('Sexual').click()
    await send.click()
    await expect
      .element(dialog.getByRole('alert'))
      .toHaveTextContent('Folio couldn’t be reached. Check your connection and try again.')
  })

  it('works by keyboard alone, and keeps its keys from the page behind', async () => {
    const fetch = answer(201, { sent: true })
    show()
    ;(button.element() as HTMLElement).focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(reason('Harmful or dangerous')).toHaveFocus()
    window.addEventListener('keydown', onKey)
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(reason('Hateful or abusive')).toBeChecked()
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => dialog.query()).toBeNull()
    expect(onKey).not.toHaveBeenCalled()
    await expect.element(button).toHaveFocus()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('closes with Cancel and sends nothing', async () => {
    const fetch = answer(201, { sent: true })
    show()
    await button.click()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => dialog.query()).toBeNull()
    await expect.element(button).toHaveTextContent('Report')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('has no accessibility problems closed or open', async () => {
    show()
    await expectNoAxeViolations()
    await button.click()
    await send.click()
    await expect.element(dialog.getByRole('alert')).toBeVisible()
    await expectNoAxeViolations()
  })

  it('shows no plain English in another language', async () => {
    show({ locale: 'en-XA' })
    await button.click()
    await page.getByTestId('ai-report-send').click()
    await expect.element(dialog.getByRole('alert')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
