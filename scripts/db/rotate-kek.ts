import { rotateKeys } from '../../src/server/api-keys.ts'
import { getConfig } from '../../src/server/config.ts'
import { closeDb, getDb } from '../../src/server/db.ts'
import { rotateTotpSecrets } from '../../src/server/totp/store.ts'
import { rotateWebhookSecrets } from '../../src/server/webhooks/store.ts'

try {
  const { kek, kekPrevious } = getConfig()
  if (!kek) throw new Error('no KEK configured (the kek credential or the KEK variable)')
  const results = await getDb().begin(async (tx) => [
    { what: 'key(s)', ...(await rotateKeys(tx, kek, kekPrevious)) },
    { what: 'two-step secret(s)', ...(await rotateTotpSecrets(tx, kek, kekPrevious)) },
    { what: 'webhook secret(s)', ...(await rotateWebhookSecrets(tx, kek, kekPrevious)) },
  ])
  for (const { what, rotated } of results) console.log(`rotate-kek: ${rotated} ${what} re-encrypted with KEK ${kek.id}`)
  for (const { what, unreadable } of results) {
    if (unreadable === 0) continue
    console.error(
      `rotate-kek: ${unreadable} ${what} are under a KEK that is neither KEK nor KEK_PREVIOUS; left as they are`,
    )
    process.exitCode = 1
  }
} catch (error) {
  console.error(`rotate-kek: ${(error as Error).message}`)
  process.exitCode = 1
} finally {
  await closeDb()
}
