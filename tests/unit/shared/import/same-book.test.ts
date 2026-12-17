import { describe, expect, it } from 'vitest'
import { AUTHOR_MAX, TITLE_MAX } from '~/shared/import/blocks'
import { NO_DETAILS } from '~/shared/import/details'
import {
  comparable,
  duplicateQuery,
  lookupAuthor,
  lookupTitle,
  parseDuplicateQuery,
  sameAuthor,
  sameTitleAndAuthor,
  skipQuery,
  titleFit,
  titleKey,
} from '~/shared/import/same-book'

const PARTIAL = '0123456789abcdef0123456789abcdef'

describe('comparable', () => {
  it('folds case and accents, and makes anything but letters and digits one space', () => {
    expect(comparable('  Émile   ZOLA — “Nana” (1880)! ')).toBe('emile zola nana 1880')
  })

  it('folds a letter the same in either case, though it has no accent to strip', () => {
    expect(comparable('ŁÓDŹ, ØRSTED, ÆSOP')).toBe('lodz orsted aesop')
    expect(comparable('łódź, ørsted, æsop')).toBe('lodz orsted aesop')
  })

  it('reads an ampersand as "and"', () => {
    expect(comparable('Pride & Prejudice')).toBe('pride and prejudice')
  })

  it('tells C, C++ and C# apart', () => {
    expect(comparable('C++ Primer Plus')).toBe('c plus plus primer plus')
    expect(comparable('Programming in C#')).toBe('programming in c sharp')
    expect(comparable('#Girlboss')).toBe('girlboss')
  })

  it('keeps the letters of other scripts', () => {
    expect(comparable('Мёртвые души')).toBe('мертвые души')
    expect(comparable('道德經')).toBe('道德經')
  })

  it('is empty for a text with no letters or digits', () => {
    expect(comparable(' —?! ')).toBe('')
  })
})

describe('titleKey', () => {
  it('drops a leading article, and a subtitle after a colon', () => {
    expect(titleKey('The Waves')).toBe('waves')
    expect(titleKey('A Room with a View')).toBe('room with a view')
    expect(titleKey('An Essay: On Man')).toBe('essay')
    expect(titleKey('Pride and Prejudice: Annotated')).toBe('pride and prejudice')
    expect(titleKey('三体：黑暗森林')).toBe('三体')
  })

  it('keeps an article that is the whole title, and a word that only starts like one', () => {
    expect(titleKey('A')).toBe('a')
    expect(titleKey('Theatre')).toBe('theatre')
    expect(titleKey('Anathem')).toBe('anathem')
  })

  it('is empty for a title with nothing to compare', () => {
    expect(titleKey('')).toBe('')
    expect(titleKey('???')).toBe('')
  })
})

describe('sameTitleAndAuthor', () => {
  const same = (a: [string, string], b: [string, string]) =>
    sameTitleAndAuthor({ title: a[0], author: a[1] }, { title: b[0], author: b[1] })

  it('matches an edition’s title written another way, by the same author', () => {
    expect(same(['Pride and Prejudice: Annotated', 'Jane Austen'], ['pride & prejudice', 'JANE AUSTEN'])).toBe(true)
    expect(same(['The Waves', 'Virginia Woolf'], ['Waves', 'Virginia Woolf'])).toBe(true)
  })

  it('doesn’t match the same title by another author', () => {
    expect(same(['Emma', 'Jane Austen'], ['Emma', 'Alexander McCall Smith'])).toBe(false)
  })

  it('doesn’t match books on C and C++ by one author', () => {
    expect(same(['C Primer Plus', 'Stephen Prata'], ['C++ Primer Plus', 'Stephen Prata'])).toBe(false)
  })

  it('matches by title alone when either author is missing', () => {
    expect(same(['Emma', ''], ['Emma', 'Jane Austen'])).toBe(true)
    expect(same(['Emma', 'Jane Austen'], ['Emma', ' — '])).toBe(true)
  })

  it('never matches titles with nothing to compare', () => {
    expect(same(['', 'Jane Austen'], ['', 'Jane Austen'])).toBe(false)
    expect(same(['???', ''], ['!!!', ''])).toBe(false)
  })

  it('tells the volumes of a series apart by their subtitles', () => {
    const tolkien = 'J. R. R. Tolkien'
    const towers = 'The Lord of the Rings: The Two Towers'
    expect(same([towers, tolkien], ['The Lord of the Rings: The Return of the King', tolkien])).toBe(false)
    expect(same([towers, tolkien], ['Lord of the Rings: the two towers', tolkien])).toBe(true)
    expect(same([towers, tolkien], ['The Lord of the Rings', tolkien])).toBe(true)
  })
})

