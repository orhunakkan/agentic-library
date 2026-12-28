import { randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test as base, expect, type Page } from '@playwright/test'
import postgres, { type Sql } from 'postgres'
import type { CapturedMail } from '../../../src/server/mail/capture.ts'
import { generatePassword, hashPassword } from '../../../src/server/passwords.ts'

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

export interface E2eFixtures {
  /** Scoped PostgreSQL client connected to `E2E_DATABASE_URL`, closed automatically after the test. */
  db: Sql
  /** Base URL of the loopback stub router started by `tests/e2e/run.ts`. */
  stubUrl: string
  /** Inserts an isolated user directly into Postgres using the app's real Argon2id password hashing. */
  seedUser: (options?: SeedUserOptions) => Promise<SeededUser>
  /** Polls `E2E_MAIL_DIR` for a captured JSON mail addressed to `recipient` without fixed sleeps. */
  waitForMail: (recipient: string, match?: MailMatch) => Promise<ReceivedMail>
}

const LOOPBACK_URL = /http:\/\/127\.0\.0\.1(?::\d+)?\/[^\s<>"')]+/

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
 * Extended Playwright `test` with per-test isolated user seeding, captured-mail polling, database access and the
 * loopback stub router URL.
 */
export const test = base.extend<E2eFixtures>({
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
