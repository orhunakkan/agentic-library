import { describe, expect, it } from 'vitest'
import { pageLabelText } from '~/client/lib/page-label'
import { pageLabel } from '~/shared/content/navigation'
import { testI18n, untranslatedWords } from '../../../support/client/i18n'

describe('pageLabelText', () => {
  const english = testI18n('en')
  const pseudo = testI18n('en-XA')

  it('shows a page label as pageLabel wrote it, in English', () => {
    expect(pageLabelText(english, pageLabel({ chapterIndex: 2, page: 12 }))).toBe('Ch. 3 · p. 12')
    expect(pageLabelText(english, pageLabel({ printedPage: 214 }))).toBe('p. 214')
  })

  it('translates both kinds of label in another locale, keeping the numbers', () => {
    const chapter = pageLabelText(pseudo, pageLabel({ chapterIndex: 2, page: 12 }))
    const printed = pageLabelText(pseudo, pageLabel({ printedPage: 214 }))
    expect(untranslatedWords([chapter, printed])).toEqual([])
    expect(chapter).toMatch(/3.*12/)
    expect(printed).toMatch(/214/)
  })

  it('translates a time in an audiobook, keeping the chapter and the time', () => {
    expect(pageLabelText(english, 'Ch. 3 · 4:00')).toBe('Ch. 3 · 4:00')
    expect(pageLabelText(english, 'Ch. 12 · 1:04:00')).toBe('Ch. 12 · 1:04:00')
    const time = pageLabelText(pseudo, 'Ch. 12 · 1:04:00')
    expect(untranslatedWords([time])).toEqual([])
    expect(time).toMatch(/12.*1:04:00/)
  })

  it('leaves any other label as it is', () => {
    expect(pageLabelText(pseudo, 'Preface')).toBe('Preface')
    expect(pageLabelText(pseudo, 'Ch. 3 · p. 12 and more')).toBe('Ch. 3 · p. 12 and more')
  })
})
