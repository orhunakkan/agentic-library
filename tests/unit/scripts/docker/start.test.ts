import { describe, expect, it } from 'vitest'
import { startPlan } from '../../../../scripts/docker/start.ts'
import { ConfigError } from '../../../../src/server/config.ts'

const DATABASE_URL = 'postgres://postgres:secret@postgres:5432/folio'

describe('startPlan', () => {
  it('migrates when DATABASE_URL is set', () => {
    expect(startPlan({ DATABASE_URL }).migrate).toBe(true)
  })

  it('skips the migrations without DATABASE_URL, empty or unset', () => {
    expect(startPlan({}).migrate).toBe(false)
    expect(startPlan({ DATABASE_URL: ' ' }).migrate).toBe(false)
  })

  it('fetches the voices by default, with FETCH_VOICES unset or empty', () => {
    expect(startPlan({ DATABASE_URL }).fetchVoices).toBe(true)
    expect(startPlan({ DATABASE_URL, FETCH_VOICES: '' }).fetchVoices).toBe(true)
  })

  it('fetches the voices with FETCH_VOICES=true', () => {
    expect(startPlan({ DATABASE_URL, FETCH_VOICES: 'true' })).toEqual({ migrate: true, fetchVoices: true })
  })

  it('skips the voices with FETCH_VOICES=false', () => {
    expect(startPlan({ DATABASE_URL, FETCH_VOICES: 'false' })).toEqual({ migrate: true, fetchVoices: false })
  })

  it('refuses any other FETCH_VOICES, naming it', () => {
    expect(() => startPlan({ DATABASE_URL, FETCH_VOICES: 'no' })).toThrow(ConfigError)
    expect(() => startPlan({ DATABASE_URL, FETCH_VOICES: 'no' })).toThrow(
      'FETCH_VOICES must be true or false, got "no"',
    )
  })
})
