import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type BrowserContext, type BrowserContextOptions, test as base, expect, type Page } from '@playwright/test'
import postgres, { type Sql } from 'postgres'
import type { CapturedMail } from '../../../src/server/mail/capture.ts'
import { generatePassword, hashPassword } from '../../../src/server/passwords.ts'
import type { StubClaims, StubFault } from '../../stubs/oidc-stub.ts'

export { expect }

export type SeedUserRole = 'member' | 'admin' | 'auditor'

export interface SeedUserOptions {
  role?: SeedUserRole
  password?: string
  emailVerified?: boolean
}

export interface SeededUser {
  id: number
  username: string
  email: string
  password: string
  signIn: (page: Page) => Promise<void>
}

export interface MailMatch {
  kind?: string
  subject?: RegExp
}

export interface ReceivedMail extends CapturedMail {
  /** First `http://127.0.0.1` URL found in the message text, or null if absent. */
  firstLink: string | null
  /** Returns the first `http://127.0.0.1` URL in the message text, throwing if none is present. */
  extractLink: () => string
}

export interface OidcStubConfigureOptions {
  claims: StubClaims
  userinfo?: Record<string, unknown>
  fault?: StubFault | null
  clientSecret?: string | null
}

export interface OidcStubFixture {
  /** Configures per-context OIDC stub claims, userinfo, and fault via `__e2e_oidc_scope` cookie. */
  configure: (options: OidcStubConfigureOptions) => Promise<void>
}

export interface E2eFixtures {
  /** Scoped PostgreSQL client connected to `E2E_DATABASE_URL`, closed automatically after the test. */
  db: Sql
  /** Base URL of the loopback stub router started by `tests/e2e/run.ts`. */
  stubUrl: string
  /** Unique RFC 1918 IPv4 address injected as `x-real-ip` so parallel tests have independent rate-limit buckets. */
  testIp: string
  /** Configures an isolated per-test OIDC stub scope tied to the current browser context. */
  oidcStub: OidcStubFixture
  /** Inserts an isolated user directly into Postgres using the app's real Argon2id password hashing. */
  seedUser: (options?: SeedUserOptions) => Promise<SeededUser>
  /** Polls `E2E_MAIL_DIR` for a captured JSON mail addressed to `recipient` without fixed sleeps. */
  waitForMail: (recipient: string, match?: MailMatch) => Promise<ReceivedMail>
  /** Creates an additional browser context inheriting the test's `x-real-ip` header and non-loopback guard. */
  newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>
  /** Auto-fixture that aborts non-loopback browser requests and fails the test in teardown if any occurred. */
  loopbackGuard: undefined
}

let testIpSeq = 0

