import { describe, expect, it } from 'vitest'
import { AUDIT_EVENTS, EVENT_GROUPS } from '~/shared/activity/events'
import { isFiltering, parseActivityFilter } from '~/shared/activity/filter'

describe('parseActivityFilter', () => {
  it('keeps an account, an event, an IP, two days and a cursor', () => {
    expect(
      parseActivityFilter({
        user: ' Ada ',
        event: 'login.failed',
        ip: ' 203.0.113.0/24 ',
        from: '2026-12-01',
        to: '2026-12-10',
        after: 'eyJhdCI6IjEifQ',
      }),
    ).toEqual({
      user: 'ada',
      event: 'login.failed',
      ip: '203.0.113.0/24',
      from: '2026-12-01',
      to: '2026-12-10',
      after: 'eyJhdCI6IjEifQ',
    })
  })

  it('keeps a group of events by its prefix', () => {
    expect(parseActivityFilter({ event: 'login.' })).toEqual({ event: 'login.' })
  })

  it('drops an event Folio never records, a day that isn’t one, and empty fields', () => {
    expect(
      parseActivityFilter({ event: 'login.made_up', from: '2026-02-30', to: 'yesterday', user: '  ', ip: '' }),
    ).toEqual({})
    expect(parseActivityFilter({ event: 'nope.' })).toEqual({})
  })

  it('drops a day outside the years Postgres and the page can hold', () => {
    expect(parseActivityFilter({ from: '1969-12-31', to: '9999-12-31' })).toEqual({})
    expect(parseActivityFilter({ from: '1970-01-01', to: '9998-12-31' })).toEqual({
      from: '1970-01-01',
      to: '9998-12-31',
    })
  })

  it('drops a value too long to be what it names', () => {
    expect(parseActivityFilter({ user: 'a'.repeat(33), ip: '1'.repeat(50), after: 'a'.repeat(201) })).toEqual({})
  })

  it('drops a cursor that isn’t base64url', () => {
    expect(parseActivityFilter({ after: 'not a cursor!' })).toEqual({})
  })

  it('reads a number the router parsed as the text it was', () => {
    expect(parseActivityFilter({ user: 1984 })).toEqual({ user: '1984' })
  })
})

describe('isFiltering', () => {
  it('is true when anything but the cursor narrows the list', () => {
    expect(isFiltering({})).toBe(false)
    expect(isFiltering({ after: 'abc' })).toBe(false)
    expect(isFiltering({ ip: '203.0.113.7' })).toBe(true)
  })
})

describe('the event groups', () => {
  it('are the part before the dot of the events, each once', () => {
    expect(EVENT_GROUPS).toContain('login.')
    expect(EVENT_GROUPS).toContain('user.')
    expect(new Set(EVENT_GROUPS).size).toBe(EVENT_GROUPS.length)
    for (const group of EVENT_GROUPS) expect(AUDIT_EVENTS.some((event) => event.startsWith(group))).toBe(true)
  })

  it('are offered only for a prefix more than one event shares', () => {
    for (const group of EVENT_GROUPS)
      expect(AUDIT_EVENTS.filter((event) => event.startsWith(group)).length).toBeGreaterThan(1)
  })
})
