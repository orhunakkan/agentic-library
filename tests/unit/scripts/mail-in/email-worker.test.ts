import { describe, expect, it, vi } from 'vitest'
import worker, { type EmailMessage, MAX_MESSAGE_BYTES } from '../../../../scripts/mail-in/email-worker.ts'

const ENV = { FOLIO_URL: 'https://folio.example/', MAIL_IN_SECRET: 'a-mail-route-secret-of-at-least-32-characters' }
const RAW = 'From: a@example.com\r\nSubject: Hello\r\n\r\nHello there.\r\n'

/** A message as Cloudflare Email Routing hands it to the worker, recording what the worker rejects it with. */
function message(rawSize = RAW.length): EmailMessage & { rejected: string[] } {
  const rejected: string[] = []
  return {
    to: 'abcdefghijklmnopqrstuvwxyz@in.folio.example',
    raw: new Response(RAW).body as ReadableStream<Uint8Array>,
    rawSize,
    setReject: (reason: string) => rejected.push(reason),
    rejected,
  }
}

function answering(response: Response | Error) {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => {
    if (response instanceof Error) throw response
    return response
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('the email worker', () => {
  it('posts the raw message to Folio with the secret and the envelope recipient', async () => {
    const fetchMock = answering(new Response(null, { status: 202 }))
    const sent = message()
    await worker.email(sent, ENV)
    expect(sent.rejected).toEqual([])
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe('https://folio.example/mail/in')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({
      authorization: `Bearer ${ENV.MAIL_IN_SECRET}`,
      'x-folio-to': 'abcdefghijklmnopqrstuvwxyz@in.folio.example',
      'x-folio-route': 'cloudflare',
      'content-type': 'message/rfc822',
    })
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe(RAW)
  })

  it('rejects a message over 25 MiB without posting it', async () => {
    const fetchMock = answering(new Response(null, { status: 202 }))
    const sent = message(MAX_MESSAGE_BYTES + 1)
    await worker.email(sent, ENV)
    expect(sent.rejected).toEqual(['Message too large'])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    [404, 'No such address'],
    [413, 'Message too large'],
    [422, 'Message could not be read'],
    [429, 'This mailbox is full. Try again tomorrow.'],
  ])('rejects a message Folio answers %i, saying why', async (status, reason) => {
    answering(new Response(null, { status }))
    const sent = message()
    await worker.email(sent, ENV)
    expect(sent.rejected).toEqual([reason])
  })

  it('rejects a message Folio refuses as unverified, and retries any other 403, such as a proxy’s', async () => {
    answering(new Response(JSON.stringify({ error: 'unverified' }), { status: 403 }))
    const refused = message()
    await worker.email(refused, ENV)
    expect(refused.rejected).toEqual(['Sender not verified'])
    for (const body of ['<html>Forbidden</html>', JSON.stringify({ error: 'forbidden' }), '']) {
      answering(new Response(body, { status: 403 }))
      const sent = message()
      await expect(worker.email(sent, ENV)).rejects.toThrow('403')
      expect(sent.rejected).toEqual([])
    }
  })

  it.each([401, 500, 502])('throws on %i, so the message isn’t accepted and the sender tries again', async (status) => {
    answering(new Response(null, { status }))
    const sent = message()
    await expect(worker.email(sent, ENV)).rejects.toThrow(String(status))
    expect(sent.rejected).toEqual([])
  })

  it('throws when Folio can’t be reached, so the sender tries again', async () => {
    answering(new TypeError('network'))
    await expect(worker.email(message(), ENV)).rejects.toThrow()
  })
})
