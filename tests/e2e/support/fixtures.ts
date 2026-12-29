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
  /** First loopback (`http://127.0.0.1` or `http://localhost`) URL found in the message text, or null if absent. */
  firstLink: string | null
  /** Returns the first loopback URL in the message text, throwing if none is present. */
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

export interface ReadingPlaceRecord {
  chapter: string | null
  page: number
}

export interface HighlightRecord {
  id: string
  exact: string
  note: string | null
}

export interface FlashcardStateRecord {
  cards: { front: string; dueAt: Date; reviewedAt: Date | null; fsrs: unknown }[]
  reviews: { grade: number }[]
}

export interface ListenQueueRecord {
  position: number
  bookSlug: string | null
  userBookId: string | null
}

export interface AuditEventRecord {
  event: string
  ip: string | null
  at: Date
  detail: unknown
}

export interface WebhookDeliveryRecord {
  id: string
  event: string
  attempts: number
  done: string | null
  lastStatus: number | null
  occurredAt: Date
  nextAttemptAt: Date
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
  /** Reads the user's most recent synced reading place row, or null if absent. */
  readingPlaceOf: (userId: number) => Promise<ReadingPlaceRecord | null>
  /** Reads the user's persisted highlights (id, exact passage, note). */
  highlightsOf: (userId: number) => Promise<HighlightRecord[]>
  /** Reads the user's persisted flashcards and review history. */
  flashcardStateOf: (userId: number) => Promise<FlashcardStateRecord>
  /** Reads the user's persisted listening queue ordered by position. */
  listenQueueOf: (userId: number) => Promise<ListenQueueRecord[]>
  /** Reads the user's persisted Ask conversation threads. */
  askThreadsOf: (userId: number) => Promise<{ title: string }[]>
  /** Reads the user's persisted graded quiz results. */
  quizResultsOf: (userId: number) => Promise<{ correct: number; total: number }[]>
  /** Reads the user's persisted study guides. */
  studyGuidesOf: (userId: number) => Promise<{ id: string }[]>
  /** Reads the user's persisted audit events in chronological order. */
  auditEventsOf: (userId: number) => Promise<AuditEventRecord[]>
  /** Looks up a user's persisted username and role, or null if not found. */
  userOf: (username: string) => Promise<{ username: string; role: string } | null>
  /** Reads persisted invite tokens created by any user ID in `userIds`. */
  invitesCreatedBy: (userIds: readonly number[]) => Promise<{ id: string }[]>
  /** Reads persisted passkeys for `userId`. */
  passkeysOf: (userId: number) => Promise<{ id: string; name: string }[]>
  /** Looks up an OIDC identity by provider subject (`sub`), or null if no user is linked to it. */
  oidcIdentityOf: (subject: string) => Promise<{ userId: number; subject: string; email: string | null } | null>
  /** Backdates all email tokens for `userId` to 1 hour in the past so expiry handling can be verified. */
  expireEmailTokens: (userId: number) => Promise<void>
  /** Reads persisted webhook deliveries for `userId` ordered oldest first. */
  webhookDeliveriesOf: (userId: number) => Promise<WebhookDeliveryRecord[]>
  /** Resets `next_attempt_at` to `now()` on all pending webhook deliveries for `userId` so retries run immediately. */
  makeWebhookRetryDue: (userId: number) => Promise<void>
}

let testIpSeq = 0

const LOOPBACK_URL = /http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/[^\s<>"')]+/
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

/** Extracts the first loopback link (`http://127.0.0.1...` or `http://localhost...`) from a captured mail's text body. */
export function extractLoopbackLink(text: string): string | null {
  return LOOPBACK_URL.exec(text)?.[0] ?? null
}

/**
 * Attaches a Chromium CDP WebAuthn virtual authenticator (CTAP2 internal platform authenticator with resident keys and
 * user verification) to `page` so real WebAuthn registration and sign-in ceremonies run deterministically.
 */
export async function attachVirtualAuthenticator(page: Page): Promise<{ authenticatorId: string }> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
    },
  })
  return { authenticatorId }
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

