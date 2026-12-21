import { createVerify, generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { colonForm, run } from '../../../../scripts/android/publish.ts'

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
})
const TOKEN = 'ya29.a-secret-token'
const NOW = new Date('2026-12-21T12:00:00Z')
const APP = '/androidpublisher/v3/applications/app.agenticlibrary'
const EDIT = `${APP}/edits/e1`

let root = ''
let log: string[] = []

function put(path: string, content: string) {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'folio-publish-'))
  log = []
  put('key.json', JSON.stringify({ client_email: 'publisher@example.test', private_key: privateKey }))
  put('android/version.properties', 'versionCode=3\nversionName=1.2.0\n')
  put('android/app/build/outputs/bundle/prodRelease/app-prod-release.aab', 'the bundle')
  put('android/play/en-US/whats-new.txt', 'New things.\n')
  put('android/play/de-DE/whats-new.txt', 'Neues.\n')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

type Answer = [status: number, body: unknown]
interface Sent {
  call: string
  body: unknown
  type: string | null
  authorization: string | null
}

/** Google, standing in: signs in, opens the edit `e1`, and answers the rest from `answers`, by method and path. */
function google(answers: Record<string, Answer> = {}) {
  const sent: Sent[] = []
  const all: Record<string, Answer> = {
    'POST /token': [200, { access_token: TOKEN, expires_in: 3599 }],
    [`POST ${APP}/edits`]: [200, { id: 'e1', expiryTimeSeconds: '1' }],
    [`POST ${EDIT}:commit`]: [200, { id: 'e1' }],
    [`DELETE ${EDIT}`]: [204, null],
    ...answers,
  }
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const call = `${init?.method ?? 'GET'} ${url.pathname}${url.search}`
    const headers = new Headers(init?.headers)
    const raw = init?.body
    const body =
      headers.get('content-type') === 'application/json' ? JSON.parse(String(raw)) : raw === undefined ? null : raw
    sent.push({ call, body, type: headers.get('content-type'), authorization: headers.get('authorization') })
    const [status, answer] = all[call] ?? [404, { error: { message: `Nothing at ${call}` } }]
    return new Response(status === 204 ? null : JSON.stringify(answer), { status })
  })
  return { fetch, sent, calls: () => sent.map(({ call }) => call) }
}

const publish = (server: ReturnType<typeof google>, ...argv: string[]) =>
  run(argv, {
    fetch: server.fetch as typeof fetch,
    log: (line) => log.push(line),
    env: { PLAY_SERVICE_ACCOUNT: join(root, 'key.json') },
    root,
    now: NOW,
  })

const UPLOAD = `POST /upload${EDIT}/bundles?uploadType=media`
const PUT = (track: string) => `PUT ${EDIT}/tracks/${track}`
const bodyOf = (server: ReturnType<typeof google>, call: string) =>
  server.sent.find((request) => request.call === call)?.body

describe('signing in', () => {
  it('posts a JWT signed with the account’s key, for the publishing scope and an hour', async () => {
    const server = google({ [`GET ${EDIT}/tracks`]: [200, { tracks: [] }] })
    expect(await publish(server, 'check')).toBe(0)
    const form = new URLSearchParams(String(server.sent[0]?.body))
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer')
    const [header = '', claims = '', signature = ''] = (form.get('assertion') ?? '').split('.')
    expect(createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, signature, 'base64url')).toBe(
      true,
    )
    const read = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString())
    const seconds = NOW.getTime() / 1000
    expect(read(header)).toEqual({ alg: 'RS256', typ: 'JWT' })
    expect(read(claims)).toEqual({
      iss: 'publisher@example.test',
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: 'https://oauth2.googleapis.com/token',
      iat: seconds,
      exp: seconds + 3600,
    })
    expect(server.sent[1]?.authorization).toBe(`Bearer ${TOKEN}`)
  })

  it('says why Google refused, and what a missing or odd key file needs', async () => {
    const refused = google({ 'POST /token': [400, { error: 'invalid_grant', error_description: 'Invalid JWT' }] })
    expect(await publish(refused, 'check')).toBe(1)
    expect(log.join('\n')).toContain('Invalid JWT')
    put('key.json', '{"client_email":"a"}')
    expect(await publish(google(), 'check')).toBe(1)
    expect(log.at(-1)).toContain('isn’t a service account key')
    rmSync(join(root, 'key.json'))
    expect(await publish(google(), 'check')).toBe(1)
    expect(log.at(-1)).toContain('PLAY_SERVICE_ACCOUNT')
  })
})

