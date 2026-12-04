import { describe, expect, it, vi } from 'vitest'
import { saveGoal, saveYearGoal, setFinished } from '~/client/features/reading-stats/stats-client'
import type { FinishedErrorCode, GoalErrorCode } from '~/shared/reading-stats/contract'
import type { ErrorAnswer } from '../../../../support/client/answers'

function answer(status: number, body: unknown) {
  const fetch = vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('saveGoal', () => {
  it('posts the minutes and the zone, and gives the saved goal', async () => {
    const fetch = answer(200, { goal: { minutes: 30, fromDay: '2026-11-21' } })
    expect(await saveGoal(30, 'Europe/Istanbul')).toEqual({ ok: true, value: { minutes: 30, fromDay: '2026-11-21' } })
    expect(fetch).toHaveBeenCalledWith('/account/stats/goal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ minutes: 30, zone: 'Europe/Istanbul' }),
    })
  })

  it('maps each refusal, a garbled answer and a network failure', async () => {
    answer(400, { error: 'invalid' } satisfies ErrorAnswer<GoalErrorCode>)
    expect(await saveGoal(25, 'UTC')).toEqual({ ok: false, problem: 'invalid' })
    answer(401, { error: 'signed_out' } satisfies ErrorAnswer<GoalErrorCode>)
    expect(await saveGoal(30, 'UTC')).toEqual({ ok: false, problem: 'signed_out' })
    answer(500, { error: 'failed' } satisfies ErrorAnswer<GoalErrorCode>)
    expect(await saveGoal(30, 'UTC')).toEqual({ ok: false, problem: 'failed' })
    /** A proxy's error page and a garbled goal, both left untyped on purpose. */
    answer(502, 'Bad gateway')
    expect(await saveGoal(30, 'UTC')).toEqual({ ok: false, problem: 'failed' })
    answer(200, { goal: { minutes: '30' } })
    expect(await saveGoal(30, 'UTC')).toEqual({ ok: false, problem: 'failed' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    expect(await saveGoal(30, 'UTC')).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('setFinished', () => {
  it('posts the book and whether it is finished, and says whether this made the mark', async () => {
    const fetch = answer(200, { book: 'emma', finished: true, added: true })
    expect(await setFinished('emma', true)).toEqual({ ok: true, value: { book: 'emma', finished: true, added: true } })
    expect(fetch).toHaveBeenCalledWith('/account/stats/finished', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ book: 'emma', finished: true }),
    })
  })

  it('maps each refusal, a garbled answer and a network failure', async () => {
    for (const code of ['invalid', 'signed_out', 'not_found', 'failed'] as const satisfies FinishedErrorCode[]) {
      answer(code === 'not_found' ? 404 : 400, { error: code })
      expect(await setFinished('emma', false)).toEqual({ ok: false, problem: code })
    }
    /** A code no server sends and an answer missing its fields, both left untyped on purpose. */
    answer(418, { error: 'teapot' })
    expect(await setFinished('emma', false)).toEqual({ ok: false, problem: 'failed' })
    answer(200, { book: 'emma' })
    expect(await setFinished('emma', false)).toEqual({ ok: false, problem: 'failed' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    expect(await setFinished('emma', true)).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('saveYearGoal', () => {
  it('posts the books, the hours and the zone, and gives the saved goal', async () => {
    const fetch = answer(200, { goal: { year: 2026, books: 24, hours: null } })
    expect(await saveYearGoal(24, null, 'Europe/Istanbul')).toEqual({
      ok: true,
      value: { year: 2026, books: 24, hours: null },
    })
    expect(fetch).toHaveBeenCalledWith('/account/stats/year-goal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ books: 24, hours: null, zone: 'Europe/Istanbul' }),
    })
  })

  it('gives a cleared goal as both null', async () => {
    answer(200, { goal: { year: 2027, books: null, hours: null } })
    expect(await saveYearGoal(null, null, 'UTC')).toEqual({ ok: true, value: { year: 2027, books: null, hours: null } })
  })

  it('maps each refusal, a garbled answer and a network failure', async () => {
    for (const code of ['invalid', 'signed_out', 'failed'] as const satisfies GoalErrorCode[]) {
      answer(code === 'signed_out' ? 401 : 400, { error: code })
      expect(await saveYearGoal(24, 200, 'UTC')).toEqual({ ok: false, problem: code })
    }
    /** A proxy's error page and garbled goals, all left untyped on purpose. */
    answer(502, 'Bad gateway')
    expect(await saveYearGoal(24, 200, 'UTC')).toEqual({ ok: false, problem: 'failed' })
    for (const goal of [
      { year: '2026', books: 24, hours: 200 },
      { year: 2026, books: '24', hours: 200 },
      { year: 2026, books: 24 },
      null,
    ]) {
      answer(200, { goal })
      expect(await saveYearGoal(24, 200, 'UTC')).toEqual({ ok: false, problem: 'failed' })
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    expect(await saveYearGoal(24, 200, 'UTC')).toEqual({ ok: false, problem: 'failed' })
  })
})