describe('lookupTitle', () => {
  it('drops notes in brackets at the end, and a subtitle', () => {
    expect(lookupTitle('Dune (Unabridged)')).toBe('Dune')
    expect(lookupTitle('Dune (Unabridged) [2nd Edition] ')).toBe('Dune')
    expect(lookupTitle('Sapiens: A Brief History of Humankind')).toBe('Sapiens')
    expect(lookupTitle('Sapiens (Unabridged): A Brief History of Humankind')).toBe('Sapiens')
    expect(lookupTitle('三体：黑暗森林')).toBe('三体')
  })

  it('keeps brackets that aren’t at the end, and the title as it is when nothing would be left', () => {
    expect(lookupTitle('(500) Days of Summer')).toBe('(500) Days of Summer')
    expect(lookupTitle('[Untitled]')).toBe('[Untitled]')
    expect(lookupTitle(': a subtitle')).toBe(': a subtitle')
  })
})

describe('lookupAuthor', () => {
  it('is one name, with a surname written first turned round', () => {
    expect(lookupAuthor('Jane Austen')).toBe('Jane Austen')
    expect(lookupAuthor('Austen, Jane')).toBe('Jane Austen')
    expect(lookupAuthor('Austen, Jane, 1775-1817')).toBe('Jane Austen')
    expect(lookupAuthor('Tolkien, J.R.R.')).toBe('J.R.R. Tolkien')
    expect(lookupAuthor('Neil Gaiman & Terry Pratchett')).toBe('Neil Gaiman')
    expect(lookupAuthor('Neil Gaiman, Terry Pratchett')).toBe('Neil Gaiman')
    expect(lookupAuthor('Pratchett, Terry; Gaiman, Neil')).toBe('Terry Pratchett')
  })

  it('is what there is when it isn’t a name', () => {
    expect(lookupAuthor('')).toBe('')
    expect(lookupAuthor('Homer,')).toBe('Homer')
  })
})

describe('sameAuthor', () => {
  it('reads initials with or without points and spaces, and a surname first, as one name', () => {
    const tolkien = ['J. R. R. Tolkien', 'JRR Tolkien', 'J.R.R. Tolkien', 'Tolkien, J.R.R.']
    for (const a of tolkien) for (const b of tolkien) expect(sameAuthor(a, b), `${a} / ${b}`).toBe(true)
    expect(sameAuthor('CS Lewis', 'C. S. Lewis')).toBe(true)
    expect(sameAuthor('Harari, Yuval Noah', 'Yuval Noah Harari')).toBe(true)
    expect(sameAuthor('Le Guin, Ursula K.', 'Ursula K. Le Guin')).toBe(true)
  })

  it('needs only one name of several to agree', () => {
    for (const several of [
      'Neil Gaiman & Terry Pratchett',
      'Neil Gaiman and Terry Pratchett',
      'Neil Gaiman; Terry Pratchett',
      'Neil Gaiman, Terry Pratchett',
      'Gaiman, Neil; Pratchett, Terry',
    ])
      expect(sameAuthor(several, 'Terry Pratchett'), several).toBe(true)
  })

  it('tells two authors apart, and an empty name from anyone', () => {
    expect(sameAuthor('Jane Austen', 'Alexander McCall Smith')).toBe(false)
    expect(sameAuthor('J. Austen', 'Jane Austen')).toBe(false)
    expect(sameAuthor('', '')).toBe(false)
    expect(sameAuthor(' — ', '?')).toBe(false)
    expect(sameAuthor('; ', 'Jane Austen; ')).toBe(false)
  })
})