describe('check', () => {
  it('prints each track’s releases and leaves nothing behind', async () => {
    const releases = [{ name: '1.1.0', versionCodes: ['2'], status: 'inProgress', userFraction: 0.2 }]
    const server = google({
      [`GET ${EDIT}/tracks`]: [200, { tracks: [{ track: 'production', releases }, { track: 'internal' }] }],
    })
    expect(await publish(server, 'check')).toBe(0)
    expect(log).toContain('production: 1.1.0 (2) inProgress, 20%')
    expect(log).toContain('internal: nothing')
    expect(server.calls().at(-1)).toBe(`DELETE ${EDIT}`)
    expect(server.calls()).not.toContain(`POST ${EDIT}:commit`)
  })
})

describe('upload', () => {
  it('uploads the bundle, sets the track with the notes, then commits', async () => {
    const server = google({ [UPLOAD]: [200, { versionCode: 3 }], [PUT('internal')]: [200, {}] })
    expect(await publish(server, 'upload', '--track', 'internal')).toBe(0)
    expect(server.calls()).toEqual(['POST /token', `POST ${APP}/edits`, UPLOAD, PUT('internal'), `POST ${EDIT}:commit`])
    expect(server.sent[2]?.type).toBe('application/octet-stream')
    expect(Buffer.from(server.sent[2]?.body as Uint8Array).toString()).toBe('the bundle')
    expect(bodyOf(server, PUT('internal'))).toEqual({
      track: 'internal',
      releases: [
        {
          name: '1.2.0',
          versionCodes: ['3'],
          status: 'completed',
          releaseNotes: [
            { language: 'de-DE', text: 'Neues.' },
            { language: 'en-US', text: 'New things.' },
          ],
        },
      ],
    })
  })

  it('makes a draft, and keeps what readers have now beside it', async () => {
    const live = [
      { name: '1.1.0', versionCodes: ['2'], status: 'inProgress', userFraction: 0.2 },
      { name: '1.0.0', versionCodes: ['1'], status: 'completed' },
    ]
    const old = { name: '1.2.0', versionCodes: ['3'], status: 'draft' }
    const server = google({
      [UPLOAD]: [200, { versionCode: 3 }],
      [`GET ${EDIT}/tracks/alpha`]: [200, { track: 'alpha', releases: [old, ...live] }],
      [PUT('alpha')]: [200, {}],
    })
    expect(await publish(server, 'upload', '--track', 'alpha', '--status', 'draft')).toBe(0)
    expect(bodyOf(server, PUT('alpha'))).toEqual({
      track: 'alpha',
      releases: [expect.objectContaining({ status: 'draft', versionCodes: ['3'] }), ...live],
    })
  })

  it('refuses a bundle that isn’t the version in version.properties, and deletes the edit', async () => {
    const server = google({ [UPLOAD]: [200, { versionCode: 2 }] })
    expect(await publish(server, 'upload', '--track', 'internal')).toBe(1)
    expect(log.at(-1)).toContain('Build it again')
    expect(server.calls().at(-1)).toBe(`DELETE ${EDIT}`)
  })

  it('deletes the edit when Google refuses, and says what Google said but never the key or the token', async () => {
    const server = google({
      [UPLOAD]: [200, { versionCode: 3 }],
      [PUT('internal')]: [403, { error: { code: 403, message: `No permission with ${TOKEN}` } }],
    })
    expect(await publish(server, 'upload', '--track', 'internal')).toBe(1)
    expect(server.calls().slice(-1)).toEqual([`DELETE ${EDIT}`])
    expect(log.join('\n')).toContain('No permission')
    expect(log.join('\n')).not.toContain(TOKEN)
    expect(log.join('\n')).not.toContain('PRIVATE KEY')
  })

  it('still says what went wrong when the edit can’t be deleted', async () => {
    const server = google({
      [UPLOAD]: [500, 'an odd answer'],
      [`DELETE ${EDIT}`]: [500, { error: { message: 'Not now' } }],
    })
    expect(await publish(server, 'upload', '--track', 'internal')).toBe(1)
    expect(log.at(-1)).toContain('answered 500')
  })

  it('says to finish setup when Play takes drafts only', async () => {
    const server = google({
      [UPLOAD]: [200, { versionCode: 3 }],
      [PUT('internal')]: [200, {}],
      [`POST ${EDIT}:commit`]: [
        400,
        { error: { message: 'Only releases with status draft may be created on draft app.' } },
      ],
    })
    expect(await publish(server, 'upload', '--track', 'internal')).toBe(1)
    expect(log.at(-1)).toContain('Finish setup in Play Console, or upload with `--status draft` and roll it out there.')
  })
})

