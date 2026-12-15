import { createBrowserHistory } from '@tanstack/react-router'
import { expect, it, onTestFinished, vi } from 'vitest'
import { showNoteAddress } from '~/client/features/notes/address'

const ID = '6f1c0000-0000-4000-8000-0000000000aa'

it('shows a new note’s address without the router hearing of it, which would open the editor again', () => {
  const before = window.location.href
  const history = createBrowserHistory()
  onTestFinished(() => {
    history.destroy()
    window.history.replaceState(null, '', before)
  })
  const state = window.history.state
  const heard = vi.fn()
  history.subscribe(heard)
  showNoteAddress(ID)
  expect(window.location.pathname).toBe(`/account/notes/${ID}`)
  expect(window.history.state).toEqual(state)
  expect(heard).not.toHaveBeenCalled()
})
