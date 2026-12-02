import { describe, expect, it } from 'vitest'
import { answerCollector } from '~/server/ask/collect'
import { getConfig } from '~/server/config'
import { MARKER_CLOSE, MARKER_OPEN } from '~/shared/ask/events'

const origin = getConfig().appOrigin

describe('answerCollector', () => {
  it('joins the text events into one answer, and lists each citation with an absolute link', () => {
    const collect = answerCollector()
    collect.send({ type: 'text', text: 'Darcy is proud ' })
    collect.send({ type: 'text', text: 'because of his rank.' })
    collect.send({
      type: 'citation',
      pageHref: '/read/pride-and-prejudice/chapter-3/2',
      label: 'Ch. 3 · p. 2',
      citedText: 'He was the proudest',
    })
    collect.send({ type: 'text', text: ' See the assembly.' })
    collect.send({ type: 'done', stop: 'end_turn' })
    expect(collect.result()).toEqual({
      ok: true,
      text: 'Darcy is proud because of his rank. See the assembly.',
      citations: [
        {
          label: 'Ch. 3 · p. 2',
          url: `${origin}/read/pride-and-prejudice/chapter-3/2`,
          citedText: 'He was the proudest',
        },
      ],
    })
  })

  it('lists a passage cited twice once', () => {
    const collect = answerCollector()
    const citation = { type: 'citation', pageHref: '/read/b/c/1', label: 'Ch. 1 · p. 1', citedText: 'Once.' } as const
    collect.send(citation)
    collect.send({ type: 'text', text: 'Yes.' })
    collect.send(citation)
    collect.send({ type: 'done', stop: 'end_turn' })
    const result = collect.result()
    expect(result.ok && result.citations).toHaveLength(1)
  })

  it('takes out the marker characters the Ask panel uses for citations, and trims the answer', () => {
    const collect = answerCollector()
    collect.send({ type: 'text', text: `\n  An answer${MARKER_OPEN}1${MARKER_CLOSE}.\n` })
    collect.send({ type: 'done', stop: 'end_turn' })
    expect(collect.result()).toEqual({ ok: true, text: 'An answer1.', citations: [] })
  })

  it('answers the error’s code when the stream ends with one, even after some text', () => {
    for (const code of ['key_rejected', 'billing', 'busy', 'too_long', 'failed'] as const) {
      const collect = answerCollector()
      collect.send({ type: 'text', text: 'Half an ans' })
      collect.send({ type: 'error', code })
      expect(collect.result(), code).toEqual({ ok: false, refusal: code })
    }
  })

  it('answers a refusal when the model declined, and failed when the stream ended with neither done nor error', () => {
    const refused = answerCollector()
    refused.send({ type: 'done', stop: 'refusal' })
    expect(refused.result()).toEqual({ ok: false, refusal: 'refusal' })
    const cut = answerCollector()
    cut.send({ type: 'text', text: 'Half' })
    expect(cut.result()).toEqual({ ok: false, refusal: 'failed' })
  })
})
