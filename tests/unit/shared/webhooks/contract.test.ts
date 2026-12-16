import { describe, expect, it } from 'vitest'
import { readWebhookEvents, readWebhookUrl, WEBHOOK_EVENTS } from '~/shared/webhooks/contract'

const hosted = { allowPrivate: false }
const selfHosted = { allowPrivate: true }

const refused = (problem: 'url' | 'scheme' | 'address') => ({ ok: false, problem })

describe('the address readWebhookUrl reads', () => {
  it('keeps it as typed, trimmed, with its query and trailing slash', () => {
    for (const url of [
      'https://hooks.example.com/catch/123/',
      'https://hooks.example.com/catch?token=a%20b&x=1',
      'https://Hooks.Example.com',
      'https://hooks.example.com:8443/',
    ])
      expect(readWebhookUrl(`  ${url} `, hosted), url).toEqual({ ok: true, url })
  })

  it('takes https only, and http too when private addresses are allowed', () => {
    expect(readWebhookUrl('http://hooks.example.com/', hosted)).toEqual(refused('scheme'))
    expect(readWebhookUrl('http://homeassistant.local:8123/api/webhook/x', selfHosted)).toMatchObject({ ok: true })
    for (const text of ['ftp://hooks.example.com/', 'javascript:alert(1)', 'hooks.example.com', '', 'https://'])
      expect(readWebhookUrl(text, selfHosted), text).toEqual(refused('url'))
  })

  it('refuses a username or password, a fragment, a space, or more than 500 characters', () => {
    for (const text of [
      'https://user:pass@hooks.example.com/',
      'https://user@hooks.example.com/',
      'https://hooks.example.com/#top',
      'https://hooks.example.com/?a=1#',
      'https://hooks.example.com/a b',
      'https://hooks.example.com/a\nb',
    ])
      expect(readWebhookUrl(text, selfHosted), text).toEqual(refused('url'))
    const longest = `https://hooks.example.com/${'a'.repeat(474)}`
    expect(longest).toHaveLength(500)
    expect(readWebhookUrl(longest, hosted)).toEqual({ ok: true, url: longest })
    expect(readWebhookUrl(`${longest}a`, hosted)).toEqual(refused('url'))
  })

  it('refuses a private or loopback address unless they are allowed, and a metadata address always', () => {
    for (const text of ['https://127.0.0.1/', 'https://10.0.0.5:8000/', 'https://[::1]/', 'https://2130706433/']) {
      expect(readWebhookUrl(text, hosted), text).toEqual(refused('address'))
      expect(readWebhookUrl(text, selfHosted), text).toMatchObject({ ok: true })
    }
    for (const text of ['https://169.254.169.254/latest', 'https://[fe80::1]/'])
      expect(readWebhookUrl(text, selfHosted), text).toEqual(refused('address'))
  })
})

describe('readWebhookEvents', () => {
  it('reads the events chosen, each once, in the order the page lists them', () => {
    expect(readWebhookEvents(['article.saved', 'highlight.created', 'article.saved'])).toEqual([
      'highlight.created',
      'article.saved',
    ])
    expect(readWebhookEvents([...WEBHOOK_EVENTS])).toEqual([...WEBHOOK_EVENTS])
  })

  it('refuses none, and one a webhook can’t choose', () => {
    expect(readWebhookEvents([])).toBeNull()
    expect(readWebhookEvents(['highlight.created', 'ping'])).toBeNull()
    expect(readWebhookEvents(['highlight.created', new File([], 'x')])).toBeNull()
  })
})
