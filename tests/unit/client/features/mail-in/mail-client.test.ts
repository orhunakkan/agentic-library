import { describe, expect, it, vi } from 'vitest'
import { discardMailItem, openMailItem } from '~/client/features/mail-in/mail-client'
import type { MailOpen } from '~/shared/mail-in/contract'

const ID = '0b9e2c1a-3f4d-4e5a-8b6c-7d8e9f0a1b2c'
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

function answering(response: Response | Error) {
  const fetchMock = vi.fn(async () => {
    if (response instanceof Error) throw response
    return response
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const OPEN: MailOpen = {
  fetch: 'f1',
  finalUrl: 'mid:issue-42@weekly.example',
  html: '<p>Hello</p>',
  subject: 'Issue 42',
  sender: { name: 'The Weekly Read', address: 'editor@weekly.example' },
}

describe('openMailItem', () => {
  it('posts the id and answers the opened newsletter', async () => {
    const fetchMock = answering(json(200, OPEN))
    expect(await openMailItem(ID)).toEqual({ ok: true, value: OPEN })
    expect(fetchMock).toHaveBeenCalledWith('/account/mail/open', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: ID }),
    })
  })

  it('fails an answer without the fields it needs', async () => {
    answering(json(200, { ...OPEN, sender: 'someone' }))
    expect(await openMailItem(ID)).toMatchObject({ ok: false, problem: 'failed' })
  })

  it('reads a saved newsletter as exists, with the article', async () => {
    answering(json(409, { error: 'exists', id: 'b1' }))
    expect(await openMailItem(ID)).toMatchObject({ ok: false, failure: { problem: 'exists', existingId: 'b1' } })
  })

  it('reads an item gone from the server as exists too, as another device saved or discarded it', async () => {
    answering(json(404, { error: 'not_found' }))
    expect(await openMailItem(ID)).toMatchObject({ ok: false, problem: 'exists', failure: { problem: 'exists' } })
  })

  it('fails when the request never arrives, and says when the reader is signed out', async () => {
    answering(new TypeError('offline'))
    expect(await openMailItem(ID)).toMatchObject({ ok: false, problem: 'failed' })
    answering(json(401, { error: 'signed-out' }))
    expect(await openMailItem(ID)).toMatchObject({ ok: false, problem: 'signed_out' })
  })
})

describe('discardMailItem', () => {
  it('posts the id, and is done when it is deleted or already gone', async () => {
    const fetchMock = answering(json(200, {}))
    expect(await discardMailItem(ID)).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith('/account/mail/discard', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: ID }),
    })
    answering(json(404, { error: 'not_found' }))
    expect(await discardMailItem(ID)).toBe(true)
  })

  it('is not done when the server fails or can’t be reached', async () => {
    answering(json(500, { error: 'failed' }))
    expect(await discardMailItem(ID)).toBe(false)
    answering(new TypeError('offline'))
    expect(await discardMailItem(ID)).toBe(false)
  })
})
