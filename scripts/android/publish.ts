import { createSign } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { isObject, isOneOf } from '../../src/shared/lib/json-shape.ts'

/**
 * Publishes the Android app through the Google Play Developer API. Run by hand on the owner's machine, as CI holds no
 * secrets:
 *
 *   pnpm android:publish check                                     sign in and print each track's releases
 *   pnpm android:publish fingerprints <versionCode>                print the SHA-256 of each key Play signs with
 *   pnpm android:publish upload --track internal [--status draft] [--rollout 0.2]
 *   pnpm android:publish promote --from alpha --to production [--rollout 0.2]
 *   pnpm android:publish promote --from production --to production [--rollout 0.5]   raise a staged release
 *   pnpm android:publish listing                                   send the text and pictures in android/play/
 *
 * It signs in as a service account whose key is in `~/.config/folio-android/play-service-account.json`, or the file
 * `PLAY_SERVICE_ACCOUNT` names. Each command that changes something makes one edit and commits it last, so Play takes
 * all of it or none. Google's answers are `unknown` until checked, and no message holds the key or the token.
 */

const PACKAGE = 'app.agenticlibrary'
const API = 'https://androidpublisher.googleapis.com'
const APP_PATH = `/androidpublisher/v3/applications/${PACKAGE}`
/** Fixed, not read from the key file, so a changed file can't send the signed request elsewhere. */
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher'
const BUNDLE = 'android/app/build/outputs/bundle/prodRelease/app-prod-release.aab'
const LISTINGS = 'android/play'
const REQUEST_TIMEOUT_MS = 60_000
const UPLOAD_TIMEOUT_MS = 10 * 60_000

/** `alpha` is what the API calls the default closed test, and `beta` the open one. */
const TRACKS = ['internal', 'alpha', 'beta', 'production'] as const
type Track = (typeof TRACKS)[number]

/** The store's pictures, named as the API names them: a file `<type>.png`, or a folder of screenshots in order. */
const SINGLE_IMAGES = ['icon', 'featureGraphic'] as const
const SCREENSHOTS = ['phoneScreenshots', 'sevenInchScreenshots', 'tenInchScreenshots'] as const

const USAGE = `usage: pnpm android:publish check
       pnpm android:publish fingerprints <versionCode>
       pnpm android:publish upload --track <${TRACKS.join('|')}> [--status draft|completed] [--rollout 0.2]
       pnpm android:publish promote --from <track> --to <track> [--rollout 0.2]
       pnpm android:publish listing`

export interface PublishOptions {
  fetch: typeof fetch
  /** Prints one line. */
  log: (line: string) => void
  env: NodeJS.ProcessEnv
  /** The repository's folder. */
  root: string
  now?: Date
}

/** Something the person running it has to fix, said as it is, without a stack. */
class PublishError extends Error {}

interface ServiceAccount {
  email: string
  privateKey: string
}

function readServiceAccount(env: NodeJS.ProcessEnv): ServiceAccount {
  const path = env.PLAY_SERVICE_ACCOUNT || join(homedir(), '.config/folio-android/play-service-account.json')
  if (!existsSync(path))
    throw new PublishError(
      `No service account key at ${path}. Save it there, or name its file in PLAY_SERVICE_ACCOUNT.`,
    )
  let key: unknown = null
  try {
    key = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    /** Not JSON, which the check below says without repeating any of the file. */
  }
  if (!isObject(key) || typeof key.client_email !== 'string' || typeof key.private_key !== 'string')
    throw new PublishError(`${path} isn’t a service account key: it needs client_email and private_key.`)
  return { email: key.client_email, privateKey: key.private_key }
}

/** The request for a token that Google's OAuth server takes from a service account: a JWT signed with its key. */
function signedJwt({ email, privateKey }: ServiceAccount, now: Date): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const iat = Math.floor(now.getTime() / 1000)
  const claims = { iss: email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part(claims)}`
  return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(privateKey, 'base64url')}`
}

/** Google's own words for a refusal: the API's `error.message`, or the sign-in's `error_description`. */
function refusalText(status: number, body: unknown): string {
  if (!isObject(body)) return `Google answered ${status}`
  const message = isObject(body.error) ? body.error.message : (body.error_description ?? body.error)
  return typeof message === 'string' ? `Google answered ${status}: ${message}` : `Google answered ${status}`
}

const DRAFT_ONLY = /only releases with status draft/i
const FINISH_SETUP = 'Finish setup in Play Console, or upload with `--status draft` and roll it out there.'