describe('titleFit', () => {
  const fitOf = (title: string, candidate: string, subtitle: string | null = null) =>
    titleFit({ title }, { title: candidate, subtitle })

  it('is exact for the same title with the same subtitle, or with none on either side', () => {
    expect(fitOf('The Waves', 'Waves')).toBe('exact')
    expect(fitOf('Sapiens: A Brief History', 'Sapiens', 'A Brief History')).toBe('exact')
    expect(fitOf('Sapiens: A Brief History', 'Sapiens: a brief history')).toBe('exact')
    expect(fitOf('Dune (Unabridged)', 'Dune [reissue]')).toBe('exact')
  })

  it('is close when only one side has a subtitle', () => {
    expect(fitOf('Sapiens', 'Sapiens', 'A Brief History')).toBe('close')
    expect(fitOf('Sapiens: A Brief History (Unabridged)', 'Sapiens')).toBe('close')
  })

  it('is null for another title, for two different subtitles and for nothing to compare', () => {
    expect(fitOf('Emma', 'Persuasion')).toBeNull()
    expect(fitOf('The Lord of the Rings: The Two Towers', 'The Lord of the Rings', 'The Return of the King')).toBeNull()
    expect(fitOf('???', '!!!')).toBeNull()
    expect(fitOf('', '')).toBeNull()
  })
})

describe('what a file is checked by', () => {
  const draft = { title: 'Emma', author: 'Jane Austen', details: { ...NO_DETAILS, isbn: '9780141439518' } }
  const epub = { partialMd5: PARTIAL, nameMd5: PARTIAL, format: 'epub' as const }
  const pdf = { ...epub, format: 'pdf' as const }
  const all = { partialMd5: PARTIAL, isbn: '9780141439518', title: 'Emma', author: 'Jane Austen' }

  it('is everything the file tells, on the review', () => {
    expect(duplicateQuery(draft, epub)).toEqual(all)
    expect(duplicateQuery(draft, pdf)).toEqual(all)
    expect(duplicateQuery(draft, null)).toEqual({ ...all, partialMd5: null })
  })

  it('is the same in the queue for a file that names its book', () => {
    expect(skipQuery(draft, epub)).toEqual(all)
    expect(skipQuery(draft, null)).toEqual({ ...all, partialMd5: null })
  })

  it('leaves out a PDF’s ISBN in the queue, which the papers of one conference share', () => {
    expect(skipQuery(draft, pdf)).toEqual({ ...all, isbn: null })
  })

  it('leaves out the title in the queue when the file names no author, as two files called "Notes" are two books', () => {
    expect(skipQuery({ ...draft, author: ' ' }, epub)).toEqual({ ...all, title: '', author: ' ' })
  })
})

describe('parseDuplicateQuery', () => {
  const QUERY = { partialMd5: PARTIAL, isbn: '9780141439518', title: 'Emma', author: 'Jane Austen' }

  it('takes a book’s fingerprint, ISBN, title and author', () => {
    expect(parseDuplicateQuery(QUERY)).toEqual(QUERY)
    const bare = { partialMd5: null, isbn: null, title: '', author: '' }
    expect(parseDuplicateQuery(bare)).toEqual(bare)
  })

  it('stores an ISBN as the library does, and drops one that isn’t valid', () => {
    expect(parseDuplicateQuery({ ...QUERY, isbn: 'ISBN 0-14-143951-3' })?.isbn).toBe('9780141439518')
    expect(parseDuplicateQuery({ ...QUERY, isbn: '123' })?.isbn).toBeNull()
  })

  it('cuts a title or an author too long for the library, rather than refusing it', () => {
    const query = parseDuplicateQuery({ ...QUERY, title: 't'.repeat(1000), author: 'a'.repeat(1000) })
    expect(query?.title).toBe('t'.repeat(TITLE_MAX))
    expect(query?.author).toBe('a'.repeat(AUTHOR_MAX))
  })

  it('refuses anything else', () => {
    const bad = [
      null,
      [],
      'Emma',
      { ...QUERY, partialMd5: PARTIAL.toUpperCase() },
      { ...QUERY, partialMd5: 'abc' },
      { ...QUERY, partialMd5: undefined },
      { ...QUERY, isbn: 9780141439518 },
      { ...QUERY, title: null },
      { ...QUERY, author: 1 },
      { ...QUERY, extra: true },
    ]
    for (const value of bad) expect(parseDuplicateQuery(value), JSON.stringify(value)).toBeNull()
  })
})
