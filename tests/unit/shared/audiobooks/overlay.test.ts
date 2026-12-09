import { describe, expect, it } from 'vitest'
import { chapterMapFrom, MATCH_WINDOW, matchClips, RESYNC_MISSES } from '~/shared/audiobooks/overlay'
import { type BookPage, chapterPageText } from '~/shared/highlights/page-text'

/** Pages of a book, chapter by chapter, each page given as its HTML. */
function book(chapters: readonly (readonly string[])[]): BookPage[] {
  return chapters.flatMap((pages, chapterIndex) =>
    pages.map((html, i) => ({
      chapterIndex,
      chapterTitle: `Chapter ${chapterIndex + 1}`,
      chapterSlug: `c${chapterIndex + 1}`,
      page: i + 1,
      href: `/read/b/c${chapterIndex + 1}/${i + 1}`,
      label: '',
      text: chapterPageText(html),
    })),
  )
}

const clips = (...texts: string[]) => texts.map((text) => ({ text }))

/** The text each match marks on its page. */
const marked = (pages: readonly BookPage[], matches: ReturnType<typeof matchClips>) =>
  matches.map((m) => (m ? pages[m.pageIndex]?.text.slice(m.start, m.end) : null))

describe('matchClips', () => {
  it('finds each clip on its page, across pages and chapters, with offsets in the page’s text', () => {
    const pages = book([
      ['<h2>One</h2><p>The first sentence. The second one.</p>', '<p>Over the page.</p>'],
      ['<h2>Two</h2><p>Into the next chapter.</p>'],
    ])
    const found = matchClips(
      pages,
      clips('The first sentence.', 'The second one.', 'Over the page.', 'Into the next chapter.'),
    )
    expect(found).toEqual([
      { pageIndex: 0, start: 3, end: 22 },
      { pageIndex: 0, start: 23, end: 38 },
      { pageIndex: 1, start: 0, end: 14 },
      { pageIndex: 2, start: 3, end: 25 },
    ])
    expect(marked(pages, found)).toEqual([
      'The first sentence.',
      'The second one.',
      'Over the page.',
      'Into the next chapter.',
    ])
  })

  it('folds whitespace away, so line breaks, runs of spaces and paragraphs joined without one all match', () => {
    const pages = book([['<p>Tom &amp; Jerry’s\n   long   day.</p><p>Two</p><p>paragraphs.</p>']])
    const found = matchClips(pages, clips('Tom & Jerry’s long day.', 'Two paragraphs.'))
    expect(marked(pages, found)).toEqual(['Tom & Jerry’s\n   long   day.', 'Twoparagraphs.'])
  })

  it('reads entities as the page does, and is case-sensitive', () => {
    const pages = book([['<p>Caf&#233; &lt;open&gt;&nbsp;now. CAFÉ.</p>']])
    expect(marked(pages, matchClips(pages, clips('Café <open> now.', 'CAFÉ.')))).toEqual(['Café <open> now.', 'CAFÉ.'])
  })

  it('finds a repeated sentence at its next place after the last clip, not its first in the book', () => {
    const pages = book([['<p>Yes. He waited. Yes.</p>']])
    expect(matchClips(pages, clips('He waited.', 'Yes.'))).toEqual([
      { pageIndex: 0, start: 5, end: 15 },
      { pageIndex: 0, start: 16, end: 20 },
    ])
  })

  it('answers null for a clip never found, and carries on from where the last one was', () => {
    const pages = book([['<p>First. Second.</p>']])
    expect(marked(pages, matchClips(pages, clips('First.', 'Not in the book.', 'Second.')))).toEqual([
      'First.',
      null,
      'Second.',
    ])
  })

  it('passes over a chapter left out at import, and goes on with the next', () => {
    const pages = book([['<p>Chapter one ends here.</p>'], ['<h2>Three</h2><p>Chapter three begins.</p>']])
    const found = matchClips(
      pages,
      clips('Chapter one ends here.', 'Chapter two was left out.', 'It had more.', 'Chapter three begins.'),
    )
    expect(marked(pages, found)).toEqual(['Chapter one ends here.', null, null, 'Chapter three begins.'])
  })

  it('passes over headings and text the narration skips', () => {
    const pages = book([['<h2>Chapter Two</h2><aside>A boxed aside, not read.</aside><p>The story goes on.</p>']])
    expect(marked(pages, matchClips(pages, clips('The story goes on.')))).toEqual(['The story goes on.'])
  })

  it('looks only so far ahead for a short clip, which could be anywhere', () => {
    const far = 'x'.repeat(MATCH_WINDOW + 10)
    const pages = book([[`<p>Start. ${far} Yes.</p>`]])
    expect(marked(pages, matchClips(pages, clips('Start.', 'Yes.')))).toEqual(['Start.', null])
  })

  it('finds a long clip past the window, so a long passage the narration skips doesn’t lose the rest', () => {
    const skipped = '<p>Not narrated. </p>'.repeat(Math.ceil(MATCH_WINDOW / 10))
    const pages = book([['<p>Before the preface.</p>', skipped, '<p>The story starts after a long preface.</p>']])
    const found = matchClips(pages, clips('Before the preface.', 'The story starts after a long preface.'))
    expect(found[1]).toEqual({ pageIndex: 2, start: 0, end: 38 })
  })

  it('stops searching the whole book after many long clips in a row aren’t found, as with another edition', () => {
    const skipped = '<p>Not narrated. </p>'.repeat(Math.ceil(MATCH_WINDOW / 10))
    const pages = book([['<p>Before.</p>', skipped, '<p>The story starts after a long preface.</p>']])
    const missing = Array.from({ length: RESYNC_MISSES }, (_, i) => `A long sentence number ${i} this book never had.`)
    const found = matchClips(pages, clips('Before.', ...missing, 'The story starts after a long preface.'))
    expect(found.at(-1)).toBeNull()
    const fewer = matchClips(pages, clips('Before.', ...missing.slice(1), 'The story starts after a long preface.'))
    expect(fewer.at(-1)).toEqual({ pageIndex: 2, start: 0, end: 38 })
  })

  it('searches the whole book again once a clip is found in the window', () => {
    const skipped = '<p>Not narrated. </p>'.repeat(Math.ceil(MATCH_WINDOW / 10))
    const pages = book([['<p>Before. Close by.</p>', skipped, '<p>The story starts after a long preface.</p>']])
    const missing = Array.from({ length: RESYNC_MISSES }, (_, i) => `A long sentence number ${i} this book never had.`)
    const found = matchClips(pages, clips(...missing, 'Before.', 'Close by.', 'The story starts after a long preface.'))
    expect(found.at(-1)).toEqual({ pageIndex: 2, start: 0, end: 38 })
  })

  it('marks a clip that runs over a page’s end to the end of the page it starts on', () => {
    const pages = book([['<p>A sentence that runs</p>', '<p>over the page.</p>']])
    expect(matchClips(pages, clips('A sentence that runs over the page.'))).toEqual([
      { pageIndex: 0, start: 0, end: 20 },
    ])
  })

  it('answers null for every clip of a book with no text, and for a clip that is only whitespace', () => {
    expect(matchClips([], clips('Anything.'))).toEqual([null])
    expect(matchClips(book([['<p>Words.</p>']]), clips('  '))).toEqual([null])
  })
})