/** The answer's JSON, null when it has none, or a `PublishError` with Google's words when it isn't a success. */
async function readAnswer(response: Response): Promise<unknown> {
  const body: unknown = await response.json().catch(() => null)
  if (response.ok) return body
  const text = refusalText(response.status, body)
  throw new PublishError(DRAFT_ONLY.test(text) ? `${text}\n${FINISH_SETUP}` : text)
}

/** Requests to the API, signed in. */
interface Play {
  request: (method: string, path: string, body?: object) => Promise<unknown>
  upload: (path: string, bytes: Uint8Array<ArrayBuffer>, type: string) => Promise<unknown>
}

async function signIn({ fetch, env, now = new Date() }: PublishOptions): Promise<Play> {
  const assertion = signedJwt(readServiceAccount(env), now)
  const answer = await readAnswer(
    await fetch(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }),
  )
  if (!isObject(answer) || typeof answer.access_token !== 'string')
    throw new PublishError('Google’s sign-in gave no token.')
  const token = answer.access_token

  const send = async (url: string, init: RequestInit, type: string | null, timeoutMs: number) => {
    const headers = { authorization: `Bearer ${token}`, ...(type ? { 'content-type': type } : {}) }
    try {
      return await readAnswer(await fetch(`${API}${url}`, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) }))
    } catch (error) {
      if (error instanceof PublishError) throw new PublishError(error.message.replaceAll(token, '[token]'))
      throw error
    }
  }
  return {
    request: (method, path, body) =>
      send(
        path,
        { method, ...(body ? { body: JSON.stringify(body) } : {}) },
        body ? 'application/json' : null,
        REQUEST_TIMEOUT_MS,
      ),
    upload: (path, bytes, type) =>
      send(`/upload${path}?uploadType=media`, { method: 'POST', body: bytes }, type, UPLOAD_TIMEOUT_MS),
  }
}

/**
 * Opens an edit, does `work` in it, and commits it, or deletes it when `mode` is `'discard'` or anything fails. An
 * edit that can't be deleted ends by itself, so what failed first is what is said.
 */
async function inEdit(play: Play, mode: 'commit' | 'discard', work: (edit: string) => Promise<void>): Promise<void> {
  const opened = await play.request('POST', `${APP_PATH}/edits`)
  if (!isObject(opened) || typeof opened.id !== 'string') throw new PublishError('Google opened no edit.')
  const edit = `${APP_PATH}/edits/${opened.id}`
  try {
    await work(edit)
    if (mode === 'commit') await play.request('POST', `${edit}:commit`)
  } catch (error) {
    await play.request('DELETE', edit).catch(() => {})
    throw error
  }
  if (mode === 'discard') await play.request('DELETE', edit)
}

interface Release {
  name?: string
  versionCodes: string[]
  status: string
  userFraction?: number
  releaseNotes?: unknown[]
}

/** The releases of a track as the API lists them; one without a version, as Play may keep, is left out. */
function releasesOf(track: unknown): Release[] {
  const releases = isObject(track) && Array.isArray(track.releases) ? track.releases : []
  return releases.filter(isObject).flatMap(({ name, versionCodes, status, userFraction, releaseNotes }) =>
    Array.isArray(versionCodes) && versionCodes.length > 0 && typeof status === 'string'
      ? [
          {
            ...(typeof name === 'string' ? { name } : {}),
            versionCodes: versionCodes.map(String),
            status,
            ...(typeof userFraction === 'number' ? { userFraction } : {}),
            ...(Array.isArray(releaseNotes) ? { releaseNotes } : {}),
          },
        ]
      : [],
  )
}

const RELEASED = ['completed', 'inProgress'] as const

/** Which of a track's releases stay beside a new one, by the new one's status; none beside one for everyone. */
const KEPT_BESIDE: Readonly<Record<string, readonly string[]>> = { draft: RELEASED, inProgress: ['completed'] }

const describeRelease = ({ name, versionCodes, status, userFraction }: Release) =>
  `${name ?? 'unnamed'} (${versionCodes.join(', ')}) ${status}${userFraction === undefined ? '' : `, ${Math.round(userFraction * 100)}%`}`

/** A release's status: for everyone, or for `rollout` of the readers. */
const rolledOut = (rollout: number): Pick<Release, 'status' | 'userFraction'> =>
  rollout < 1 ? { status: 'inProgress', userFraction: rollout } : { status: 'completed' }

