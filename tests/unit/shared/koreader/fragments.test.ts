import { describe, expect, it } from 'vitest'
import type { DraftChapter } from '~/shared/import/blocks'
import { dropChapter, mergeIntoPrevious, saveableChapters } from '~/shared/import/draft'
import { fragmentMap } from '~/shared/koreader/fragments'

const chapter = (title: string, anchors?: string[]): DraftChapter => ({
  title,
  blocks: [{ type: 'paragraph', runs: [{ text: `${title} text` }] }],
  ...(anchors ? { anchors } : {}),
})

const saved = (chapters: DraftChapter[]) => {
  const saveable = saveableChapters(chapters)
  if (!saveable.ok) throw new Error('not saveable')
  return saveable.chapters
}

describe('fragmentMap', () => {
  it('maps each spine item to its own chapter when every file is one chapter', () => {
    const chapters = [chapter('One', ['a']), chapter('Two', ['b']), chapter('Three', ['c'])]
    expect(fragmentMap(['a', 'b', 'c'], saved(chapters))).toEqual([0, 1, 2])
  })

  it('maps a file holding two chapters to the first, the chapter it starts in', () => {
    const chapters = [chapter('One', ['a']), chapter('Two'), chapter('Three', ['b'])]
    expect(fragmentMap(['a', 'b'], saved(chapters))).toEqual([0, 2])
  })

  it('maps two files that start in one chapter to that chapter', () => {
    const chapters = [chapter('One', ['a', 'b']), chapter('Two', ['c'])]
    expect(fragmentMap(['a', 'b', 'c'], saved(chapters))).toEqual([0, 0, 1])
  })

  it('maps a dropped chapter’s files to null, and counts the chapters after it as saved', () => {
    const chapters = dropChapter([chapter('One', ['a']), chapter('Two', ['b']), chapter('Three', ['c'])], 1)
    expect(fragmentMap(['a', 'b', 'c'], saved(chapters))).toEqual([0, null, 1])
  })

  it('maps a merged chapter’s files to the chapter it joined', () => {
    const chapters = mergeIntoPrevious([chapter('One', ['a']), chapter('Two', ['b']), chapter('Three', ['c'])], 1)
    expect(fragmentMap(['a', 'b', 'c'], saved(chapters))).toEqual([0, 0, 1])
  })

  it('maps a spine file with no text, joined to the next chapter, to that chapter', () => {
    const chapters = [chapter('One', ['cover', 'a']), chapter('Two', ['b'])]
    expect(fragmentMap(['cover', 'a', 'b'], saved(chapters))).toEqual([0, 0, 1])
  })
})
