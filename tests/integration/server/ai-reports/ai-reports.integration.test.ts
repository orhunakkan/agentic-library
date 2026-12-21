import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, vi } from 'vitest'
import { aiReportsTo, handleAiReport } from '~/server/ai-reports/actions'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { AI_REPORT_LIMIT } from '~/server/rate-limit'
import { it, raw } from '../../../support/server/db-test'
import { fillPace } from '../../../support/server/pace'
import { signedInReader } from '../../../support/server/users'

const config = getConfig()
const { mail, siteContact } = config
const CONTACT = 'owner@folio.test'
let dir = ''

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'folio-ai-reports-'))
  config.mail = { transport: 'capture', from: 'Folio <no-reply@folio.test>', dir }
  config.siteContact = { kind: 'email', value: CONTACT }
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})
afterAll(async () => {
  config.mail = mail
  config.siteContact = siteContact
  await closeDb()
})

const REPORT = { surface: 'ask', reason: 'false', answer: 'The moon is made of cheese.', comment: 'It is rock.' }

const report = (cookie: string | null, body: unknown = REPORT, origin = config.appOrigin) =>
  handleAiReport(
    new Request(`${config.appOrigin}/account/ai-reports`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  )

const answer = async (response: Response) => [response.status, await response.json()]

const sent = () =>
  readdirSync(dir).map(
    (name) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as { to: string; kind: string; text: string },
  )

const events = (userId: number) =>
  raw<{ detail: unknown }[]>`
    select detail from audit_events where event = 'ai.reported' and user_id = ${userId} order by at, id`

describe('POST /account/ai-reports', () => {
  it('needs a session, and a request from the site’s own pages', async () => {
    expect(await answer(await report(null))).toEqual([401, { error: 'signed_out' }])
    const { cookie } = await signedInReader(getDb())
    expect((await report(cookie, REPORT, 'https://evil.example')).status).toBe(403)
    expect(sent()).toEqual([])
  })

  it('emails the report to the site’s contact without saying who sent it', async () => {
    const { user, cookie } = await signedInReader(getDb())
    await raw`update users set ai_model = 'claude-opus-5-5' where id = ${user.id}`
    expect(await answer(await report(cookie))).toEqual([201, { sent: true }])
    const [message, ...others] = sent()
    expect(others).toEqual([])
    expect(message).toMatchObject({ to: CONTACT, kind: 'ai-report' })
    expect(message?.text).toContain(REPORT.answer)
    expect(message?.text).toContain(REPORT.comment)
    expect(message?.text).toContain('claude-opus-5-5')
    expect(message?.text).not.toContain(user.username)
  })

  it('names the model of the reader’s own endpoint, not its address', async () => {
    const { user, cookie } = await signedInReader(getDb())
    await raw`
      insert into ai_endpoints (user_id, base_url, model, context_tokens)
      values (${user.id}, 'https://models.example/v1', 'qwen3:8b', 32000)`
    await raw`update users set ai_model = 'compatible' where id = ${user.id}`
    expect((await report(cookie)).status).toBe(201)
    expect(sent()[0]?.text).toContain('qwen3:8b')
    expect(sent()[0]?.text).not.toContain('models.example')
  })

  it('records the surface and the reason only', async () => {
    const { user, cookie } = await signedInReader(getDb())
    await report(cookie)
    expect(await events(user.id)).toEqual([{ detail: { surface: 'ask', reason: 'false' } }])
  })

  it('refuses a body it can’t read', async () => {
    const { cookie } = await signedInReader(getDb())
    expect(await answer(await report(cookie, { ...REPORT, reason: 'rude' }))).toEqual([400, { error: 'invalid' }])
    expect(sent()).toEqual([])
  })

  it('stops at the limit, saying when the next is taken', async () => {
    const { user, cookie } = await signedInReader(getDb())
    await fillPace('ai-report', String(user.id), AI_REPORT_LIMIT.max - 1)
    expect((await report(cookie)).status).toBe(201)
    expect(await answer(await report(cookie))).toEqual([429, { error: 'limited', retryAt: expect.any(String) }])
    expect(sent()).toHaveLength(1)
  })

  it('is unavailable with mail off or no email contact, and records nothing', async () => {
    const { user, cookie } = await signedInReader(getDb())
    config.siteContact = { kind: 'url', value: 'https://folio.test/contact' }
    expect(await answer(await report(cookie))).toEqual([503, { error: 'unavailable' }])
    config.siteContact = { kind: 'email', value: CONTACT }
    config.mail = null
    expect(await answer(await report(cookie))).toEqual([503, { error: 'unavailable' }])
    expect(await events(user.id)).toEqual([])
  })

  it('is unavailable when the mail can’t be sent, and records nothing', async () => {
    const { user, cookie } = await signedInReader(getDb())
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const blocked = join(dir, 'a-file')
    writeFileSync(blocked, 'not a folder')
    config.mail = { transport: 'capture', from: 'Folio <no-reply@folio.test>', dir: blocked }
    expect(await answer(await report(cookie))).toEqual([503, { error: 'unavailable' }])
    expect(await events(user.id)).toEqual([])
  })
})

describe('aiReportsTo', () => {
  it('is the contact’s address, only with mail on and an email contact', () => {
    expect(aiReportsTo()).toBe(CONTACT)
    config.siteContact = { kind: 'url', value: 'https://folio.test/contact' }
    expect(aiReportsTo()).toBeNull()
    config.siteContact = null
    expect(aiReportsTo()).toBeNull()
    config.siteContact = { kind: 'email', value: CONTACT }
    config.mail = null
    expect(aiReportsTo()).toBeNull()
  })
})
