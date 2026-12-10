/**
 * The container image's command. It checks the settings, applies the migrations, and starts the server. Once the
 * server is listening, it fetches the Folio voices into VOICES_DIR in the background, keeping the files already there,
 * so the site answers at once and read aloud uses the device's voices until the download is done.
 *
 *   node scripts/docker/start.ts
 */
import { ConfigError, parseConfig } from '../../src/server/config.ts'
import { log } from '../../src/server/log.ts'
import { migrate } from '../db/migrate.ts'
import { startServer } from '../serve.ts'
import { fetchVoices } from '../voices/fetch.ts'

export interface StartPlan {
  migrate: boolean
  fetchVoices: boolean
}

/** What a start does, from the environment: migrate when there's a database, fetch voices unless FETCH_VOICES=false. */
export function startPlan(env: Record<string, string | undefined>): StartPlan {
  const fetchSetting = env.FETCH_VOICES?.trim() || 'true'
  if (fetchSetting !== 'true' && fetchSetting !== 'false')
    throw new ConfigError(`FETCH_VOICES must be true or false, got "${env.FETCH_VOICES}"`)
  return { migrate: Boolean(env.DATABASE_URL?.trim()), fetchVoices: fetchSetting === 'true' }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function start() {
  let config: ReturnType<typeof parseConfig>
  let plan: StartPlan
  try {
    config = parseConfig(process.env)
    plan = startPlan(process.env)
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    log.error('config', { error: error.message })
    process.exit(1)
  }
  if (plan.migrate && config.databaseUrl) {
    try {
      await migrate({
        url: config.databaseUrl,
        role: process.env.DB_OWNER_ROLE || undefined,
        log: (message) => log.info('migrate', { message }),
      })
    } catch (error) {
      log.error('migrate', { error: messageOf(error) })
      process.exit(1)
    }
  }
  await (await startServer()).ready()
  if (!plan.fetchVoices) return
  fetchVoices([], config.voicesDir).then(
    () => log.info('voices', { message: 'the Folio voices are ready', dir: config.voicesDir }),
    (error: unknown) =>
      log.error('voices', {
        error: `couldn't fetch the Folio voices (${messageOf(error)}); read aloud uses the device's voices until the next start`,
      }),
  )
}

if (import.meta.main) await start()