describe('chapterMapFrom', () => {
  const chapters = [
    { position: 1, fileN: 1, startMs: 0, durationMs: 10_000 },
    { position: 2, fileN: 1, startMs: 10_000, durationMs: 10_000 },
    { position: 3, fileN: 2, startMs: 0, durationMs: 10_000 },
    { position: 4, fileN: 2, startMs: 10_000, durationMs: 5000 },
  ]

  it('maps each audio chapter to the ebook chapter most of its matched clips are in, and to none without any', () => {
    const map = chapterMapFrom(chapters, [
      { fileN: 1, startMs: 500, ebookChapter: null },
      { fileN: 1, startMs: 10_000, ebookChapter: 3 },
      { fileN: 1, startMs: 12_000, ebookChapter: 4 },
      { fileN: 1, startMs: 15_000, ebookChapter: 4 },
      { fileN: 2, startMs: 0, ebookChapter: 5 },
      { fileN: 2, startMs: 9999, ebookChapter: 5 },
      { fileN: 2, startMs: 20_000, ebookChapter: 6 },
    ])
    expect(map).toEqual([null, 4, 5, null])
  })

  it('takes the earlier ebook chapter on a tie, and lists chapters by position whatever their order', () => {
    const map = chapterMapFrom([...chapters].reverse(), [
      { fileN: 1, startMs: 1000, ebookChapter: 2 },
      { fileN: 1, startMs: 2000, ebookChapter: 1 },
    ])
    expect(map).toEqual([1, null, null, null])
  })
})
