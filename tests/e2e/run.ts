import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONTENT_DIR } from '../content-folders.ts'
import { testDatabaseUrl } from '../test-databases.ts'
import { e2eDatabaseUrl, prepareE2eDatabase } from './support/global-setup.ts'
import { DEFAULT_OIDC_CLIENT_SECRET, startStubServer } from './support/stub-server.ts'

export { e2eDatabaseUrl }

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const DIST_SERVER_ENTRY = join(ROOT, 'dist/server/server.js')
const BUILD_WATCHED_PATHS = [join(ROOT, 'src'), join(ROOT, 'scripts/serve.ts')]
const HEALTH_TIMEOUT_MS = 30_000
const HEALTH_INTERVAL_MS = 200
/** Deterministic 32-byte test key, derived at runtime so no secret-looking literal lives in source. */
const TEST_KEK = Buffer.alloc(32, 0x42).toString('base64')
const E2E_MAIL_IN_DOMAIN = 'in.folio.localhost'
const E2E_MAIL_IN_SECRET = 'e2e-mail-in-secret-at-least-32-chars-0001'
const E2E_MAIL_IN_AUTHSERV_ID = 'mx.folio.localhost'

export type BuildMode = 'auto' | 'skip' | 'force'

export interface RunnerOptions {
  buildMode: BuildMode
  playwrightArgs: string[]
}

const ENV_ALLOWLIST = ['PATH', 'HOME', 'TZ', 'LANG', 'LC_ALL', 'NODE_OPTIONS', 'CI'] as const

/** Builds the Folio server process env from a strict allowlist of parent keys plus explicit E2E overrides. */
export function buildServerEnv(parentEnv: NodeJS.ProcessEnv, overrides: Record<string, string>): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = {}
  for (const key of ENV_ALLOWLIST) {
    if (parentEnv[key] !== undefined) result[key] = parentEnv[key]
  }
  return { ...result, ...overrides }
}

/** Builds the Playwright runner process env from the allowlist, `PLAYWRIGHT_*` keys, and explicit E2E overrides. */
export function buildPlaywrightEnv(parentEnv: NodeJS.ProcessEnv, overrides: Record<string, string>): NodeJS.ProcessEnv {
  const result = buildServerEnv(parentEnv, {})
  for (const [key, value] of Object.entries(parentEnv)) {
    if (key.startsWith('PLAYWRIGHT_') && value !== undefined) result[key] = value
  }
  return { ...result, ...overrides }
}

/** Splits E2E runner flags (`--no-build`, `--build`) from arguments forwarded verbatim to `playwright test`. */
export function splitRunnerArgs(argv: readonly string[]): RunnerOptions {
  let buildMode: BuildMode = 'auto'
  const playwrightArgs: string[] = []
  let passthroughOnly = false
  for (const arg of argv) {
    if (passthroughOnly) {
      playwrightArgs.push(arg)
      continue
    }
    if (arg === '--') {
      passthroughOnly = true
      continue
    }
    if (arg === '--no-build') {
      buildMode = 'skip'
      continue
    }
    if (arg === '--build') {
      buildMode = 'force'
      continue
    }
    playwrightArgs.push(arg)
  }
  return { buildMode, playwrightArgs }
}

/** Finds the newest modification timestamp (in ms) across a file or directory tree. */
function newestMtimeMs(targetPath: string): number {
  if (!existsSync(targetPath)) return 0
  const stats = statSync(targetPath)
  if (!stats.isDirectory()) return stats.mtimeMs
  let newest = 0
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    const child = join(targetPath, entry.name)
    const mtime = entry.isDirectory() ? newestMtimeMs(child) : statSync(child).mtimeMs
    if (mtime > newest) newest = mtime
  }
  return newest
}

/**
 * Returns `true` when the built server bundle is missing or older than any source file under `watchedPaths`.
 */
export function isBuildStale(distEntryPath: string, watchedPaths: readonly string[]): boolean {
  if (!existsSync(distEntryPath)) return true
  const distMtime = statSync(distEntryPath).mtimeMs
  for (const watched of watchedPaths) {
    if (newestMtimeMs(watched) > distMtime) return true
  }
  return false
}