const LOOPBACK_URL = /http:\/\/127\.0\.0\.1(?::\d+)?\/[^\s<>"')]+/
/** Matches any HTTP(S) or WebSocket URL whose host is not loopback (`127.0.0.1`, `localhost`, or `[::1]`). */
const NON_LOOPBACK_NETWORK_URL = /^(?:https?|wss?):\/\/(?!(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?#]|$))/i

async function guardContextNetwork(context: BrowserContext, blockedUrls: string[]): Promise<void> {
  await context.route(NON_LOOPBACK_NETWORK_URL, async (route) => {
    blockedUrls.push(route.request().url())
    await route.abort('blockedbyclient')
  })
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is not set; run E2E tests through "pnpm test:e2e"`)
  return value
}

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate)
}

function isCapturedMail(candidate: unknown): candidate is CapturedMail {
  return (
    isRecord(candidate) &&
    typeof candidate.to === 'string' &&
    typeof candidate.from === 'string' &&
    typeof candidate.subject === 'string' &&
    typeof candidate.text === 'string' &&
    typeof candidate.kind === 'string' &&
    typeof candidate.at === 'string'
  )
}

/** Extracts the first loopback link (`http://127.0.0.1...`) from a captured mail's text body. */
export function extractLoopbackLink(text: string): string | null {
  return LOOPBACK_URL.exec(text)?.[0] ?? null
}

function readCapturedMails(mailDir: string): CapturedMail[] {
  if (!existsSync(mailDir)) return []
  const files = readdirSync(mailDir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .reverse()
  const mails: CapturedMail[] = []
  for (const name of files) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(join(mailDir, name), 'utf8'))
      if (isCapturedMail(parsed)) mails.push(parsed)
    } catch {
      /** Ignore a mail file mid-write; expect.poll will retry on the next tick. */
    }
  }
  return mails
}

/**
 * Selects `text` inside the reader's prose using a real Chromium mouse drag so native `selectionchange` opens
 * `SelectionToolbar`, then waits for the toolbar's `"Highlight"` button to become visible.
 */
export async function selectPassage(page: Page, text: string): Promise<void> {
  const coords = await page.evaluate(async (phrase) => {
    const locate = () => {
      const paragraphs = [...document.querySelectorAll('article p')]
      for (const paragraph of paragraphs) {
        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
        let node = walker.nextNode()
        while (node) {
          const content = node.textContent ?? ''
          const index = content.indexOf(phrase)
          if (index >= 0) return { paragraph, node, index }
          node = walker.nextNode()
        }
      }
      throw new Error(`Could not find "${phrase}" on the current reader page`)
    }

    const measure = () => {
      const { paragraph, node, index } = locate()
      paragraph.scrollIntoView({ block: 'center', inline: 'nearest' })
      const range = document.createRange()
      range.setStart(node, index)
      range.setEnd(node, index + phrase.length)
      const rects = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0)
      const first = rects[0]
      const last = rects[rects.length - 1]
      if (!first || !last) throw new Error(`Could not measure client rects for "${phrase}"`)
      return {
        startX: first.left + Math.min(1, first.width * 0.25),
        startY: first.top + first.height / 2,
        endX: last.right - Math.min(1, last.width * 0.25),
        endY: last.top + last.height / 2,
      }
    }

    /** Wait for any page-turn slide animation to settle so pointer coordinates stay locked on the target text. */
    let prev = measure()
    let stableFrames = 0
    for (let frame = 0; frame < 60; frame++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
      const next = measure()
      const moved =
        Math.abs(next.startX - prev.startX) > 0.25 ||
        Math.abs(next.startY - prev.startY) > 0.25 ||
        Math.abs(next.endX - prev.endX) > 0.25 ||
        Math.abs(next.endY - prev.endY) > 0.25
      prev = next
      if (moved) {
        stableFrames = 0
      } else if (++stableFrames >= 4) {
        return next
      }
    }
    return prev
  }, text)

  await page.mouse.move(coords.startX, coords.startY)
  await page.mouse.down()
  await page.mouse.move(coords.endX, coords.endY, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByRole('button', { name: 'Highlight', exact: true })).toBeVisible()
}

/**
 * Extended Playwright `test` with per-test isolated user seeding, captured-mail polling, database access and the
 * loopback stub router URL.
 */
export const test = base.extend<E2eFixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright inspects fixture dependencies via object destructuring
  testIp: async ({}, use, testInfo) => {
    const seq = ++testIpSeq
    const octet2 = testInfo.workerIndex % 256
    const octet3 = (seq >> 8) & 255
    const octet4 = seq & 255 || 1
    await use(`10.${octet2}.${octet3}.${octet4}`)
  },

  extraHTTPHeaders: async ({ extraHTTPHeaders, testIp }, use) => {
    await use({ ...extraHTTPHeaders, 'x-real-ip': testIp })
  },

  loopbackGuard: [
    async ({ context }, use) => {
      const blockedUrls: string[] = []
      await guardContextNetwork(context, blockedUrls)
      try {
        await use(undefined)
      } finally {
        expect(blockedUrls, `Blocked non-loopback browser request(s): ${blockedUrls.join(', ')}`).toEqual([])
      }
    },
    { auto: true },
  ],

  oidcStub: async ({ context, stubUrl }, use) => {
    await use({
      configure: async (options) => {
        const response = await context.request.post(`${stubUrl}/__stub/oidc/claims`, {
          data: options,
        })
        expect(response.status(), 'OIDC stub scope configuration must succeed with 200').toBe(200)
      },
    })
  },

  newContext: async ({ browser, baseURL, testIp }, use) => {
    const blockedUrls: string[] = []
    const created: BrowserContext[] = []
    await use(async (options = {}) => {
      const ctx = await browser.newContext({
        baseURL,
        ...options,
        extraHTTPHeaders: { 'x-real-ip': testIp, ...options.extraHTTPHeaders },
      })
      await guardContextNetwork(ctx, blockedUrls)
      created.push(ctx)
      return ctx
    })
    for (const ctx of created) {
      await ctx.close().catch(() => {})
    }
    expect(
      blockedUrls,
      `Blocked non-loopback browser request(s) in secondary context: ${blockedUrls.join(', ')}`,
    ).toEqual([])
  },

  // biome-ignore lint/correctness/noEmptyPattern: Playwright inspects fixture dependencies via object destructuring
  db: async ({}, use) => {
    const sql = postgres(requiredEnv('E2E_DATABASE_URL'), { max: 2, onnotice: () => {} })
    try {
      await use(sql)
    } finally {
      await sql.end()
    }
  },

  // biome-ignore lint/correctness/noEmptyPattern: Playwright inspects fixture dependencies via object destructuring
  stubUrl: async ({}, use) => {
    await use(requiredEnv('E2E_STUB_URL'))
  },

  seedUser: async ({ db }, use) => {
    await use(async (options = {}) => {
      const role: SeedUserRole = options.role ?? 'member'
      const password = options.password ?? generatePassword(24)
      const emailVerified = options.emailVerified ?? true
      const suffix = randomBytes(6).toString('hex')
      const username = `u-${suffix}`
      const email = `${username}@e2e.test`
      const passwordHash = await hashPassword(password)
      const verifiedAt = emailVerified ? new Date() : null

      const [row] = await db<{ id: string }[]>`
        insert into users (username, password_hash, role, email, email_verified_at)
        values (${username}, ${passwordHash}, ${role}, ${email}, ${verifiedAt})
        returning id`
      if (!row) throw new Error('seedUser insert returned no row')

      const signIn = async (page: Page) => {
        await page.goto('/login')
        await page.getByLabel('Username').fill(username)
        await page.getByLabel('Password').fill(password)
        await page.getByRole('button', { name: 'Sign in', exact: true }).click()
        await expect(page).not.toHaveURL(/\/login(?:[?#]|$)/)
      }

      return { id: Number(row.id), username, email, password, signIn }
    })
  },

  // biome-ignore lint/correctness/noEmptyPattern: Playwright inspects fixture dependencies via object destructuring
  waitForMail: async ({}, use) => {
    const mailDir = requiredEnv('E2E_MAIL_DIR')
    await use(async (recipient, match = {}) => {
      let found: CapturedMail | null = null
      await expect
        .poll(
          () => {
            const target = recipient.toLowerCase()
            found =
              readCapturedMails(mailDir).find(
                (mail) =>
                  mail.to.toLowerCase() === target &&
                  (match.kind === undefined || mail.kind === match.kind) &&
                  (match.subject === undefined || match.subject.test(mail.subject)),
              ) ?? null
            return found !== null
          },
          { message: `Waiting for captured mail to ${recipient}` },
        )
        .toBe(true)

      if (!found) throw new Error(`Captured mail to ${recipient} was not found`)
      const matched: CapturedMail = found
      const firstLink = extractLoopbackLink(matched.text)
      return {
        ...matched,
        firstLink,
        extractLink: () => {
          if (!firstLink) throw new Error(`No http://127.0.0.1 link found in mail "${matched.subject}"`)
          return firstLink
        },
      }
    })
  },
})