/** Waits for the root React tree to finish hydrating (`data-hydrated="true"`) before clicking client-only controls. */
export async function waitForHydrated(page: Page): Promise<void> {
  await page.waitForFunction(() => document.documentElement.dataset.hydrated === 'true')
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

  readingPlaceOf: async ({ db }, use) => {
    await use(async (userId) => {
      const rows = await db<ReadingPlaceRecord[]>`
        select chapter, page from reading_places where user_id = ${userId} order by at desc limit 1`
      return rows[0] ?? null
    })
  },

  highlightsOf: async ({ db }, use) => {
    await use(async (userId) => {
      return db<HighlightRecord[]>`
        select id, exact, note from highlights where user_id = ${userId} order by created_at asc`
    })
  },

  flashcardStateOf: async ({ db }, use) => {
    await use(async (userId) => {
      const cards = await db<{ front: string; due_at: Date; reviewed_at: Date | null; fsrs: unknown }[]>`
        select front, due_at, reviewed_at, fsrs from flashcards where user_id = ${userId} order by created_at asc`
      const reviews = await db<{ grade: number }[]>`
        select grade from flashcard_reviews where user_id = ${userId} order by reviewed_at asc`
      return {
        cards: cards.map((card) => ({
          front: card.front,
          dueAt: card.due_at,
          reviewedAt: card.reviewed_at,
          fsrs: card.fsrs,
        })),
        reviews,
      }
    })
  },

  listenQueueOf: async ({ db }, use) => {
    await use(async (userId) => {
      const rows = await db<{ position: number; book_slug: string | null; user_book_id: string | null }[]>`
        select position, book_slug, user_book_id from listen_queue where user_id = ${userId} order by position asc`
      return rows.map((row) => ({
        position: row.position,
        bookSlug: row.book_slug,
        userBookId: row.user_book_id,
      }))
    })
  },

  askThreadsOf: async ({ db }, use) => {
    await use(async (userId) => {
      return db<{ title: string }[]>`
        select title from ask_threads where user_id = ${userId} order by updated_at desc`
    })
  },

  quizResultsOf: async ({ db }, use) => {
    await use(async (userId) => {
      return db<{ correct: number; total: number }[]>`
        select correct, total from quiz_results where user_id = ${userId} order by created_at asc`
    })
  },

  studyGuidesOf: async ({ db }, use) => {
    await use(async (userId) => {
      return db<{ id: string }[]>`
        select id from study_guides where user_id = ${userId} order by created_at asc`
    })
  },

  auditEventsOf: async ({ db }, use) => {
    await use(async (userId) => {
      return db<AuditEventRecord[]>`
        select event, ip::text as ip, at, detail from audit_events where user_id = ${userId} order by at asc`
    })
  },

  userOf: async ({ db }, use) => {
    await use(async (username) => {
      const rows = await db<{ username: string; role: string }[]>`
        select username, role from users where username = ${username}`
      return rows[0] ?? null
    })
  },

  invitesCreatedBy: async ({ db }, use) => {
    await use(async (userIds) => {
      if (userIds.length === 0) return []
      return db<{ id: string }[]>`
        select id from signup_tokens where kind = 'invite' and created_by in ${db(userIds)}`
    })
  },

  passkeysOf: async ({ db }, use) => {
    await use(async (userId) => {
      return db<{ id: string; name: string }[]>`
        select id, name from passkeys where user_id = ${userId} order by created_at desc, id`
    })
  },

  oidcIdentityOf: async ({ db }, use) => {
    await use(async (subject) => {
      const rows = await db<{ user_id: string; subject: string; email: string | null }[]>`
        select user_id, subject, email from user_identities where subject = ${subject}`
      const row = rows[0]
      return row ? { userId: Number(row.user_id), subject: row.subject, email: row.email } : null
    })
  },

  expireEmailTokens: async ({ db }, use) => {
    await use(async (userId) => {
      await db`update email_tokens set expires_at = now() - interval '1 hour' where user_id = ${userId}`
    })
  },

  webhookDeliveriesOf: async ({ db }, use) => {
    await use(async (userId) => {
      const rows = await db<
        {
          id: string
          event: string
          attempts: number
          done: string | null
          last_status: number | null
          occurred_at: Date
          next_attempt_at: Date
        }[]
      >`
        select d.id, d.event, d.attempts, d.done, d.last_status, d.occurred_at, d.next_attempt_at
        from webhook_deliveries d join webhooks w on w.id = d.webhook_id
        where w.user_id = ${userId} order by d.id asc`
      return rows.map((row) => ({
        id: row.id,
        event: row.event,
        attempts: row.attempts,
        done: row.done,
        lastStatus: row.last_status,
        occurredAt: row.occurred_at,
        nextAttemptAt: row.next_attempt_at,
      }))
    })
  },

  makeWebhookRetryDue: async ({ db }, use) => {
    await use(async (userId) => {
      await db`
        update webhook_deliveries set next_attempt_at = now()
        where done is null and webhook_id in (select id from webhooks where user_id = ${userId})`
    })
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
          if (!firstLink) throw new Error(`No loopback link found in mail "${matched.subject}"`)
          return firstLink
        },
      }
    })
  },
})
