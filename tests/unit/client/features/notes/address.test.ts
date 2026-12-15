import { describe, expect, it, vi } from 'vitest'
import { notePath, openNoteAfresh, showNoteAddress } from '~/client/features/notes/address'

const ID = '6f1c0000-0000-4000-8000-0000000000aa'

describe('the note address', () => {
  it('is the note’s own path under Notes', () => {
    expect(notePath(ID)).toBe(`/account/notes/${ID}`)
  })

  it('replaces the address of a new note with the note’s own, keeping the router’s state, without a navigation', () => {
    const replaceState = vi.fn()
    vi.stubGlobal('History', { prototype: { replaceState } })
    vi.stubGlobal('window', { history: { state: { key: 'k1' } } })
    showNoteAddress(ID)
    expect(replaceState).toHaveBeenCalledWith({ key: 'k1' }, '', `/account/notes/${ID}`)
  })

  it('opens the note afresh with a full load of its page', () => {
    const assign = vi.fn()
    vi.stubGlobal('window', { location: { assign } })
    openNoteAfresh(ID)
    expect(assign).toHaveBeenCalledWith(`/account/notes/${ID}`)
  })
})