const folders = (path: string) =>
  existsSync(path)
    ? readdirSync(path, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : []

const text = (path: string) => readFileSync(path, 'utf8').trim()

/** What's new, in each language that says. */
function releaseNotes(root: string): { language: string; text: string }[] {
  return folders(join(root, LISTINGS)).flatMap((language) => {
    const path = join(root, LISTINGS, language, 'whats-new.txt')
    return existsSync(path) ? [{ language, text: text(path) }] : []
  })
}

/** The version the app is built as, from `android/version.properties`. */
function appVersion(root: string): { code: string; name: string } {
  const properties = text(join(root, 'android/version.properties'))
  const code = /^versionCode=(\d+)$/m.exec(properties)?.[1]
  const name = /^versionName=(.+)$/m.exec(properties)?.[1]
  if (!code || !name) throw new PublishError('android/version.properties has no versionCode or versionName.')
  return { code, name }
}

async function check(play: Play, { log }: PublishOptions) {
  await inEdit(play, 'discard', async (edit) => {
    const answer = await play.request('GET', `${edit}/tracks`)
    const tracks = isObject(answer) && Array.isArray(answer.tracks) ? answer.tracks.filter(isObject) : []
    for (const track of tracks) log(`${track.track}: ${releasesOf(track).map(describeRelease).join('; ') || 'nothing'}`)
  })
  log('Signed in, and nothing was changed.')
}

/** A certificate's SHA-256 as `assetlinks.json` has it: upper-case hex pairs with colons. */
export function colonForm(hash: string): string {
  const bare = hash.replaceAll(':', '')
  const hex = /^[0-9a-f]{64}$/i.test(bare) ? bare : Buffer.from(hash, 'base64').toString('hex')
  if (hex.length !== 64) throw new PublishError(`${hash} isn’t a SHA-256, which is 32 bytes.`)
  return (hex.toUpperCase().match(/../g) ?? []).join(':')
}

async function fingerprints(play: Play, { log }: PublishOptions, versionCode: string) {
  const answer = await play.request('GET', `${APP_PATH}/generatedApks/${versionCode}`)
  const keys = isObject(answer) && Array.isArray(answer.generatedApks) ? answer.generatedApks.filter(isObject) : []
  const hashes = keys.map((key) => key.certificateSha256Hash).filter((hash) => typeof hash === 'string')
  if (hashes.length === 0) throw new PublishError(`Play has no signed APKs of version ${versionCode} yet.`)
  for (const fingerprint of new Set(hashes.map(colonForm))) log(fingerprint)
}

async function upload(play: Play, { log, root }: PublishOptions, track: Track, status: 'draft' | number) {
  const path = join(root, BUNDLE)
  if (!existsSync(path)) throw new PublishError(`No bundle at ${BUNDLE}. Run ./gradlew bundleProdRelease in android/.`)
  const version = appVersion(root)
  const notes = releaseNotes(root)
  await inEdit(play, 'commit', async (edit) => {
    const bundle = await play.upload(`${edit}/bundles`, new Uint8Array(readFileSync(path)), 'application/octet-stream')
    const uploaded = isObject(bundle) ? String(bundle.versionCode) : 'none'
    if (uploaded !== version.code)
      throw new PublishError(
        `The bundle is version ${uploaded}, but android/version.properties says ${version.code}. Build it again.`,
      )
    const release: Release = {
      name: version.name,
      versionCodes: [version.code],
      ...(status === 'draft' ? { status } : rolledOut(status)),
      ...(notes.length > 0 ? { releaseNotes: notes } : {}),
    }
    await putRelease(play, edit, track, release)
  })
  log(`Version ${version.name} (${version.code}) is on ${track}${status === 'draft' ? ' as a draft' : ''}.`)
}

/**
 * Sets a track's release. A list without a version readers have could take it away, so while the new one goes to some
 * readers only, the version everyone else has stays beside it, and beside a draft everything released does.
 */
async function putRelease(play: Play, edit: string, track: Track, release: Release) {
  const kept = KEPT_BESIDE[release.status] ?? []
  const others =
    kept.length > 0
      ? releasesOf(await play.request('GET', `${edit}/tracks/${track}`)).filter(
          (other) =>
            kept.includes(other.status) && !other.versionCodes.some((code) => release.versionCodes.includes(code)),
        )
      : []
  await play.request('PUT', `${edit}/tracks/${track}`, { track, releases: [release, ...others] })
}

const newest = ({ versionCodes }: Release) => Math.max(...versionCodes.map(Number))

async function promote(play: Play, { log }: PublishOptions, from: Track, to: Track, rollout: number) {
  let promoted = ''
  await inEdit(play, 'commit', async (edit) => {
    const [tested] = releasesOf(await play.request('GET', `${edit}/tracks/${from}`))
      .filter(({ status }) => isOneOf(status, RELEASED))
      .sort((a, b) => newest(b) - newest(a))
    if (!tested) throw new PublishError(`${from} has no released version to promote.`)
    const { name, versionCodes, releaseNotes: notes } = tested
    const release: Release = {
      ...(name ? { name } : {}),
      versionCodes,
      ...rolledOut(rollout),
      ...(notes ? { releaseNotes: notes } : {}),
    }
    await putRelease(play, edit, to, release)
    promoted = describeRelease(release)
  })
  log(`${to}: ${promoted}`)
}

/** The pictures a language has, by type, each type's in the order of its files' names. */
function picturesOf(folder: string): { type: string; files: string[] }[] {
  const single = SINGLE_IMAGES.map((type) => ({ type, files: [join(folder, `${type}.png`)].filter(existsSync) }))
  const several = SCREENSHOTS.map((type) => {
    const shots = join(folder, type)
    const names = existsSync(shots) ? readdirSync(shots).filter((name) => name.endsWith('.png')) : []
    return { type, files: names.sort().map((name) => join(shots, name)) }
  })
  return [...single, ...several].filter(({ files }) => files.length > 0)
}

async function listing(play: Play, { log, root }: PublishOptions) {
  const languages = folders(join(root, LISTINGS))
  if (languages.length === 0) throw new PublishError(`No listing in ${LISTINGS}/.`)
  await inEdit(play, 'commit', async (edit) => {
    for (const language of languages) {
      const folder = join(root, LISTINGS, language)
      const path = `${edit}/listings/${language}`
      await play.request('PUT', path, {
        language,
        title: text(join(folder, 'title.txt')),
        shortDescription: text(join(folder, 'short.txt')),
        fullDescription: text(join(folder, 'full.txt')),
      })
      for (const { type, files } of picturesOf(join(folder, 'images'))) {
        await play.request('DELETE', `${path}/${type}`)
        for (const file of files) await play.upload(`${path}/${type}`, new Uint8Array(readFileSync(file)), 'image/png')
      }
    }
  })
  log(`Sent the listing in ${languages.join(', ')}.`)
}

const isTrack = (value: unknown): value is Track => isOneOf(value, TRACKS)

/** The share of readers `--rollout` names, everyone when it is left out; null when it isn't over 0 and at most 1. */
function rolloutOf(value: string | undefined): number | null {
  const rollout = value === undefined ? 1 : Number(value)
  return rollout > 0 && rollout <= 1 ? rollout : null
}

type Command = (play: Play, options: PublishOptions) => Promise<void>

/** What the command line asks for, or null when it isn't one of the commands above. */
function commandOf(argv: string[]): Command | null {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      track: { type: 'string' },
      status: { type: 'string' },
      rollout: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
    },
  })
  const [command, versionCode, ...rest] = positionals
  const { track, status, from, to } = values
  const rollout = rolloutOf(values.rollout)
  if (rollout === null || rest.length > 0 || (versionCode !== undefined && command !== 'fingerprints')) return null
  switch (command) {
    case 'check':
      return check
    case 'listing':
      return listing
    case 'fingerprints':
      if (!versionCode || !/^\d+$/.test(versionCode)) return null
      return (play, options) => fingerprints(play, options, versionCode)
    case 'promote':
      if (!isTrack(from) || !isTrack(to)) return null
      return (play, options) => promote(play, options, from, to, rollout)
    case 'upload':
      if (!isTrack(track)) return null
      if (status === 'draft') {
        if (values.rollout) return null
        return (play, options) => upload(play, options, track, 'draft')
      }
      if (status === undefined || status === 'completed') {
        return (play, options) => upload(play, options, track, rollout)
      }
      return null
    default:
      return null
  }
}

/** Runs one command and answers the exit code: 0 done, 1 refused or failed, 2 not a command. */
export async function run(argv: string[], options: PublishOptions): Promise<number> {
  let command: Command | null = null
  try {
    command = commandOf(argv)
  } catch {
    /** An option it doesn't know, which the usage below answers. */
  }
  if (!command) {
    options.log(USAGE)
    return 2
  }
  try {
    await command(await signIn(options), options)
    return 0
  } catch (error) {
    if (!(error instanceof PublishError)) throw error
    options.log(error.message)
    return 1
  }
}

if (import.meta.main)
  process.exitCode = await run(process.argv.slice(2), {
    fetch,
    log: console.log,
    env: process.env,
    root: join(import.meta.dirname, '../..'),
  })
