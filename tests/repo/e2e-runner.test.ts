import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildPlaywrightEnv,
  buildServerEnv,
  createE2eTempRoot,
  e2eDatabaseUrl,
  isBuildStale,
  splitRunnerArgs,
} from '../e2e/run.ts'
import { startStubServer } from '../e2e/support/stub-server.ts'
import { anthropicKey } from '../stubs/anthropic-stub.ts'
import { readwiseKey } from '../stubs/readwise-stub.ts'

describe('e2eDatabaseUrl', () => {
  it('replaces the trailing _test suffix with _e2e_test while keeping the rest of the URL', () => {
    expect(e2eDatabaseUrl('postgres://postgres:postgres@127.0.0.1:5432/agentic_test')).toBe(
      'postgres://postgres:postgres@127.0.0.1:5432/agentic_e2e_test',
    )
    expect(e2eDatabaseUrl('postgres://postgres:postgres@db:5432/folio_test?sslmode=disable')).toBe(
      'postgres://postgres:postgres@db:5432/folio_e2e_test?sslmode=disable',
    )
  })

  it('keeps an already _e2e_test URL unchanged instead of doubling the suffix', () => {
    expect(e2eDatabaseUrl('postgres://postgres:postgres@127.0.0.1:5432/agentic_e2e_test')).toBe(
      'postgres://postgres:postgres@127.0.0.1:5432/agentic_e2e_test',
    )
  })

  it('refuses a database whose name does not end in _test', () => {
    expect(() => e2eDatabaseUrl('postgres://postgres:postgres@127.0.0.1:5432/agentic')).toThrow(/must end in _test/)
  })
})

describe('splitRunnerArgs', () => {
  it('defaults to auto build mode and forwards Playwright flags unchanged', () => {
    expect(splitRunnerArgs(['--grep', '@smoke', '--repeat-each=3', 'tests/e2e/anchor.e2e.test.ts'])).toEqual({
      buildMode: 'auto',
      playwrightArgs: ['--grep', '@smoke', '--repeat-each=3', 'tests/e2e/anchor.e2e.test.ts'],
    })
  })

  it('extracts --no-build and --build while preserving other flags in order', () => {
    expect(splitRunnerArgs(['--no-build', '--grep', '@smoke'])).toEqual({
      buildMode: 'skip',
      playwrightArgs: ['--grep', '@smoke'],
    })
    expect(splitRunnerArgs(['--grep', '@smoke', '--build'])).toEqual({
      buildMode: 'force',
      playwrightArgs: ['--grep', '@smoke'],
    })
  })

  it('stops interpreting runner flags after --', () => {
    expect(splitRunnerArgs(['--', '--no-build', '--grep', '@smoke'])).toEqual({
      buildMode: 'auto',
      playwrightArgs: ['--no-build', '--grep', '@smoke'],
    })
  })
})

describe('isBuildStale', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  function tempTree(): string {
    const dir = mkdtempSync(join(tmpdir(), 'folio-stale-test-'))
    dirs.push(dir)
    return dir
  }

  it('returns true when the built entry file does not exist', () => {
    const dir = tempTree()
    const src = join(dir, 'src')
    mkdirSync(src)
    writeFileSync(join(src, 'index.ts'), 'export const x = 1\n')
    expect(isBuildStale(join(dir, 'dist/server/server.js'), [src])).toBe(true)
  })

  it('returns false when the built entry is newer than all watched files', () => {
    const dir = tempTree()
    const src = join(dir, 'src')
    const nested = join(src, 'nested')
    mkdirSync(nested, { recursive: true })
    const sourceFile = join(nested, 'app.ts')
    const serveFile = join(dir, 'serve.ts')
    const distFile = join(dir, 'server.js')
    writeFileSync(sourceFile, 'export const a = 1\n')
    writeFileSync(serveFile, 'export const b = 2\n')
    writeFileSync(distFile, 'console.log("built")\n')
    const older = new Date(1_700_000_000_000)
    const newer = new Date(1_700_000_060_000)
    utimesSync(sourceFile, older, older)
    utimesSync(serveFile, older, older)
    utimesSync(distFile, newer, newer)
    expect(isBuildStale(distFile, [src, serveFile])).toBe(false)
  })

  it('returns true when any watched source file is newer than the built entry', () => {
    const dir = tempTree()
    const src = join(dir, 'src')
    const nested = join(src, 'nested')
    mkdirSync(nested, { recursive: true })
    const sourceFile = join(nested, 'app.ts')
    const distFile = join(dir, 'server.js')
    writeFileSync(sourceFile, 'export const a = 1\n')
    writeFileSync(distFile, 'console.log("built")\n')
    const older = new Date(1_700_000_000_000)
    const newer = new Date(1_700_000_060_000)
    utimesSync(distFile, older, older)
    utimesSync(sourceFile, newer, newer)
    expect(isBuildStale(distFile, [src])).toBe(true)
  })
})

