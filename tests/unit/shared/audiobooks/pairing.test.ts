import { describe, expect, it } from 'vitest'
import { pairingKey, rankEbookChoices } from '~/shared/audiobooks/pairing'

const book = (id: string, title: string, author = 'Someone Else') => ({ id, title, author })

describe('pairingKey', () => {
  it('lower-cases and drops punctuation, accents and extra spaces', () => {
    expect(pairingKey('  The  Hitch-Hiker’s Guide, Vol. 1!  ')).toBe('the hitch hikers guide vol 1')
    expect(pairingKey('Les Misérables')).toBe('les miserables')
    expect(pairingKey("Ender's Game")).toBe(pairingKey('Enders Game'))
  })

  it('drops a subtitle after a colon', () => {
    expect(pairingKey('Dune: Book One of the Dune Chronicles')).toBe('dune')
  })

  it('drops a trailing (Unabridged), A Novel or Audiobook, even several', () => {
    expect(pairingKey('Middlemarch (Unabridged)')).toBe('middlemarch')
    expect(pairingKey('Beloved: A Novel')).toBe('beloved')
    expect(pairingKey('Beloved A Novel')).toBe('beloved')
    expect(pairingKey('Persuasion Audiobook')).toBe('persuasion')
    expect(pairingKey('Persuasion - A Novel (Unabridged)')).toBe('persuasion')
  })

  it('keeps those words anywhere but the end', () => {
    expect(pairingKey('Audiobook Stories')).toBe('audiobook stories')
    expect(pairingKey('A Novel Idea')).toBe('a novel idea')
  })

  it('drops them only as whole words', () => {
    expect(pairingKey('Panama Novel')).toBe('panama novel')
    expect(pairingKey('Myaudiobook')).toBe('myaudiobook')
  })
})

describe('rankEbookChoices', () => {
  const audiobook = { title: 'The Waves (Unabridged)', author: 'Virginia Woolf' }

  it('puts the same title first and suggests it, then the same author, then the rest by title', () => {
    const choices = [
      book('z', 'Zebra'),
      book('o', 'Orlando', 'Virginia  Woolf.'),
      book('w', 'The Waves: A Play-Poem', 'Virginia Woolf'),
      book('a', 'Apple'),
      book('m', 'Mrs Dalloway', 'virginia woolf'),
    ]
    expect(rankEbookChoices(audiobook, choices)).toEqual([
      { ...book('w', 'The Waves: A Play-Poem', 'Virginia Woolf'), suggested: true },
      { ...book('m', 'Mrs Dalloway', 'virginia woolf'), suggested: false },
      { ...book('o', 'Orlando', 'Virginia  Woolf.'), suggested: false },
      { ...book('a', 'Apple'), suggested: false },
      { ...book('z', 'Zebra'), suggested: false },
    ])
  })

  it('puts a same title by the same author before one by another', () => {
    const ranked = rankEbookChoices(audiobook, [book('x', 'The Waves'), book('y', 'The Waves', 'Virginia Woolf')])
    expect(ranked.map((c) => [c.id, c.suggested])).toEqual([
      ['y', true],
      ['x', false],
    ])
  })

  it('suggests nothing when no title matches, even with the same author first', () => {
    const ranked = rankEbookChoices(audiobook, [book('a', 'Apple'), book('o', 'Orlando', 'Virginia Woolf')])
    expect(ranked.map((c) => [c.id, c.suggested])).toEqual([
      ['o', false],
      ['a', false],
    ])
  })

  it('never matches an empty title, and gives nothing for no choices', () => {
    expect(rankEbookChoices({ title: '!!!', author: 'A' }, [book('q', '???')])[0]?.suggested).toBe(false)
    expect(rankEbookChoices(audiobook, [])).toEqual([])
  })
})
