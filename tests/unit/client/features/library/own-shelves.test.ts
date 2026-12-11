import { describe, expect, it } from 'vitest'
import { ownShelfText } from '~/client/features/library/own-shelves'
import { MY_ARTICLES, MY_SHELF } from '~/shared/content/private-book'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')

describe('ownShelfText', () => {
  it('names the reader’s own shelves, as the server does in English', () => {
    for (const shelf of [MY_SHELF, MY_ARTICLES]) {
      const text = ownShelfText(shelf.slug)
      expect(text && [english._(text.title), english._(text.description)]).toEqual([shelf.title, shelf.description])
    }
  })

  it('leaves every other shelf as it is', () => {
    expect(ownShelfText('walden')).toBeNull()
  })

  it('leaves no English in the pseudo-locale', () => {
    const pseudo = testI18n('en-XA')
    const texts = [MY_SHELF, MY_ARTICLES].flatMap((shelf) => {
      const text = ownShelfText(shelf.slug)
      return text ? [pseudo._(text.title), pseudo._(text.description)] : ['missing']
    })
    expect(untranslatedWords(texts)).toEqual([])
  })
})