describe('buildServerEnv and buildPlaywrightEnv', () => {
  it('filters out non-allowlisted parent env vars such as ERROR_REPORTING_DSN and TRANSCRIPTION_URL', () => {
    const parentEnv: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
      HOME: '/home/tester',
      TZ: 'UTC',
      CI: 'true',
      PLAYWRIGHT_BROWSERS_PATH: '/opt/pw',
      ERROR_REPORTING_DSN: 'https://sentry.invalid',
      TRANSCRIPTION_URL: 'https://tx.invalid',
      OPENAI_API_BASE: 'https://evil.invalid',
    }

    const serverEnv = buildServerEnv(parentEnv, { NODE_ENV: 'test', PORT: '4000' })
    expect(serverEnv).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/tester',
      TZ: 'UTC',
      CI: 'true',
      NODE_ENV: 'test',
      PORT: '4000',
    })
    expect(serverEnv.ERROR_REPORTING_DSN).toBeUndefined()
    expect(serverEnv.TRANSCRIPTION_URL).toBeUndefined()
    expect(serverEnv.OPENAI_API_BASE).toBeUndefined()
    expect(serverEnv.PLAYWRIGHT_BROWSERS_PATH).toBeUndefined()

    const playwrightEnv = buildPlaywrightEnv(parentEnv, { E2E_BASE_URL: 'http://127.0.0.1:4000' })
    expect(playwrightEnv).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/tester',
      TZ: 'UTC',
      CI: 'true',
      PLAYWRIGHT_BROWSERS_PATH: '/opt/pw',
      E2E_BASE_URL: 'http://127.0.0.1:4000',
    })
    expect(playwrightEnv.ERROR_REPORTING_DSN).toBeUndefined()
    expect(playwrightEnv.TRANSCRIPTION_URL).toBeUndefined()
  })
})

describe('createE2eTempRoot', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('creates an isolated per-run directory under <root>/.vitest/e2e-tmp', () => {
    const root = mkdtempSync(join(tmpdir(), 'folio-e2e-root-test-'))
    dirs.push(root)
    const first = createE2eTempRoot(root)
    const second = createE2eTempRoot(root)
    expect(first.startsWith(join(root, '.vitest', 'e2e-tmp', 'run-'))).toBe(true)
    expect(second.startsWith(join(root, '.vitest', 'e2e-tmp', 'run-'))).toBe(true)
    expect(first).not.toBe(second)
  })
})