describe('promote', () => {
  const tested = {
    track: 'alpha',
    releases: [
      { name: '1.3.0', versionCodes: ['4'], status: 'draft' },
      {
        name: '1.2.0',
        versionCodes: ['3'],
        status: 'completed',
        releaseNotes: [{ language: 'en-US', text: 'New things.' }],
      },
      { name: '1.1.0', versionCodes: ['2'], status: 'completed' },
    ],
  }

  it('puts the newest released version of one track on another, for a share of readers', async () => {
    const server = google({
      [`GET ${EDIT}/tracks/alpha`]: [200, tested],
      [`GET ${EDIT}/tracks/production`]: [200, { track: 'production' }],
      [PUT('production')]: [200, {}],
    })
    expect(await publish(server, 'promote', '--from', 'alpha', '--to', 'production', '--rollout', '0.2')).toBe(0)
    expect(bodyOf(server, PUT('production'))).toEqual({
      track: 'production',
      releases: [
        {
          name: '1.2.0',
          versionCodes: ['3'],
          status: 'inProgress',
          userFraction: 0.2,
          releaseNotes: [{ language: 'en-US', text: 'New things.' }],
        },
      ],
    })
    expect(server.calls().at(-1)).toBe(`POST ${EDIT}:commit`)
  })

  it('keeps the version everyone else has during a staged release, and replaces it at the end', async () => {
    const old = { name: '1.0.0', versionCodes: ['1'], status: 'completed' }
    const running = { name: '1.2.0', versionCodes: ['3'], status: 'inProgress', userFraction: 0.2 }
    const answers: Record<string, Answer> = {
      [`GET ${EDIT}/tracks/alpha`]: [200, tested],
      [`GET ${EDIT}/tracks/production`]: [200, { track: 'production', releases: [running, old] }],
      [PUT('production')]: [200, {}],
    }
    const half = google(answers)
    await publish(half, 'promote', '--from', 'alpha', '--to', 'production', '--rollout', '0.5')
    expect(bodyOf(half, PUT('production'))).toMatchObject({
      releases: [{ versionCodes: ['3'], userFraction: 0.5 }, old],
    })
    const everyone = google(answers)
    await publish(everyone, 'promote', '--from', 'alpha', '--to', 'production', '--rollout', '1')
    const body = bodyOf(everyone, PUT('production')) as { releases: unknown[] }
    expect(body.releases).toEqual([expect.objectContaining({ versionCodes: ['3'], status: 'completed' })])
    expect(body.releases[0]).not.toHaveProperty('userFraction')
  })

  it('raises a staged release from its own track, whatever has been uploaded since', async () => {
    const running = { name: '1.2.0', versionCodes: ['3'], status: 'inProgress', userFraction: 0.2 }
    const old = { name: '1.0.0', versionCodes: ['1'], status: 'completed' }
    const server = google({
      [`GET ${EDIT}/tracks/production`]: [200, { track: 'production', releases: [old, running] }],
      [PUT('production')]: [200, {}],
    })
    expect(await publish(server, 'promote', '--from', 'production', '--to', 'production')).toBe(0)
    expect(bodyOf(server, PUT('production'))).toEqual({
      track: 'production',
      releases: [{ name: '1.2.0', versionCodes: ['3'], status: 'completed' }],
    })
  })

  it('stops when the track has nothing released', async () => {
    const server = google({ [`GET ${EDIT}/tracks/alpha`]: [200, { track: 'alpha' }] })
    expect(await publish(server, 'promote', '--from', 'alpha', '--to', 'production')).toBe(1)
    expect(log.at(-1)).toContain('alpha has no released version')
    expect(server.calls().at(-1)).toBe(`DELETE ${EDIT}`)
  })
})

