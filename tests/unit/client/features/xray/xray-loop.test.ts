import { describe, expect, it, vi } from 'vitest'
import { runBuild } from '~/client/features/xray/xray-loop'
import type { XrayState } from '~/shared/xray/contract'

const state = (missing: number[], over: Partial<XrayState> = {}): XrayState => ({
  entries: [],
  built: [],
  missing,
  chapter: 5,
  estimate: { chapters: missing.length, tokens: 100, provider: 'anthropic', model: 'm', modelName: 'M' },
  current: { tokens: 10, builtTo: null, upToDate: false, builtWhole: false },
  canBuild: true,
  stopped: null,
  ...over,
})

describe('runBuild', () => {
  it('builds until nothing is missing, sharing each state and the chapter it is on', async () => {
    const answers = [state([3]), state([])]
    const build = vi.fn(async () => ({ ok: true as const, value: answers.shift() as XrayState }))
    const progress: [number, number][] = []
    const states: XrayState[] = []
    const result = await runBuild({
      missing: 4,
      build,
      signal: new AbortController().signal,
      onState: (s) => states.push(s),
      onProgress: (done, total) => progress.push([done, total]),
    })
    expect(result).toEqual({ problem: null, retryAt: null })
    expect(build).toHaveBeenCalledTimes(2)
    expect(states.map((s) => s.missing)).toEqual([[3], []])
    expect(progress).toEqual([
      [0, 4],
      [3, 4],
    ])
  })

  it('stops at the reason a build stopped, keeping its state', async () => {
    const stopped = state([2, 3], { stopped: { error: 'rate', retryAt: '2026-12-03T16:00:00Z' } })
    const onState = vi.fn()
    const result = await runBuild({
      missing: 3,
      build: async () => ({ ok: true, value: stopped }),
      signal: new AbortController().signal,
      onState,
      onProgress: () => {},
    })
    expect(result).toEqual({ problem: 'rate', retryAt: '2026-12-03T16:00:00Z' })
    expect(onState).toHaveBeenCalledWith(stopped)
  })

  it('stops at a refused request', async () => {
    const result = await runBuild({
      missing: 2,
      build: async () => ({ ok: false, problem: 'no_key' }),
      signal: new AbortController().signal,
      onState: () => {},
      onProgress: () => {},
    })
    expect(result).toEqual({ problem: 'no_key', retryAt: null })
  })

  it('stops quietly when the reader stops it, and sends no more', async () => {
    const stop = new AbortController()
    const build = vi.fn(async () => {
      stop.abort()
      return { ok: true as const, value: state([3]) }
    })
    const result = await runBuild({ missing: 4, build, signal: stop.signal, onState: () => {}, onProgress: () => {} })
    expect(result).toEqual({ problem: null, retryAt: null })
    expect(build).toHaveBeenCalledTimes(1)
    const aborted = await runBuild({
      missing: 4,
      build: async () => ({ ok: false, problem: 'stopped' }),
      signal: stop.signal,
      onState: () => {},
      onProgress: () => {},
    })
    expect(aborted).toEqual({ problem: null, retryAt: null })
  })

  it('stops with failed when a build makes no progress, rather than looping', async () => {
    const build = vi.fn(async () => ({ ok: true as const, value: state([2, 3]) }))
    const result = await runBuild({
      missing: 2,
      build,
      signal: new AbortController().signal,
      onState: () => {},
      onProgress: () => {},
    })
    expect(result).toEqual({ problem: 'failed', retryAt: null })
    expect(build).toHaveBeenCalledTimes(1)
  })
})
