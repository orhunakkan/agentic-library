import { describe, expect } from 'vitest'
import { ipOverLimit, recordEvent } from '~/server/audit'
import { SIGNUP_IP_LIMIT } from '~/server/rate-limit'
import { it, raw } from '../../support/server/db-test'

const IP = '203.0.113.7'

const requestFrom = (ip: string) => recordEvent(raw, 'signup.requested', { ip })

describe('ipOverLimit', () => {
  it('is over once an IP has made the event as often as the limit allows in its window', async () => {
    for (let i = 1; i < SIGNUP_IP_LIMIT.max; i++) await requestFrom(IP)
    expect(await ipOverLimit(raw, IP, 'signup.requested', SIGNUP_IP_LIMIT)).toBe(false)
    await requestFrom(IP)
    expect(await ipOverLimit(raw, IP, 'signup.requested', SIGNUP_IP_LIMIT)).toBe(true)
  })

  it('counts only that event from that IP, and only inside the window', async () => {
    for (let i = 0; i < SIGNUP_IP_LIMIT.max; i++) await requestFrom(IP)
    expect(await ipOverLimit(raw, '198.51.100.1', 'signup.requested', SIGNUP_IP_LIMIT)).toBe(false)
    expect(await ipOverLimit(raw, IP, 'password.reset_requested', SIGNUP_IP_LIMIT)).toBe(false)
    await raw`update audit_events set at = now() - interval '61 minutes'`
    expect(await ipOverLimit(raw, IP, 'signup.requested', SIGNUP_IP_LIMIT)).toBe(false)
  })
})
