import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { APIRequestContext, Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'

const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))
const MCP_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
}

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate)
}

/** Extracts the final JSON-RPC message from either a JSON body or an SSE stream body. */
function parseMcpBody(raw: string): Record<string, unknown> {
  const sseDataLines = raw
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => line.slice('data: '.length))
  const parsed: unknown = JSON.parse(sseDataLines.at(-1) ?? raw)
  if (!isRecord(parsed)) throw new Error(`Expected JSON-RPC object, received: ${raw}`)
  return parsed
}

/** Imports `field-notes.epub` through `/account/books` so the user has an owned private book. */
async function importFieldNotes(page: Page): Promise<void> {
  await page.goto('/account/books')
  await page.getByLabel('Choose book files').setInputFiles(FIELD_NOTES_EPUB)
  const saveButton = page.getByRole('button', { name: 'Save to my shelf' })
  await expect(saveButton).toBeEnabled()
  await saveButton.click()
  await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()
}

/** Creates an access token inside `/account`'s Access tokens section and returns its shown-once secret. */
async function createAccessToken(
  page: Page,
  options: { name: string; scope: 'Read only' | 'Read and write'; password: string },
): Promise<string> {
  const tokensSection = page.getByRole('region', { name: 'Access tokens' })
  await tokensSection.getByRole('button', { name: 'Make a token' }).click()

  const form = tokensSection.getByRole('form', { name: 'Make an access token' })
  await form.getByLabel('Name').fill(options.name)
  await form.getByRole('radio', { name: options.scope }).check()
  await form.getByLabel('Current password').fill(options.password)
  await form.getByRole('button', { name: 'Make token', exact: true }).click()

  const tokenInput = tokensSection.getByLabel('Your new access token')
  await expect(tokenInput).toBeVisible()
  const secret = await tokenInput.inputValue()
  expect(secret).not.toBe('')
  await tokensSection.getByRole('button', { name: 'Done', exact: true }).click()
  return secret
}

/** Sends a JSON-RPC request to `/api/mcp` with optional Bearer authorization. */
async function postMcp(
  requestContext: APIRequestContext,
  body: Record<string, unknown>,
  bearer?: string,
): Promise<{ status: number; text: string }> {
  const headers: Record<string, string> = bearer
    ? { ...MCP_HEADERS, authorization: `Bearer ${bearer}` }
    : { ...MCP_HEADERS }
  const response = await requestContext.post('/api/mcp', {
    headers,
    data: JSON.stringify(body),
  })
  return { status: response.status(), text: await response.text() }
}

