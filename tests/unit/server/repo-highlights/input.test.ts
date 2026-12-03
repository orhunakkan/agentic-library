import { describe, expect, it } from 'vitest'
import { parseRepoCreate } from '~/server/repo-highlights/input'
import { MAX_NOTE, MAX_PASSAGE } from '~/shared/highlights/limits'

const COMMIT = 'a'.repeat(40)
const base = {
  path: 'docs/guide.md',
  commit: COMMIT,
  start: 10,
  end: 20,
  text: 'a function',
  prefix: 'Call it as ',
  suffix: ' when',
  color: 'yellow',
}

describe('parseRepoCreate', () => {
  it('accepts the documented body, with or without a note, and an id the browser chose', () => {
    expect(parseRepoCreate(base)).toEqual({ ...base, note: null })
    expect(parseRepoCreate({ ...base, note: '  Mine. ' })).toEqual({ ...base, note: 'Mine.' })
    const id = '6f1c0000-0000-4000-8000-000000000001'
    expect(parseRepoCreate({ ...base, id })).toEqual({ ...base, id, note: null })
  })

  it('accepts empty context, at the start or end of a file', () => {
    expect(parseRepoCreate({ ...base, prefix: '', suffix: '' })).toMatchObject({ prefix: '', suffix: '' })
  })

  it('refuses a path that is empty, has dot segments or is too long', () => {
    for (const path of ['', '../x', 'a/../b', './a', '/a', 'a//b', 'a\\b', 'x'.repeat(1001), 7])
      expect(parseRepoCreate({ ...base, path }), String(path)).toBeNull()
    expect(parseRepoCreate({ ...base, path: 'x'.repeat(1000) })).not.toBeNull()
  })

  it('refuses a commit that isn’t a full lower-case SHA', () => {
    for (const commit of ['a'.repeat(39), 'A'.repeat(40), 'g'.repeat(40), null])
      expect(parseRepoCreate({ ...base, commit }), String(commit)).toBeNull()
  })

  it('needs end - start to be the passage’s length, in UTF-16 units', () => {
    expect(parseRepoCreate({ ...base, end: 21 })).toBeNull()
    expect(parseRepoCreate({ ...base, start: 20, end: 20, text: '' })).toBeNull()
    expect(parseRepoCreate({ ...base, start: 0, end: 2, text: '😀' })).toMatchObject({ text: '😀' })
    expect(parseRepoCreate({ ...base, start: -1, end: 9 })).toBeNull()
  })

  it('refuses a passage over MAX_PASSAGE, or one that isn’t well formed', () => {
    const long = 'x'.repeat(MAX_PASSAGE + 1)
    expect(parseRepoCreate({ ...base, start: 0, end: long.length, text: long })).toBeNull()
    const most = 'x'.repeat(MAX_PASSAGE)
    expect(parseRepoCreate({ ...base, start: 0, end: most.length, text: most })).not.toBeNull()
    expect(parseRepoCreate({ ...base, start: 0, end: 1, text: '\ud800' })).toBeNull()
  })

  it('refuses a NUL character in the passage or its context, which Postgres can’t keep', () => {
    expect(parseRepoCreate({ ...base, start: 0, end: 3, text: 'a\u0000b' })).toBeNull()
    expect(parseRepoCreate({ ...base, prefix: 'x\u0000' })).toBeNull()
    expect(parseRepoCreate({ ...base, suffix: '\u0000' })).toBeNull()
  })

  it('refuses context over 32 units, or not well formed', () => {
    expect(parseRepoCreate({ ...base, prefix: 'p'.repeat(33) })).toBeNull()
    expect(parseRepoCreate({ ...base, suffix: 's'.repeat(33) })).toBeNull()
    expect(parseRepoCreate({ ...base, prefix: '\udc00' })).toBeNull()
    expect(parseRepoCreate({ ...base, suffix: 4 })).toBeNull()
  })

  it('refuses an unknown colour, a note over MAX_NOTE, and fields it doesn’t take', () => {
    expect(parseRepoCreate({ ...base, color: 'mauve' })).toBeNull()
    expect(parseRepoCreate({ ...base, note: 'n'.repeat(MAX_NOTE + 1) })).toBeNull()
    expect(parseRepoCreate({ ...base, book: 'x' })).toBeNull()
    expect(parseRepoCreate({ ...base, id: 'not-a-uuid' })).toBeNull()
    expect(parseRepoCreate(null)).toBeNull()
  })
})
