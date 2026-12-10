import { describe, expect, it } from 'vitest'
import { securityHeaders, withHeaders } from '~/server/security-headers'

describe('securityHeaders', () => {
  it('sends HSTS for an https: origin, for a year and the subdomains, without preload', () => {
    expect(securityHeaders('https://agenticlibrary.app')['strict-transport-security']).toBe(
      'max-age=31536000; includeSubDomains',
    )
  })

  it('sends no HSTS for an http: origin, which would lock a local copy out', () => {
    expect(securityHeaders('http://localhost:3000')).not.toHaveProperty('strict-transport-security')
  })

  it('turns off sniffing and framing, and trims the referrer to the origin elsewhere', () => {
    expect(securityHeaders('http://localhost:3000')).toMatchObject({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'cross-origin-opener-policy': 'same-origin',
    })
  })

  it('denies the browser features Folio doesn’t use, and keeps the microphone for asking by voice', () => {
    const policy = securityHeaders('http://localhost:3000')['permissions-policy'] ?? ''
    for (const feature of ['camera', 'geolocation', 'payment', 'usb', 'display-capture'])
      expect(policy).toContain(`${feature}=()`)
    expect(policy).toContain('microphone=(self)')
    expect(policy).not.toMatch(/fullscreen|web-share|clipboard|publickey-credentials|translator/)
  })
})

describe('withHeaders', () => {
  it('adds each header the response doesn’t already have, keeping the ones it has', () => {
    const response = new Response('page', { headers: { 'referrer-policy': 'strict-origin' } })
    const result = withHeaders(response, {
      'referrer-policy': 'strict-origin-when-cross-origin',
      'x-frame-options': 'DENY',
    })
    expect(result.headers.get('referrer-policy')).toBe('strict-origin')
    expect(result.headers.get('x-frame-options')).toBe('DENY')
  })

  it('replaces the headers the response has when told to', () => {
    const response = new Response('wasm', { headers: { 'content-type': 'application/octet-stream' } })
    expect(withHeaders(response, { 'content-type': 'application/wasm' }, true).headers.get('content-type')).toBe(
      'application/wasm',
    )
  })

  it('copies a response whose headers can’t be changed, keeping its status and body', async () => {
    const redirect = Response.redirect('http://localhost:3000/library', 303)
    const result = withHeaders(redirect, { 'x-frame-options': 'DENY' })
    expect(result.status).toBe(303)
    expect(result.headers.get('location')).toBe('http://localhost:3000/library')
    expect(result.headers.get('x-frame-options')).toBe('DENY')
    expect(await result.text()).toBe('')
  })
})