test.describe('public API tokens, MCP OAuth and OPDS', () => {
  test('enforces Personal Access Token read/write scopes, creates UI-visible highlights, and revokes tokens @smoke', async ({
    page,
    request,
    seedUser,
  }) => {
    const user = await seedUser()
    await user.signIn(page)
    await importFieldNotes(page)

    await page.goto('/account')
    const readOnlyToken = await createAccessToken(page, {
      name: 'Read-only script',
      scope: 'Read only',
      password: user.password,
    })
    const readWriteToken = await createAccessToken(page, {
      name: 'Read-write script',
      scope: 'Read and write',
      password: user.password,
    })

    /** Read-only token reads the user's books (200) and is refused (403) on write endpoints. */
    const booksResponse = await request.get('/api/v1/books', {
      headers: { authorization: `Bearer ${readOnlyToken}` },
    })
    expect(booksResponse.status(), 'read-only PAT must be allowed to read GET /api/v1/books').toBe(200)
    const booksBody: unknown = await booksResponse.json()
    expect(booksBody, 'GET /api/v1/books must return an object with an items array').toMatchObject({
      items: expect.any(Array),
    })
    const items = isRecord(booksBody) && Array.isArray(booksBody.items) ? booksBody.items : []
    const fieldNotes = items.find((item) => isRecord(item) && item.title === 'Field Notes')
    expect(fieldNotes, 'Field Notes must appear in GET /api/v1/books items').toMatchObject({
      title: 'Field Notes',
      book: expect.any(String),
    })
    const fieldNotesSlug = isRecord(fieldNotes) && typeof fieldNotes.book === 'string' ? fieldNotes.book : ''
    expect(fieldNotesSlug, 'Field Notes entry must have a non-empty book slug').not.toBe('')

    const highlightNote = 'Saved via read-and-write PAT'
    const highlightText = 'Lighthouse keepers begin here'

    const refusedHighlight = await request.post('/api/v1/highlights', {
      headers: { authorization: `Bearer ${readOnlyToken}` },
      data: { book: fieldNotesSlug, text: highlightText, note: highlightNote },
    })
    expect(refusedHighlight.status(), 'read-only PAT must be refused when creating a highlight').toBe(403)

    const refusedShelf = await request.post('/api/v1/shelves', {
      headers: { authorization: `Bearer ${readOnlyToken}` },
      data: { name: 'Blocked Shelf' },
    })
    expect(refusedShelf.status(), 'read-only PAT must be refused when creating a shelf').toBe(403)

    /** Read-and-write token creates a highlight that renders on /account/highlights. */
    const createdHighlight = await request.post('/api/v1/highlights', {
      headers: { authorization: `Bearer ${readWriteToken}` },
      data: { book: fieldNotesSlug, text: highlightText, note: highlightNote },
    })
    expect([200, 201]).toContain(createdHighlight.status())

    await page.goto('/account/highlights')
    await page.getByRole('link', { name: 'Field Notes' }).click()
    await expect(page.getByText(highlightText)).toBeVisible()
    await expect(page.getByText(highlightNote)).toBeVisible()

    /** Revoke the read-and-write token on /account and verify subsequent API calls fail with 401. */
    await page.goto('/account')
    const tokensSection = page.getByRole('region', { name: 'Access tokens' })
    await tokensSection.getByRole('button', { name: /^Revoke Read-write script/ }).click()
    await expect(tokensSection.getByText('Access token revoked.')).toBeVisible()

    const afterRevoke = await request.get('/api/v1/books', {
      headers: { authorization: `Bearer ${readWriteToken}` },
    })
    expect(afterRevoke.status()).toBe(401)
  })

  test('completes MCP OAuth PKCE consent, calls MCP tools with Bearer auth, rejects cookie-only auth, and disconnects', async ({
    page,
    request,
    seedUser,
    stubUrl,
    baseURL,
  }) => {
    if (!baseURL) throw new Error('baseURL is required for MCP OAuth resource validation')
    const user = await seedUser()
    await user.signIn(page)
    await importFieldNotes(page)

    const clientId = `${stubUrl}/__stub/mcp-client.json`
    const redirectUri = `${stubUrl}/__stub/mcp-callback`
    const mcpResource = `${baseURL}/api/mcp`
    const codeVerifier = randomBytes(32).toString('base64url')
    const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
    const oauthState = randomBytes(16).toString('hex')

    const authorizeUrl = new URL('/oauth/authorize', baseURL)
    authorizeUrl.searchParams.set('client_id', clientId)
    authorizeUrl.searchParams.set('redirect_uri', redirectUri)
    authorizeUrl.searchParams.set('response_type', 'code')
    authorizeUrl.searchParams.set('code_challenge', codeChallenge)
    authorizeUrl.searchParams.set('code_challenge_method', 'S256')
    authorizeUrl.searchParams.set('state', oauthState)
    authorizeUrl.searchParams.set('scope', 'read write')
    authorizeUrl.searchParams.set('resource', mcpResource)

    /** Open the OAuth consent page, confirm the stub client details, and approve with the user's password. */
    await page.goto(authorizeUrl.toString())
    const main = page.getByRole('main')
    await expect(main.getByRole('heading', { level: 1, name: /wants to connect to your Folio library/ })).toBeVisible()
    await expect(main.getByText('Stub MCP Client')).toBeVisible()
    await expect(main.getByText(user.username)).toBeVisible()

    await page.getByLabel('Current password').fill(user.password)
    await page.getByRole('button', { name: 'Allow', exact: true }).click()

    await expect(page).toHaveURL(new RegExp(`^${redirectUri.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\?`))
    const callbackUrl = new URL(page.url())
    expect(callbackUrl.searchParams.get('state')).toBe(oauthState)
    expect(callbackUrl.searchParams.get('iss')).toBe(baseURL)
    const code = callbackUrl.searchParams.get('code') ?? ''
    expect(code).not.toBe('')

    /** Exchange the authorization code and PKCE verifier at /oauth/token. */
    const tokenResponse = await request.post('/oauth/token', {
      form: {
        grant_type: 'authorization_code',
        code,
        code_verifier: codeVerifier,
        client_id: clientId,
        redirect_uri: redirectUri,
        resource: mcpResource,
      },
    })
    expect(tokenResponse.status(), 'POST /oauth/token must succeed with 200').toBe(200)
    const tokenPayload: unknown = await tokenResponse.json()
    expect(tokenPayload, 'POST /oauth/token must return a Bearer access_token').toMatchObject({
      token_type: 'Bearer',
      access_token: expect.any(String),
    })
    const accessToken =
      isRecord(tokenPayload) && typeof tokenPayload.access_token === 'string' ? tokenPayload.access_token : ''
    expect(accessToken, 'OAuth access_token must be non-empty').not.toBe('')

    /** Verify MCP initialize, tools/list, and search_library succeed with the issued Bearer token. */
    const initReply = await postMcp(
      request,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e-mcp', version: '1.0' } },
      },
      accessToken,
    )
    expect(initReply.status, 'MCP initialize must succeed with 200').toBe(200)
    const initMessage = parseMcpBody(initReply.text)
    expect(initMessage, 'MCP initialize response must contain result.serverInfo').toMatchObject({
      result: { serverInfo: expect.any(Object) },
    })

    const listReply = await postMcp(request, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, accessToken)
    expect(listReply.status).toBe(200)
    const listMessage = parseMcpBody(listReply.text)
    const tools =
      isRecord(listMessage.result) && Array.isArray(listMessage.result.tools) ? listMessage.result.tools : []
    const toolNames = tools.filter((tool): tool is Record<string, unknown> => isRecord(tool)).map((tool) => tool.name)
    expect(toolNames).toContain('list_books')
    expect(toolNames).toContain('search_library')

    const searchReply = await postMcp(
      request,
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'search_library', arguments: { query: 'Lighthouse keepers begin here' } },
      },
      accessToken,
    )
    expect(searchReply.status).toBe(200)
    expect(searchReply.text).toContain('Field Notes')

    /** Calling /api/mcp with only the signed-in browser session cookie (no Bearer token) must fail with 401. */
    const cookieOnlyReply = await postMcp(page.request, {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/list',
      params: {},
    })
    expect(cookieOnlyReply.status).toBe(401)

    /** Disconnect Stub MCP Client on /account and confirm subsequent /api/mcp calls fail with 401. */
    await page.goto('/account')
    const connectedApps = page.getByRole('region', { name: 'Connected apps' })
    await expect(connectedApps.getByText('Stub MCP Client')).toBeVisible()
    await connectedApps.getByRole('button', { name: /^Disconnect Stub MCP Client,/ }).click()
    await expect(connectedApps.getByText('App disconnected.')).toBeVisible()

    const afterDisconnect = await postMcp(
      request,
      { jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} },
      accessToken,
    )
    expect(afterDisconnect.status).toBe(401)
  })

  test('challenges unauthenticated /opds requests with Basic auth and serves Atom XML with the imported book', async ({
    page,
    request,
    seedUser,
  }) => {
    const user = await seedUser()
    await user.signIn(page)
    await importFieldNotes(page)

    /** Unauthenticated /opds requests receive 401 with a Basic auth challenge. */
    const unauthOpds = await request.get('/opds')
    expect(unauthOpds.status()).toBe(401)
    expect(unauthOpds.headers()['www-authenticate']).toMatch(/^Basic\b/i)

    /** Create an OPDS e-reader key on /account. */
    await page.goto('/account')
    const opdsSection = page.getByRole('region', { name: 'E-readers (OPDS)' })
    await opdsSection.getByRole('button', { name: 'Make a key' }).click()

    const opdsForm = opdsSection.getByRole('form', { name: 'Make an e-reader key' })
    await opdsForm.getByLabel('Name').fill('E2E E-reader')
    await opdsForm.getByLabel('Current password').fill(user.password)
    await opdsForm.getByRole('button', { name: 'Make key', exact: true }).click()

    const keyInput = opdsSection.getByLabel('Your new e-reader key')
    await expect(keyInput).toBeVisible()
    const opdsKey = await keyInput.inputValue()
    expect(opdsKey).not.toBe('')
    await opdsSection.getByRole('button', { name: 'Done', exact: true }).click()

    /** Fetch the OPDS root navigation feed and books acquisition feed with Basic auth. */
    const basicHeader = `Basic ${Buffer.from(`${user.username}:${opdsKey}`).toString('base64')}`

    const rootFeed = await request.get('/opds', { headers: { authorization: basicHeader } })
    expect(rootFeed.status()).toBe(200)
    expect(rootFeed.headers()['content-type']).toContain('application/atom+xml')
    const rootXml = await rootFeed.text()
    expect(rootXml).toContain('<feed')
    expect(rootXml).toContain('<title>Folio</title>')
    expect(rootXml).toContain('/opds/books')

    const booksFeed = await request.get('/opds/books', { headers: { authorization: basicHeader } })
    expect(booksFeed.status()).toBe(200)
    expect(booksFeed.headers()['content-type']).toContain('application/atom+xml')
    const booksXml = await booksFeed.text()
    expect(booksXml).toContain('<feed')
    expect(booksXml).toContain('<title>Field Notes</title>')
    expect(booksXml).toContain('Ada Tester')
  })
})