/** Probes TCP reachability to the configured Postgres host and port, matching `.githooks/pre-push`. */
function isPostgresReachable(databaseUrl: string, timeoutMs = 3_000): Promise<boolean> {
  const parsed = new URL(databaseUrl)
  const host = parsed.hostname
  const port = Number(parsed.port || 5432)
  return new Promise((resolvePromise) => {
    const socket = connect({ host, port })
    let settled = false
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolvePromise(ok)
    }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.on('connect', () => finish(true))
    socket.on('error', () => finish(false))
  })
}

/** Allocates an ephemeral free TCP port on 127.0.0.1. */
function freeLoopbackPort(): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (!address || typeof address === 'string') {
        server.close()
        reject(new Error('Could not bind an ephemeral loopback port'))
        return
      }
      const { port } = address
      server.close((error) => (error ? reject(error) : resolvePromise(port)))
    })
  })
}

async function ensurePostgres(databaseUrl: string): Promise<void> {
  if (await isPostgresReachable(databaseUrl)) return
  const dockerCheck = spawnSync('docker', ['info'], { stdio: 'ignore' })
  if (dockerCheck.status === 0) {
    console.log('e2e: Postgres not reachable; starting with docker compose up -d --wait ...')
    const started = spawnSync('docker', ['compose', 'up', '-d', '--wait'], { cwd: ROOT, stdio: 'inherit' })
    if (started.status === 0 && (await isPostgresReachable(databaseUrl))) return
  }
  throw new Error(`Postgres is not reachable at ${databaseUrl}. Start it with "docker compose up -d --wait" and retry.`)
}

function ensureBuild(buildMode: BuildMode): void {
  if (buildMode === 'skip') {
    if (!existsSync(DIST_SERVER_ENTRY))
      throw new Error(`--no-build was passed, but ${DIST_SERVER_ENTRY} does not exist. Run "pnpm build" first.`)
    return
  }
  const shouldBuild = buildMode === 'force' || isBuildStale(DIST_SERVER_ENTRY, BUILD_WATCHED_PATHS)
  if (!shouldBuild) return
  console.log('e2e: building production bundle with pnpm build ...')
  const built = spawnSync('pnpm', ['build'], { cwd: ROOT, env: buildServerEnv(process.env, {}), stdio: 'inherit' })
  if (built.status !== 0) throw new Error(`pnpm build failed with exit code ${built.status ?? 1}`)
}

