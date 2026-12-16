import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type NoteToOpen, useOpenNote } from '~/client/features/notes/use-open-note'
import type { NewNoteState, NoteEditorState } from '~/shared/notes/contract'
import { mountHook } from '../../../../support/client/mount'

const server = vi.hoisted(() => ({
  getNoteEditor: vi.fn<(options: { data: { id: string } }) => Promise<Extract<NoteEditorState, { kind: 'note' }>>>(),
  getNewNote: vi.fn<(options: { data: { book: string | null } }) => Promise<Extract<NewNoteState, { kind: 'new' }>>>(),
}))
vi.mock('~/server/account-functions', () => server)

const ID = '6f1c0000-0000-4000-8000-000000000001'

const stored = (revision: number): Extract<NoteEditorState, { kind: 'note' }> => ({
  kind: 'note',
  pageColor: 'dark',
  aiProvider: 'anthropic',
  note: {
    id: ID,
    title: 'Darcy',
    pages: [],
    revision,
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    link: null,
    texts: [],
  },
})

beforeEach(() => {
  server.getNoteEditor.mockResolvedValue(stored(1))
  server.getNewNote.mockResolvedValue({ kind: 'new', pageColor: 'light', book: null, aiProvider: 'anthropic' })
})

const open = (note: NoteToOpen) => mountHook(useOpenNote, note)

describe('useOpenNote', () => {
  it('loads a stored note once, and again as another opening when a reload asks', async () => {
    const hook = open({ kind: 'note', id: ID })
    expect(hook.current).toMatchObject({ loaded: { state: 'loading' }, noteId: ID, attempt: 0 })
    await vi.waitFor(() => expect(hook.current.loaded).toMatchObject({ state: 'ready', note: { revision: 1 } }))
    hook.rerender({ kind: 'note', id: ID })
    expect(server.getNoteEditor).toHaveBeenCalledTimes(1)

    server.getNoteEditor.mockResolvedValue(stored(2))
    hook.current.reload(ID)
    await vi.waitFor(() => expect(hook.current.loaded).toMatchObject({ state: 'ready', note: { revision: 2 } }))
    expect(hook.current.attempt).toBe(1)
  })

  it('opens a new note blank, and reloads it as the stored one it became', async () => {
    const hook = open({ kind: 'new', link: { book: 'essays', position: { chapter: 'history', page: 1 } } })
    await vi.waitFor(() => expect(hook.current.loaded).toEqual({ state: 'ready', note: null, pageColor: 'light' }))
    expect(server.getNewNote).toHaveBeenCalledWith({ data: { book: 'essays' } })
    expect([hook.current.noteId, hook.current.createdAt]).toEqual([null, null])
    hook.current.created(ID)
    await vi.waitFor(() => expect(hook.current.noteId).toBe(ID))
    expect(hook.current.createdAt).not.toBeNull()
    expect(server.getNoteEditor).not.toHaveBeenCalled()
    hook.current.reload(ID)
    await vi.waitFor(() => expect(hook.current.loaded).toMatchObject({ state: 'ready', note: { id: ID } }))
  })

  it('says when a note can’t be loaded', async () => {
    server.getNoteEditor.mockRejectedValue(new Error('offline'))
    const hook = open({ kind: 'note', id: ID })
    await vi.waitFor(() => expect(hook.current.loaded.state).toBe('failed'))
  })
})
