import { describe, expect, it } from 'vitest'
import {
  AI_REPORT,
  AI_REPORT_REASONS,
  AI_REPORT_SURFACES,
  REPORT_ANSWER_MAX,
  REPORT_COMMENT_MAX,
} from '~/shared/ai-reports/contract'

const report = { surface: 'ask', reason: 'harmful', answer: 'The answer.' }
const { parse } = AI_REPORT

describe('AI_REPORT', () => {
  it('is posted to the account’s own address', () => {
    expect(AI_REPORT.path).toBe('/account/ai-reports')
  })

  it('takes every surface and reason, with no comment', () => {
    for (const surface of AI_REPORT_SURFACES)
      expect(parse({ ...report, surface })).toEqual({ ...report, surface, comment: null })
    for (const reason of AI_REPORT_REASONS)
      expect(parse({ ...report, reason })).toEqual({ ...report, reason, comment: null })
  })

  it('cleans the answer and the comment and keeps their line breaks', () => {
    expect(parse({ ...report, answer: ' One\r\ntwo\u0000 ', comment: '  Not\r\ntrue ' })).toEqual({
      ...report,
      answer: 'One\ntwo',
      comment: 'Not\ntrue',
    })
  })

  it('reads a blank comment as none', () => {
    expect(parse({ ...report, comment: ' \n ' })).toEqual({ ...report, comment: null })
  })

  it('refuses a surface or reason it doesn’t know', () => {
    for (const surface of ['organise', '', 7, undefined]) expect(parse({ ...report, surface })).toBeNull()
    for (const reason of ['rude', '', 7, undefined]) expect(parse({ ...report, reason })).toBeNull()
  })

  it('counts an answer in characters, and refuses an empty one', () => {
    expect(parse({ ...report, answer: '😀'.repeat(REPORT_ANSWER_MAX) })).not.toBeNull()
    for (const answer of ['a'.repeat(REPORT_ANSWER_MAX + 1), ' \n ', 7, undefined])
      expect(parse({ ...report, answer })).toBeNull()
  })

  it('refuses a comment that is too long or not text', () => {
    expect(parse({ ...report, comment: '😀'.repeat(REPORT_COMMENT_MAX) })).not.toBeNull()
    for (const comment of ['a'.repeat(REPORT_COMMENT_MAX + 1), 7, null])
      expect(parse({ ...report, comment })).toBeNull()
  })

  it('refuses unknown keys, such as a book or a question, and anything not an object', () => {
    expect(parse({ ...report, book: 'the-prophet' })).toBeNull()
    expect(parse({ ...report, question: 'Why?' })).toBeNull()
    for (const value of [null, 'harmful', [report]]) expect(parse(value)).toBeNull()
  })
})