describe('fingerprints', () => {
  const HEX = 'ab'.repeat(32)
  const COLONS = Array.from({ length: 32 }, () => 'AB').join(':')

  it('prints each signing key’s once, as assetlinks.json has them', async () => {
    const server = google({
      [`GET ${APP}/generatedApks/3`]: [
        200,
        { generatedApks: [{ certificateSha256Hash: HEX }, { certificateSha256Hash: HEX }] },
      ],
    })
    expect(await publish(server, 'fingerprints', '3')).toBe(0)
    expect(log).toEqual([COLONS])
  })

  it('stops when Play has made no APKs yet', async () => {
    const server = google({ [`GET ${APP}/generatedApks/3`]: [200, {}] })
    expect(await publish(server, 'fingerprints', '3')).toBe(1)
    expect(log.at(-1)).toContain('no signed APKs')
  })

  it('reads hex, colons and base64, and refuses anything that isn’t 32 bytes', () => {
    expect(colonForm(HEX)).toBe(COLONS)
    expect(colonForm(COLONS.toLowerCase())).toBe(COLONS)
    expect(colonForm(Buffer.from(HEX, 'hex').toString('base64'))).toBe(COLONS)
    expect(() => colonForm('abc')).toThrow('32 bytes')
  })
})

describe('listing', () => {
  it('sends each language’s text and replaces the pictures it has, in order', async () => {
    rmSync(join(root, 'android/play/de-DE'), { recursive: true })
    put('android/play/en-US/title.txt', 'Folio: Read and Listen\n')
    put('android/play/en-US/short.txt', 'Short.\n')
    put('android/play/en-US/full.txt', 'Full.\n\nMore.\n')
    put('android/play/en-US/images/icon.png', 'icon')
    put('android/play/en-US/images/phoneScreenshots/2.png', 'two')
    put('android/play/en-US/images/phoneScreenshots/1.png', 'one')
    const listing = `${EDIT}/listings/en-US`
    const image = (type: string) => `POST /upload${listing}/${type}?uploadType=media`
    const server = google({
      [`PUT ${listing}`]: [200, {}],
      [`DELETE ${listing}/icon`]: [200, {}],
      [`DELETE ${listing}/phoneScreenshots`]: [200, {}],
      [image('icon')]: [200, { image: {} }],
      [image('phoneScreenshots')]: [200, { image: {} }],
    })
    expect(await publish(server, 'listing')).toBe(0)
    expect(server.calls().slice(2)).toEqual([
      `PUT ${listing}`,
      `DELETE ${listing}/icon`,
      image('icon'),
      `DELETE ${listing}/phoneScreenshots`,
      image('phoneScreenshots'),
      image('phoneScreenshots'),
      `POST ${EDIT}:commit`,
    ])
    expect(bodyOf(server, `PUT ${listing}`)).toEqual({
      language: 'en-US',
      title: 'Folio: Read and Listen',
      shortDescription: 'Short.',
      fullDescription: 'Full.\n\nMore.',
    })
    const pictures = server.sent.filter(({ call }) => call === image('phoneScreenshots'))
    expect(pictures.map(({ body, type }) => [Buffer.from(body as Uint8Array).toString(), type])).toEqual([
      ['one', 'image/png'],
      ['two', 'image/png'],
    ])
  })
})

describe('the command line', () => {
  it.each([
    [[]],
    [['release']],
    [['upload']],
    [['upload', '--track', 'nightly']],
    [['upload', '--track', 'alpha', '--status', 'halted']],
    [['upload', '--track', 'alpha', '--rollout', '2']],
    [['upload', '--track', 'alpha', '--status', 'draft', '--rollout', '0.5']],
    [['promote', '--from', 'alpha']],
    [['fingerprints']],
    [['fingerprints', 'three']],
    [['check', '--force']],
  ])('refuses %j before asking Google anything', async (argv) => {
    const server = google()
    expect(await publish(server, ...argv)).toBe(2)
    expect(log.join('\n')).toContain('usage: pnpm android:publish')
    expect(server.fetch).not.toHaveBeenCalled()
  })
})