describe('startStubServer', () => {
  it('routes external service prefixes, dynamic OIDC discovery, control endpoints and fixture files', async () => {
    const stub = await startStubServer()
    try {
      const anthropicRes = await fetch(`${stub.url}/anthropic/v1/models`, {
        headers: { 'x-api-key': anthropicKey() },
      })
      expect(anthropicRes.status).toBe(200)

      const discoveryRes = await fetch(`${stub.url}/oidc/.well-known/openid-configuration`)
      expect(discoveryRes.status).toBe(200)
      const discovery: unknown = await discoveryRes.json()
      expect(discovery).toMatchObject({
        issuer: `${stub.url}/oidc`,
        authorization_endpoint: `${stub.url}/oidc/authorize`,
        token_endpoint: `${stub.url}/oidc/token`,
      })

      const claimsRes = await fetch(`${stub.url}/__stub/oidc/claims`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sub: 'sub-e2e', email: 'e2e@example.test', email_verified: true }),
      })
      expect(claimsRes.status).toBe(200)

      const resetRes = await fetch(`${stub.url}/__stub/oidc/reset`, { method: 'POST' })
      expect(resetRes.status).toBe(204)

      const readwiseRes = await fetch(`${stub.url}/readwise/api/v2/auth/`, {
        headers: { authorization: `Token ${readwiseKey()}` },
      })
      expect(readwiseRes.status).toBe(204)

      const articleRes = await fetch(`${stub.url}/articles/blog.html`)
      expect(articleRes.status).toBe(200)
      expect(articleRes.headers.get('content-type')).toBe('text/html; charset=utf-8')

      const feedRes = await fetch(`${stub.url}/feeds/rss2.xml`)
      expect(feedRes.status).toBe(200)
      expect(feedRes.headers.get('content-type')).toBe('application/xml; charset=utf-8')

      const feedPostRes = await fetch(`${stub.url}/posts/tea`)
      expect(feedPostRes.status).toBe(200)
      expect(feedPostRes.headers.get('content-type')).toBe('text/html; charset=utf-8')

      const mcpClientRes = await fetch(`${stub.url}/__stub/mcp-client.json`)
      expect(mcpClientRes.status).toBe(200)
      expect(await mcpClientRes.json()).toEqual({
        client_id: `${stub.url}/__stub/mcp-client.json`,
        client_name: 'Stub MCP Client',
        redirect_uris: [`${stub.url}/__stub/mcp-callback`],
        token_endpoint_auth_method: 'none',
      })

      const mcpCallbackRes = await fetch(`${stub.url}/__stub/mcp-callback?code=abc`)
      expect(mcpCallbackRes.status).toBe(200)
      expect(mcpCallbackRes.headers.get('content-type')).toBe('text/html; charset=utf-8')

      const traversalRes = await fetch(`${stub.url}/articles/..%2F..%2Fpackage.json`)
      expect(traversalRes.status).toBe(404)
    } finally {
      await stub.close()
    }
  })

  it('isolates concurrent OIDC claims per caller cookie so parallel tests do not clobber each other', async () => {
    const stub = await startStubServer()
    try {
      const firstClaimsRes = await fetch(`${stub.url}/__stub/oidc/claims`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sub: 'sub-worker-a', email: 'a@e2e.test', email_verified: true }),
      })
      expect(firstClaimsRes.status).toBe(200)
      const firstCookie = firstClaimsRes.headers.get('set-cookie')?.split(';')[0] ?? ''
      expect(firstCookie).toContain('__e2e_oidc_claims=')

      /** A second caller overwrites the default claims before the first caller authorizes. */
      const secondClaimsRes = await fetch(`${stub.url}/__stub/oidc/claims`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sub: 'sub-worker-b', email: 'b@e2e.test', email_verified: true }),
      })
      expect(secondClaimsRes.status).toBe(200)

      /** First caller sends its cookie on /oidc/authorize and must still receive sub-worker-a in its ID token. */
      const verifier = 'e2e-parallel-verifier-012345678901234567890123'
      const { createHash } = await import('node:crypto')
      const challenge = createHash('sha256').update(verifier).digest('base64url')
      const authParams = new URLSearchParams({
        client_id: 'folio-test',
        response_type: 'code',
        scope: 'openid email profile',
        redirect_uri: 'http://127.0.0.1:9999/oidc/callback',
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'state-a',
        nonce: 'nonce-a',
      })
      const authRes = await fetch(`${stub.url}/oidc/authorize?${authParams.toString()}`, {
        redirect: 'manual',
        headers: { cookie: firstCookie },
      })
      expect(authRes.status).toBe(302)
      const code = new URL(authRes.headers.get('location') ?? '').searchParams.get('code') ?? ''
      expect(code).not.toBe('')

      const tokenRes = await fetch(`${stub.url}/oidc/token`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          authorization: `Basic ${Buffer.from('folio-test:folio-test-secret').toString('base64')}`,
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: 'http://127.0.0.1:9999/oidc/callback',
          code_verifier: verifier,
        }),
      })
      expect(tokenRes.status).toBe(200)
      const tokenBody: unknown = await tokenRes.json()
      expect(typeof tokenBody === 'object' && tokenBody !== null && 'id_token' in tokenBody).toBe(true)
      const idToken = (tokenBody as { id_token: string }).id_token
      const payload: unknown = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8'))
      expect(payload).toMatchObject({ sub: 'sub-worker-a', email: 'a@e2e.test' })
    } finally {
      await stub.close()
    }
  })
})
