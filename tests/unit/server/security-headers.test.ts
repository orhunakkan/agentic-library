import { describe, expect, it } from 'vitest'
import {
  contentSecurityPolicy,
  newNonce,
  openerPolicy,
  securityHeaders,
  withHeaders,
  withPagePolicy,
} from '~/server/security-headers'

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
    expect(policy, 'a feature Chromium doesn’t know makes it warn in the console').not.toContain('browsing-topics')
    expect(policy).toContain('microphone=(self)')
    expect(policy, 'a conversation with the book keeps the screen on').toContain('screen-wake-lock=(self)')
    expect(policy).not.toContain('screen-wake-lock=()')
    expect(policy).not.toMatch(/fullscreen|web-share|clipboard|publickey-credentials|translator/)
  })
})

describe('openerPolicy', () => {
  it('leaves the popup an app opens joined to it on the five pages of its sign-in, and cuts every other off', () => {
    for (const path of ['/oauth/authorize', '/login', '/login-code', '/oidc/start', '/oidc/callback'])
      expect(openerPolicy(path), path).toBe('unsafe-none')
    for (const path of ['/', '/account', '/oauth/token', '/oauth/revoke', '/login/', '/logins', '/library', '/api/mcp'])
      expect(openerPolicy(path), path).toBe('same-origin')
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

describe('contentSecurityPolicy', () => {
  const directives = (policy: string) =>
    new Map(policy.split(';').map((part) => [part.trim().split(' ')[0], part.trim().split(' ').slice(1)]))

  it('allows only this site by default, and no framing, plugins or other base', () => {
    const policy = directives(contentSecurityPolicy({ nonce: 'abc', oidcIssuer: null }))
    expect(policy.get('default-src')).toEqual(["'self'"])
    expect(policy.get('frame-ancestors')).toEqual(["'none'"])
    expect(policy.get('object-src')).toEqual(["'none'"])
    expect(policy.get('base-uri')).toEqual(["'self'"])
  })

  it('runs this site’s scripts, the inline ones carrying the nonce, and WebAssembly, but never eval', () => {
    const policy = contentSecurityPolicy({ nonce: 'abc', oidcIssuer: null })
    expect(directives(policy).get('script-src')).toEqual(["'self'", "'nonce-abc'", "'wasm-unsafe-eval'"])
    expect(policy).not.toContain("'unsafe-eval'")
  })

  it('lets workers, pictures and media come from blob: URLs, and pictures and media from data: URLs', () => {
    const policy = directives(contentSecurityPolicy({ nonce: 'abc', oidcIssuer: null }))
    expect(policy.get('worker-src')).toEqual(["'self'", 'blob:'])
    expect(policy.get('img-src')).toEqual(["'self'", 'data:', 'blob:', 'https:'])
    expect(policy.get('media-src')).toEqual(["'self'", 'data:', 'blob:'])
  })

  it('shows pictures from other sites over https, such as Open Library’s covers and pictures in repositories', () => {
    expect(directives(contentSecurityPolicy({ nonce: 'a', oidcIssuer: null })).get('img-src')).toContain('https:')
  })

  it('posts forms to this site only when there is no single sign-on', () => {
    expect(directives(contentSecurityPolicy({ nonce: 'a', oidcIssuer: null })).get('form-action')).toEqual(["'self'"])
  })

  it('lets the sign-in form’s redirects reach any https provider with single sign-on, as one can hand on to another', () => {
    expect(
      directives(contentSecurityPolicy({ nonce: 'a', oidcIssuer: 'https://id.example/realms/folio' })).get(
        'form-action',
      ),
    ).toEqual(["'self'", 'https:'])
    expect(
      directives(contentSecurityPolicy({ nonce: 'a', oidcIssuer: 'http://localhost:8080/realms/folio' })).get(
        'form-action',
      ),
    ).toEqual(["'self'", 'https:', 'http://localhost:8080'])
  })

  it('lets the consent page’s form reach an app’s address: any https one, and one on this computer', () => {
    const LOOPBACK = ['http://localhost:*', 'http://127.0.0.1:*']
    const formAction = (oidcIssuer: string | null) =>
      directives(contentSecurityPolicy({ nonce: 'a', oidcIssuer, appRedirects: true })).get('form-action')
    expect(formAction(null)).toEqual(["'self'", 'https:', ...LOOPBACK])
    expect(formAction('https://id.example/realms/folio')).toEqual(["'self'", 'https:', ...LOOPBACK])
    expect(formAction('http://id.local:8080/realms/folio')).toEqual([
      "'self'",
      'https:',
      'http://id.local:8080',
      ...LOOPBACK,
    ])
  })

  it('reports each violation to /csp-report as it happens, not batched through the Reporting API', () => {
    const policy = directives(contentSecurityPolicy({ nonce: 'a', oidcIssuer: null }))
    expect(policy.get('report-uri')).toEqual(['/csp-report'])
    expect(policy.has('report-to')).toBe(false)
  })
})

describe('newNonce', () => {
  it('is different on every request, and long enough not to be guessed', () => {
    const nonces = new Set(Array.from({ length: 100 }, () => newNonce()))
    expect(nonces.size).toBe(100)
    for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/)
  })
})

describe('withPagePolicy', () => {
  it('enforces the page’s policy in production', () => {
    const response = withPagePolicy(new Response('page'), "default-src 'self'", true)
    expect(response.headers.get('content-security-policy')).toBe("default-src 'self'")
    expect(response.headers.has('content-security-policy-report-only')).toBe(false)
  })

  it('only reports under the dev server, whose own scripts carry no nonce', () => {
    const response = withPagePolicy(new Response('page'), "default-src 'self'", false)
    expect(response.headers.get('content-security-policy-report-only')).toBe("default-src 'self'")
    expect(response.headers.has('content-security-policy')).toBe(false)
  })

  it('leaves a response that set its own policy alone, as the run-code frame does', () => {
    const own = new Response('frame', { headers: { 'content-security-policy': "default-src 'none'" } })
    const response = withPagePolicy(own, "default-src 'self'", true)
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'")
    expect(response.headers.has('content-security-policy-report-only')).toBe(false)
  })
})
