import postgres from 'postgres'
import { migrate } from '../../../scripts/db/migrate.ts'
import { testDatabaseUrl } from '../../test-databases.ts'

/**
 * Derives the E2E database URL from the configured test database URL by replacing its trailing `_test` suffix with
 * `_e2e_test`. Refuses any database name that does not end in `_test` so no real database is ever touched.
 */
export function e2eDatabaseUrl(baseUrl = testDatabaseUrl()): string {
  const parsed = new URL(baseUrl)
  const name = parsed.pathname.slice(1)
  if (!name.endsWith('_test'))
    throw new Error(`Refusing to run E2E tests against "${name}": its name must end in _test`)
  if (!name.endsWith('_e2e_test')) parsed.pathname = `/${name.slice(0, -'_test'.length)}_e2e_test`
  return parsed.toString()
}

/**
 * Ensures the `_e2e_test` database exists (with `synchronous_commit = off`), wipes its `public` schema, and runs all
 * migrations. Returns the validated E2E database URL.
 */
export async function prepareE2eDatabase(baseUrl = testDatabaseUrl()): Promise<string> {
  process.env.DATABASE_URL = baseUrl
  const { checkedTestDatabaseUrl, emptyDatabase } = await import('../../support/server/db.ts')
  const e2eUrl = checkedTestDatabaseUrl(e2eDatabaseUrl(baseUrl))
  const e2eName = new URL(e2eUrl).pathname.slice(1)

  const admin = postgres(checkedTestDatabaseUrl(baseUrl), { max: 1, onnotice: () => {} })
  try {
    const rows = await admin<{ datname: string }[]>`select datname from pg_database where datname = ${e2eName}`
    if (rows.length === 0) {
      await admin`create database ${admin(e2eName)}`
      await admin`alter database ${admin(e2eName)} set synchronous_commit = off`
    }
  } finally {
    await admin.end()
  }

  await emptyDatabase(e2eUrl)
  await migrate({ url: e2eUrl })
  return e2eUrl
}

/**
 * Playwright global setup. When invoked through `tests/e2e/run.ts`, the database is already prepared before the Folio
 * server starts (so its scheduled tasks never race with a schema drop); direct `playwright test` runs prepare it here.
 */
export default async function globalSetup(): Promise<void> {
  if (process.env.E2E_DB_PREPARED === '1') return
  await prepareE2eDatabase()
}
