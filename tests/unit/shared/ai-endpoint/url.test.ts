import { describe, expect, it } from 'vitest'
import { type EndpointUrlOptions, MAX_ENDPOINT_URL_LENGTH, readEndpointUrl } from '~/shared/ai-endpoint/url'

const hosted = { allowPrivate: false }
const selfHosted = { allowPrivate: true }

/** The base URL `readEndpointUrl` reads from `text`, or null when it refuses it. */
function baseUrl(text: string, options: EndpointUrlOptions): URL | null {
  const read = readEndpointUrl(text, options)
  return read.ok ? read.url : null
}

describe('the base URL readEndpointUrl reads', () => {
  it('reads a base as providers document it, trimmed, with trailing slashes dropped', () => {
    expect(baseUrl('https://openrouter.ai/api/v1', hosted)?.href).toBe('https://openrouter.ai/api/v1')
    expect(baseUrl('  https://openrouter.ai/api/v1//  ', hosted)?.href).toBe('https://openrouter.ai/api/v1')
    expect(baseUrl('https://models.example.com:8443/v1/', hosted)?.href).toBe('https://models.example.com:8443/v1')
    expect(baseUrl('https://models.example.com/', hosted)?.href).toBe('https://models.example.com/')
  })

  it('takes https only on a hosted server, and http too when private addresses are allowed', () => {
    expect(baseUrl('http://models.example.com/v1', hosted)).toBeNull()
    expect(baseUrl('http://localhost:11434/v1', selfHosted)?.href).toBe('http://localhost:11434/v1')
    for (const text of [
      'ftp://models.example.com/v1',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'models.example.com',
    ])
      expect(baseUrl(text, selfHosted), text).toBeNull()
  })

  it('refuses a username or password, a query, a fragment, or more than 500 characters', () => {
    for (const text of [
      'https://user:pass@models.example.com/v1',
      'https://user@models.example.com/v1',
      'https://models.example.com/v1?key=1',
      'https://models.example.com/v1?',
      'https://models.example.com/v1#top',
      'https://models.example.com/v1#',
      '',
      '   ',
      'https://',
    ])
      expect(baseUrl(text, selfHosted), text).toBeNull()
    const longest = `https://models.example.com/${'a'.repeat(MAX_ENDPOINT_URL_LENGTH - 27)}`
    expect(longest).toHaveLength(MAX_ENDPOINT_URL_LENGTH)
    expect(baseUrl(longest, hosted)).not.toBeNull()
    expect(baseUrl(`${longest}a`, hosted)).toBeNull()
  })

  it('refuses private, loopback and metadata address literals on a hosted server', () => {
    for (const text of [
      'https://127.0.0.1/v1',
      'https://10.0.0.5:8000/v1',
      'https://192.168.1.20/v1',
      'https://[::1]/v1',
      'https://[fd00::5]/v1',
      'https://169.254.169.254/v1',
      'https://[::ffff:127.0.0.1]/v1',
    ])
      expect(baseUrl(text, hosted), text).toBeNull()
    expect(baseUrl('https://93.184.216.34/v1', hosted)?.href).toBe('https://93.184.216.34/v1')
  })

  it('takes private and loopback literals when allowed, but never link-local or reserved ones', () => {
    for (const text of [
      'http://127.0.0.1:11434/v1',
      'http://10.0.0.5:8000/v1',
      'http://192.168.1.20:1234/v1',
      'http://[::1]:8080/v1',
      'http://[fd00::5]/v1',
    ])
      expect(baseUrl(text, selfHosted)?.href, text).toBe(text)
    for (const text of [
      'http://169.254.169.254/latest',
      'http://[fe80::1]/v1',
      'http://0.0.0.0:11434/v1',
      'http://224.0.0.1/v1',
      'http://240.0.0.1/v1',
      'http://[::ffff:169.254.169.254]/v1',
    ])
      expect(baseUrl(text, selfHosted), text).toBeNull()
  })
})

describe('readEndpointUrl', () => {
  it('answers the URL, or why it can’t be used', () => {
    expect(readEndpointUrl('https://openrouter.ai/api/v1/', hosted)).toEqual({
      ok: true,
      url: new URL('https://openrouter.ai/api/v1'),
    })
    expect(readEndpointUrl('http://models.example.com/v1', hosted)).toEqual({ ok: false, problem: 'scheme' })
    expect(readEndpointUrl('https://10.0.0.5/v1', hosted)).toEqual({ ok: false, problem: 'address' })
    expect(readEndpointUrl('http://169.254.169.254/v1', selfHosted)).toEqual({ ok: false, problem: 'address' })
    expect(readEndpointUrl('ftp://models.example.com', selfHosted)).toEqual({ ok: false, problem: 'url' })
    expect(readEndpointUrl('not a url', selfHosted)).toEqual({ ok: false, problem: 'url' })
    expect(readEndpointUrl('https://models.example.com/v1?x=1', selfHosted)).toEqual({ ok: false, problem: 'url' })
  })
})