async function waitForHealth(
  url: string,
  child: ChildProcess,
  stderrChunks: readonly string[],
  timeoutMs = HEALTH_TIMEOUT_MS,
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Folio server exited early with code ${child.exitCode}.\n--- server stderr ---\n${stderrChunks.join('')}`,
      )
    }
    try {
      const response = await fetch(url)
      if (response.ok) return
    } catch {
      /** Server socket not listening yet; keep polling until deadline. */
    }
    await new Promise((resolveTimer) => setTimeout(resolveTimer, HEALTH_INTERVAL_MS))
  }
  throw new Error(
    `Folio server did not become healthy at ${url} within ${timeoutMs}ms.\n--- server stderr ---\n${stderrChunks.join('')}`,
  )
}

async function stopChild(child: ChildProcess | null): Promise<void> {
  if (!child || child.exitCode !== null) return
  await new Promise<void>((resolveStop) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL')
      resolveStop()
    }, 5_000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolveStop()
    })
    child.kill('SIGTERM')
  })
}

function runPlaywright(args: readonly string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolveExit, reject) => {
    const proc = spawn('pnpm', ['exec', 'playwright', 'test', '--config', 'tests/playwright.config.ts', ...args], {
      cwd: ROOT,
      env,
      stdio: 'inherit',
    })
    proc.on('error', reject)
    proc.on('exit', (code, signal) => resolveExit(code ?? (signal ? 1 : 0)))
  })
}

/**
 * Creates a per-run scratch directory under `<root>/.vitest/e2e-tmp/` rather than `os.tmpdir()`, because `/tmp` on
 * Linux dev machines is often a small `tmpfs` with less than `MIN_FREE_BYTES` (10 GB) free for audiobook uploads.
 */
export function createE2eTempRoot(root = ROOT): string {
  const parent = join(root, '.vitest', 'e2e-tmp')
  mkdirSync(parent, { recursive: true })
  return mkdtempSync(join(parent, 'run-'))
}

async function main(): Promise<void> {
  const { buildMode, playwrightArgs } = splitRunnerArgs(process.argv.slice(2))
  const baseDatabaseUrl = testDatabaseUrl()
  await ensurePostgres(baseDatabaseUrl)
  ensureBuild(buildMode)

  const e2eDbUrl = await prepareE2eDatabase(baseDatabaseUrl)
  const tempRoot = createE2eTempRoot(ROOT)
  const mailDir = join(tempRoot, 'mail')
  const audiobooksDir = join(tempRoot, 'audiobooks')
  mkdirSync(mailDir, { recursive: true })
  mkdirSync(audiobooksDir, { recursive: true })

  let serverChild: ChildProcess | null = null
  const stubServer = await startStubServer({ oidcClientSecret: DEFAULT_OIDC_CLIENT_SECRET })

  try {
    const appPort = await freeLoopbackPort()
    /** WebAuthn relying-party IDs require a hostname (like `localhost`) rather than a raw IP literal (`127.0.0.1`). */
    const appOrigin = `http://localhost:${appPort}`
    const stubUrl = stubServer.url
    const serverEnv = buildServerEnv(process.env, {
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(appPort),
      APP_ORIGIN: appOrigin,
      COOKIE_SECURE: 'false',
      DATABASE_URL: e2eDbUrl,
      CONTENT_DIR,
      KEK: TEST_KEK,
      SIGNUP: 'open',
      MAIL_TRANSPORT: 'capture',
      MAIL_FROM: 'folio@folio.localhost',
      MAIL_CAPTURE_DIR: mailDir,
      MAIL_IN_DOMAIN: E2E_MAIL_IN_DOMAIN,
      MAIL_IN_SECRET: E2E_MAIL_IN_SECRET,
      MAIL_IN_AUTHSERV_ID: E2E_MAIL_IN_AUTHSERV_ID,
      AUDIOBOOKS_DIR: audiobooksDir,
      FETCH_VOICES: 'false',
      ARTICLE_TEST_HOSTS: `127.0.0.1:${stubServer.port}`,
      AI_ENDPOINT_PRIVATE_ADDRESSES: 'allow',
      WEBHOOK_PRIVATE_ADDRESSES: 'allow',
      OIDC_ISSUER: `${stubUrl}/oidc`,
      OIDC_CLIENT_ID: 'folio-test',
      OIDC_CLIENT_SECRET: DEFAULT_OIDC_CLIENT_SECRET,
      OIDC_NAME: 'Stub SSO',
      OIDC_NEW_ACCOUNTS: 'true',
      ANTHROPIC_API_BASE: `${stubUrl}/anthropic`,
      OPENAI_API_BASE: `${stubUrl}/openai`,
      ELEVENLABS_API_BASE: `${stubUrl}/elevenlabs`,
      READWISE_API_BASE: `${stubUrl}/readwise`,
      OPEN_LIBRARY_BASE: `${stubUrl}/open-library`,
      OPEN_LIBRARY_COVERS_BASE: `${stubUrl}/open-library-covers`,
      GOOGLE_BOOKS_BASE: `${stubUrl}/google-books`,
      LIBRIVOX_BASE: `${stubUrl}/librivox`,
      GUTENBERG_BASE: `${stubUrl}/gutenberg`,
      WIKTIONARY_BASE: `${stubUrl}/wiktionary`,
      WIKIPEDIA_BASE: `${stubUrl}/wikipedia/{lang}`,
      GITHUB_API_BASE: `${stubUrl}/github-api`,
      GITHUB_RAW_BASE: `${stubUrl}/github-raw`,
    })

    const stderrChunks: string[] = []
    serverChild = spawn(process.execPath, [resolve(ROOT, 'scripts/serve.ts')], {
      cwd: ROOT,
      env: serverEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    serverChild.stderr?.on('data', (chunk: Buffer) => stderrChunks.push(chunk.toString('utf8')))

    await waitForHealth(`${appOrigin}/healthz`, serverChild, stderrChunks)

    const playwrightEnv = buildPlaywrightEnv(process.env, {
      E2E_BASE_URL: appOrigin,
      E2E_DATABASE_URL: e2eDbUrl,
      E2E_STUB_URL: stubUrl,
      E2E_MAIL_DIR: mailDir,
      E2E_MAIL_IN_DOMAIN,
      E2E_MAIL_IN_SECRET,
      E2E_DB_PREPARED: '1',
    })
    const exitCode = await runPlaywright(playwrightArgs, playwrightEnv)
    process.exitCode = exitCode
  } finally {
    await stopChild(serverChild)
    await stubServer.close()
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
