import { describe, expect, it } from 'vitest'
import { type NotePage, parseNotePage, parseNoteTitle, type Stroke, splitStroke } from '~/shared/notes/format'
import { MAX_POINTS_PER_NOTE, MAX_POINTS_PER_STROKE, MAX_STROKES_PER_NOTE, NOTE_TITLE_MAX } from '~/shared/notes/limits'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'

const penStroke = (points: number[] = [10, 20, 50, 30, 40, 60]): Stroke => ({
  tool: 'pen',
  color: 'ink',
  width: 'medium',
  points,
})

const pageOf = (strokes: unknown[]): unknown => ({ version: 1, strokes })

/** A flat point list of `count` points, all inside the page. */
const pointsOf = (count: number): number[] => Array.from({ length: count }, (_, i) => [i % 2000, i % 2900, 50]).flat()

describe('parseNotePage', () => {
  it('accepts a valid version 1 page and returns it', () => {
    const page: NotePage = {
      version: 1,
      strokes: [
        penStroke(),
        { tool: 'highlighter', color: 'yellow', width: 'bold', points: [0, 0, 0, PAGE_WIDTH, PAGE_HEIGHT, 100] },
      ],
    }
    expect(parseNotePage(page)).toEqual(page)
  })

  it('accepts an empty page', () => {
    expect(parseNotePage(pageOf([]))).toEqual({ version: 1, strokes: [] })
  })

  it('refuses a value that is not a page', () => {
    expect(parseNotePage(null)).toBeNull()
    expect(parseNotePage([])).toBeNull()
    expect(parseNotePage('page')).toBeNull()
    expect(parseNotePage({ version: 1 })).toBeNull()
    expect(parseNotePage({ version: 1, strokes: {} })).toBeNull()
  })

  it('refuses a page with keys it does not know', () => {
    expect(parseNotePage({ version: 1, strokes: [], image: 'data:image/png;base64,' })).toBeNull()
    expect(parseNotePage(pageOf([{ ...penStroke(), extra: true }]))).toBeNull()
  })

  it('refuses a wrong version', () => {
    expect(parseNotePage({ version: 2, strokes: [] })).toBeNull()
    expect(parseNotePage({ version: '1', strokes: [] })).toBeNull()
  })

  it('refuses an unknown tool, colour or width', () => {
    expect(parseNotePage(pageOf([{ ...penStroke(), tool: 'pencil' }]))).toBeNull()
    expect(parseNotePage(pageOf([{ ...penStroke(), color: 'purple' }]))).toBeNull()
    expect(parseNotePage(pageOf([{ ...penStroke(), color: '#000000' }]))).toBeNull()
    expect(parseNotePage(pageOf([{ ...penStroke(), width: 'huge' }]))).toBeNull()
    expect(parseNotePage(pageOf([{ ...penStroke(), stroke: null }]))).toBeNull()
  })

  it("refuses a colour from the other tool's palette", () => {
    expect(parseNotePage(pageOf([{ ...penStroke(), color: 'yellow' }]))).toBeNull()
    expect(parseNotePage(pageOf([{ ...penStroke(), tool: 'highlighter', color: 'ink' }]))).toBeNull()
  })

  it('refuses non-integer points, and coordinates or pressure out of range', () => {
    expect(parseNotePage(pageOf([penStroke([10.5, 20, 50])]))).toBeNull()
    expect(parseNotePage(pageOf([penStroke([10, 20, 50.1])]))).toBeNull()
    expect(parseNotePage(pageOf([{ ...penStroke(), points: [10, '20', 50] }]))).toBeNull()
    expect(parseNotePage(pageOf([penStroke([-1, 20, 50])]))).toBeNull()
    expect(parseNotePage(pageOf([penStroke([PAGE_WIDTH + 1, 20, 50])]))).toBeNull()
    expect(parseNotePage(pageOf([penStroke([10, PAGE_HEIGHT + 1, 50])]))).toBeNull()
    expect(parseNotePage(pageOf([penStroke([10, 20, 101])]))).toBeNull()
    expect(parseNotePage(pageOf([penStroke([10, 20, -1])]))).toBeNull()
    expect(parseNotePage(pageOf([penStroke([10, 20, Number.NaN])]))).toBeNull()
  })

  it("refuses a point list whose length isn't a multiple of 3, or that is empty", () => {
    expect(parseNotePage(pageOf([penStroke([10, 20])]))).toBeNull()
    expect(parseNotePage(pageOf([penStroke([10, 20, 30, 40])]))).toBeNull()
    expect(parseNotePage(pageOf([penStroke([])]))).toBeNull()
    expect(parseNotePage(pageOf([{ ...penStroke(), points: 'none' }]))).toBeNull()
  })

  it('refuses more than 10,000 strokes', () => {
    const atLimit = Array.from({ length: MAX_STROKES_PER_NOTE }, () => penStroke([1, 1, 1]))
    expect(parseNotePage(pageOf(atLimit))).not.toBeNull()
    expect(parseNotePage(pageOf([...atLimit, penStroke([1, 1, 1])]))).toBeNull()
  })

  it('refuses more than 2,000 points in a stroke', () => {
    expect(parseNotePage(pageOf([penStroke(pointsOf(MAX_POINTS_PER_STROKE))]))).not.toBeNull()
    expect(parseNotePage(pageOf([penStroke(pointsOf(MAX_POINTS_PER_STROKE + 1))]))).toBeNull()
  })

  it('refuses more than 200,000 points in a note', () => {
    const strokes = MAX_POINTS_PER_NOTE / MAX_POINTS_PER_STROKE
    const full = Array.from({ length: strokes }, () => penStroke(pointsOf(MAX_POINTS_PER_STROKE)))
    expect(parseNotePage(pageOf(full))).not.toBeNull()
    expect(parseNotePage(pageOf([...full, penStroke([1, 1, 1])]))).toBeNull()
  })
})

describe('splitStroke', () => {
  it('splits a stroke of 4,500 points into 2,000, 2,000 and 500, each keeping its tool, colour and width', () => {
    const stroke: Stroke = { tool: 'highlighter', color: 'pink', width: 'bold', points: pointsOf(4500) }
    const parts = splitStroke(stroke)
    expect(parts.map((part) => part.points.length / 3)).toEqual([2000, 2000, 500])
    for (const part of parts) {
      expect(part).toMatchObject({ tool: 'highlighter', color: 'pink', width: 'bold' })
    }
    expect(parts.flatMap((part) => part.points)).toEqual(stroke.points)
  })

  it('leaves a stroke at or under the limit whole', () => {
    const stroke = penStroke(pointsOf(MAX_POINTS_PER_STROKE))
    expect(splitStroke(stroke)).toEqual([stroke])
  })
})

describe('parseNoteTitle', () => {
  it('cleans a title, and reads an empty or missing one as no title', () => {
    expect(parseNoteTitle('  Chapter   3 \n ideas ')).toBe('Chapter 3 ideas')
    expect(parseNoteTitle('')).toBeNull()
    expect(parseNoteTitle('   ')).toBeNull()
    expect(parseNoteTitle(null)).toBeNull()
  })

  it('takes up to 100 characters and refuses more, or anything but text', () => {
    expect(parseNoteTitle('é'.repeat(NOTE_TITLE_MAX))).toBe('é'.repeat(NOTE_TITLE_MAX))
    expect(parseNoteTitle('a'.repeat(NOTE_TITLE_MAX + 1))).toBeUndefined()
    expect(parseNoteTitle(42)).toBeUndefined()
    expect(parseNoteTitle(undefined)).toBeUndefined()
  })
})
