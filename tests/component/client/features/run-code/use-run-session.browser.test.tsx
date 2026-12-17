import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { SESSION_IDLE_LIMIT, type SessionPlace } from '~/client/features/run-code/run-session'
import { useRunSession } from '~/client/features/run-code/use-run-session'
import { mountHook } from '../../../../support/client/mount'

/** The frames are hidden and have no role, so they are found as elements. */
const frames = () => [...document.querySelectorAll('iframe')]

const mountSession = (scope = 'book-1', place: SessionPlace = 'book') =>
  mountHook(({ scope: current }: { scope: string }) => useRunSession(current, place), { scope })

describe('useRunSession', () => {
  it('makes no frame until one is asked for, then one hidden sandboxed frame per language, given again each time', () => {
    const session = mountSession()
    expect(frames()).toEqual([])

    const python = session.current.frame('python')
    expect(session.current.frame('python')).toBe(python)
    const sql = session.current.frame('sql')

    expect(frames()).toEqual([python.el, sql.el])
    expect(python.el).toMatchObject({ hidden: true, title: 'Code runner', referrerPolicy: 'no-referrer' })
    expect(python.el.getAttribute('sandbox')).toBe('allow-scripts')
    expect(session.current.place).toBe('book')
    expect(session.current.owns('python', python)).toBe(true)
    expect(session.current.owns('sql', python)).toBe(false)
  })

  it('removes one language’s frame when it ends, and makes a new one when next asked', () => {
    const session = mountSession()
    const python = session.current.frame('python')
    const sql = session.current.frame('sql')

    session.current.end('python')

    expect(frames()).toEqual([sql.el])
    expect(session.current.owns('python', python)).toBe(false)
    const fresh = session.current.frame('python')
    expect(fresh).not.toBe(python)
    expect(frames()).toEqual([sql.el, fresh.el])
  })

  it('removes every frame when the scope changes, and when it unmounts', () => {
    const session = mountSession('book-1')
    session.current.frame('python')
    session.current.frame('sql')

    session.rerender({ scope: 'book-2' })
    expect(frames()).toEqual([])
    expect(session.current.scope).toBe('book-2')

    const next = session.current.frame('python')
    expect(frames()).toEqual([next.el])
    session.unmount()
    expect(frames()).toEqual([])
  })

  it('keeps its frames when it renders again in the same scope', () => {
    const session = mountSession('book-1', 'repository')
    const python = session.current.frame('python')
    session.rerender({ scope: 'book-1' })
    expect(frames()).toEqual([python.el])
    expect(session.current.place).toBe('repository')
  })

  it('removes a frame 30 minutes after it was last asked for', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const session = mountSession()
    const python = session.current.frame('python')

    vi.advanceTimersByTime(SESSION_IDLE_LIMIT - 1)
    expect(session.current.frame('python')).toBe(python)
    vi.advanceTimersByTime(SESSION_IDLE_LIMIT - 1)
    expect(python.el.isConnected).toBe(true)
    vi.advanceTimersByTime(1)

    expect(python.el.isConnected).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('remembers the code each example last ran, for as long as its language’s frame is there', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const session = mountSession().current
    /** With no frame there is no state to be in, so there is nothing to note. */
    session.noteRun('python', 'a', 'x = 1')
    expect(session.hasRun('python', 'a', 'x = 1')).toBe(false)

    session.frame('python')
    session.frame('sql')
    session.noteRun('python', 'a', 'x = 1')
    expect(session.hasRun('python', 'a', 'x = 1')).toBe(true)
    expect(session.hasRun('python', 'a', 'x = 2')).toBe(false)
    expect(session.hasRun('python', 'b', 'x = 1')).toBe(false)
    expect(session.hasRun('sql', 'a', 'x = 1')).toBe(false)
    session.noteRun('python', 'a', 'x = 2')
    expect(session.hasRun('python', 'a', 'x = 1')).toBe(false)
    expect(session.hasRun('python', 'a', 'x = 2')).toBe(true)

    session.end('python')
    session.frame('python')
    expect(session.hasRun('python', 'a', 'x = 2')).toBe(false)

    session.noteRun('python', 'a', 'x = 2')
    vi.advanceTimersByTime(SESSION_IDLE_LIMIT)
    expect(session.hasRun('python', 'a', 'x = 2')).toBe(false)
  })

  it('forgets what ran in a frame that has loaded another page', () => {
    const session = mountSession().current
    const frame = session.frame('python')
    session.noteRun('python', 'a', 'x = 1')
    frame.left = true
    expect(session.hasRun('python', 'a', 'x = 1')).toBe(false)
  })
})
