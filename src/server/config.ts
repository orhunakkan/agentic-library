import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { GB } from '../shared/audiobooks/limits.ts'
import { KB, MAX_BOOK_HTML_BYTES, MB } from '../shared/import/limits.ts'
import { DEFAULT_LIMITS, type InstanceLimits } from '../shared/limits/limits.ts'
import { SIGNUP_MODES, type SignupMode } from '../shared/signup/signup.ts'
import { parseEmail } from './email/input.ts'
import { type LogFormat, parseLogFormat } from './log.ts'
import { isProxyEntry } from './security.ts'

export interface Kek {
  key: Buffer
  id: number
}

export interface Config {
  production: boolean
  databaseUrl: string | null
  kek: Kek | null
  kekPrevious: Kek | null
  appOrigin: string
  cookieSecure: boolean
  anthropicApiBase: string
  openAiApiBase: string
  geminiApiBase: string
  elevenLabsApiBase: string
  readwiseApiBase: string
  openLibraryBase: string
  openLibraryCoversBase: string
  openLibraryContact: string | null
  /** The operator's Google Books key; null, the default, never asks Google Books. */
  googleBooksApiKey: string | null
  googleBooksBase: string
  librivoxBase: string
  /** Project Gutenberg, searched for free public-domain books on /account/books; null when FREE_BOOKS=off. */
  gutenbergBase: string | null
  wiktionaryBase: string
  wikipediaBase: string
  wikimediaContact: string | null
  githubApiBase: string
  githubRawBase: string
  githubToken: string | null
  mail: MailConfig | null
  mailWebhookKey: Buffer | null
  /** Email to Folio: the domain readers' addresses use and the secret its mail route posts with; null turns it off. */
  mailIn: {
    domain: string
    secret: Buffer
    /**
     * The receiving server whose Authentication-Results Folio trusts, MAIL_IN_AUTHSERV_ID. Unset, only the Cloudflare
     * worker's messages are read, by Cloudflare's own name.
     */
    authservId: string | null
    /** Whether mail whose sender didn't pass DMARC is refused (MAIL_IN_REQUIRE_DMARC), rather than kept and marked. */
    requireDmarc: boolean
  } | null
  signup: SignupMode
  siteContact: SiteContact | null
  /** Where the code is published, linked from the footers. Null hides the link. */
  sourceUrl: string | null
  voicesDir: string
  audiobooksDir: string | null
  /**
   * The folder the backup job writes `last-success.prom` and `last-restore-check.prom` to, for the System page; null
   * when unset, and the page says Folio doesn't know about the backups.
   */
  backupStatusDir: string | null
  articleTestHosts: string[]
  /** Whether readers' AI endpoints may be on private and loopback addresses, such as an Ollama on this machine. */
  aiEndpointPrivate: boolean
  /** Whether readers' webhooks may go to private and loopback addresses, such as a Home Assistant on this network. */
  webhookPrivate: boolean
  /**
   * The operator's own transcription server, such as whisper.cpp's, which readers' audiobooks may be sent to: the base
   * of its OpenAI-compatible API, TRANSCRIPTION_URL, and the model it is asked for. Null, the default, turns it off.
   */
  transcription: { baseUrl: string; model: string } | null
  limits: InstanceLimits
  /** Single sign-on through OpenID Connect, or null when OIDC_ISSUER is unset, which turns it off. */
  oidc: OidcConfig | null
  /** How `log.ts` writes lines: JSON objects, the default in production, or text for a terminal. */
  logFormat: LogFormat
  /** Where `error-reporting.ts` sends server errors, a Sentry-compatible DSN such as GlitchTip's; null turns it off. */
  errorReportingDsn: string | null
  /** Where `scripts/serve.ts` serves Prometheus metrics, apart from the site; null when METRICS_PORT is unset. */
  metrics: { port: number; host: string } | null
  /**
   * The reverse proxies whose `X-Real-IP` gives the client's address, each an address or a range: TRUSTED_PROXIES,
   * 127.0.0.1 and ::1 unless set. A request from anywhere else is known by its socket's address.
   */
  trustedProxies: readonly string[]
  /**
   * The Android apps that may open this site's pages as their own, ANDROID_APPS, each with the SHA-256 fingerprints of
   * the keys that sign it. Empty, the default, vouches for none.
   */
  androidApps: AndroidApp[]
}

export interface AndroidApp {
  packageName: string
  fingerprints: string[]
}

export interface OidcConfig {
  issuer: string
  clientId: string
  /** Null for a public client, which authenticates with PKCE alone. */
  clientSecret: string | null
  /** What the button says after "Sign in with". */
  name: string
  /** True only for an http://localhost or http://127.0.0.1 issuer outside production, such as a local Keycloak. */
  allowHttp: boolean
  /** Whether a first sign-in links the one enabled account whose confirmed email matches the verified claim. */
  linkByEmail: boolean
  /** Whether a first sign-in that links no account makes a new member, with no password. */
  newAccounts: boolean
  /** The claim that lists the reader's groups, in the ID token or UserInfo. */
  groupsClaim: string
  /** Groups whose readers are admins, and everyone else a member, at each sign-in. Empty: roles are Folio's own. */
  adminGroups: string[]
  /** The groups allowed to sign in with single sign-on. Empty: everyone the provider lets through. */
  allowedGroups: string[]
}

export interface SiteContact {
  kind: 'email' | 'url'
  value: string
}

export type MailConfig =
  | { transport: 'resend'; from: string; apiKey: string; apiBase: string }
  | { transport: 'capture'; from: string; dir: string }

export class ConfigError extends Error {
  name = 'ConfigError'
}

type Env = Record<string, string | undefined>
type ReadFile = (path: string) => string | null

export function kekId(key: Buffer): number {
  return createHash('sha256').update('agentic-library:kek-id:').update(key).digest().readInt16BE(0)
}

function parseKek(value: string | null | undefined, name: string): Kek | null {
  const text = value?.trim()
  if (!text) return null
  const key = Buffer.from(text, 'base64')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text) || key.length !== 32)
    throw new ConfigError(`${name} must be base64 for exactly 32 bytes (generate one with: openssl rand -base64 32)`)
  return { key, id: kekId(key) }
}

function parseOrigin(value: string, name: string): string {
  const url = URL.parse(value)
  if (!url) throw new ConfigError(`${name} must be an origin such as https://agenticlibrary.app, got "${value}"`)
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== value.replace(/\/$/, ''))
    throw new ConfigError(`${name} must be an origin such as https://agenticlibrary.app (no path), got "${value}"`)
  return url.origin
}

function parseBase(value: string | undefined, fallback: string, name: string): string {
  const text = (value?.trim() || fallback).replace(/\/+$/, '')
  const protocol = URL.parse(text)?.protocol
  if (protocol !== 'https:' && protocol !== 'http:')
    throw new ConfigError(`${name} must be an http: or https: URL, got "${value}"`)
  return text
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

function requireLocalhost(appOrigin: string, what: string): void {
  const host = new URL(appOrigin).hostname
  if (!LOCAL_HOSTS.has(host)) throw new ConfigError(`${what} only runs on localhost or 127.0.0.1, not ${host}`)
}

const hasControlCharacter = (text: string) =>
  [...text].some((c) => (c.codePointAt(0) ?? 0) < 0x20 || c.codePointAt(0) === 0x7f)

function parseContact(value: string | undefined, name: string): string | null {
  const text = value?.trim()
  if (!text) return null
  if (text.length > 100 || hasControlCharacter(text) || /[();]/.test(text))
    throw new ConfigError(`${name} must be at most 100 characters, without control characters, ( ) or ;`)
  return text
}

function parseWikipediaBase(value: string | undefined): string {
  const text = value?.trim() || 'https://{lang}.wikipedia.org'
  if (text.split('{lang}').length !== 2)
    throw new ConfigError(
      `WIKIPEDIA_BASE must contain {lang} once, such as https://{lang}.wikipedia.org, got "${value}"`,
    )
  parseBase(text.replace('{lang}', 'en'), '', 'WIKIPEDIA_BASE')
  return text.replace(/\/+$/, '')
}

function parseMailFrom(value: string | undefined): string {
  const text = value?.trim() ?? ''
  const named = /^([^<>]*)<([^<>]*)>$/.exec(text)
  const name = named ? (named[1] ?? '').trim() : ''
  const address = parseEmail(named ? named[2] : text)
  if (!address || name.length > 60 || hasControlCharacter(name) || name.includes('"') || (named && !name))
    throw new ConfigError(
      `MAIL_FROM must be an address or Name <address> (a name of at most 60 characters, no quotes), got "${text}"`,
    )
  return named ? `${name} <${address}>` : address
}

function parseGitHubToken(value: string | null | undefined): string | null {
  const text = value?.trim()
  if (!text) return null
  if (!/^github_pat_[A-Za-z0-9_]{22,255}$/.test(text))
    throw new ConfigError('GITHUB_TOKEN (the github_token credential) must be a fine-grained token, github_pat_…')
  return text
}

function parseGoogleBooksKey(value: string | null | undefined): string | null {
  const text = value?.trim()
  if (!text) return null
  if (!/^[\w.-]{20,200}$/.test(text))
    throw new ConfigError('GOOGLE_BOOKS_API_KEY (the google_books_api_key credential) must be a Google API key')
  return text
}

function parseResendKey(value: string | null | undefined): string {
  const text = value?.trim()
  if (!text) throw new ConfigError('MAIL_TRANSPORT=resend needs RESEND_API_KEY (the resend_api_key credential)')
  if (!/^re_\S+$/.test(text) || text.length > 200)
    throw new ConfigError('RESEND_API_KEY must start with re_, with no whitespace, and be at most 200 characters')
  return text
}

function parseWebhookSecret(value: string | null | undefined): Buffer | null {
  const text = value?.trim()
  if (!text) return null
  const encoded = text.startsWith('whsec_') ? text.slice('whsec_'.length) : ''
  const key = Buffer.from(encoded, 'base64')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || key.length < 16)
    throw new ConfigError('RESEND_WEBHOOK_SECRET must be whsec_ followed by base64 for at least 16 bytes')
  return key
}

const HOST_LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const BARE_HOST = new RegExp(`^${HOST_LABEL}(?:\\.${HOST_LABEL})*$`)

/**
 * Email to Folio, on when MAIL_IN_DOMAIN is set, which then needs a secret of at least 32 characters. The DMARC
 * result is read from MAIL_IN_AUTHSERV_ID's Authentication-Results, or with it unset from Cloudflare Email Routing's on
 * mail the Cloudflare worker delivers.
 */
function parseMailIn(env: Env, credential: (name: string) => string | null): Config['mailIn'] {
  const domain = env.MAIL_IN_DOMAIN?.trim().toLowerCase()
  if (!domain) return null
  if (domain.length > 200 || !BARE_HOST.test(domain))
    throw new ConfigError(
      `MAIL_IN_DOMAIN must be a bare hostname of at most 200 characters, such as in.example.com, got "${domain}"`,
    )
  const secret = (credential('mail_in_secret') ?? env.MAIL_IN_SECRET)?.trim()
  if (!secret)
    throw new ConfigError('MAIL_IN_DOMAIN needs MAIL_IN_SECRET (the mail_in_secret credential), at least 32 characters')
  if (secret.length < 32 || secret.length > 500 || !/^[\x21-\x7e]+$/.test(secret))
    throw new ConfigError(
      'MAIL_IN_SECRET must be at least 32 characters, without whitespace (generate one with: openssl rand -hex 32)',
    )
  const authservId = env.MAIL_IN_AUTHSERV_ID?.trim().toLowerCase() || null
  if (authservId !== null && (authservId.length > 200 || !BARE_HOST.test(authservId)))
    throw new ConfigError(
      `MAIL_IN_AUTHSERV_ID must be the hostname your mail server names in Authentication-Results, got "${authservId}"`,
    )
  const requireDmarc = parseSwitch(env.MAIL_IN_REQUIRE_DMARC, 'MAIL_IN_REQUIRE_DMARC') ?? false
  return { domain, secret: Buffer.from(secret), authservId, requireDmarc }
}

function parseMail(env: Env, credential: (name: string) => string | null, appOrigin: string): MailConfig | null {
  const transport = env.MAIL_TRANSPORT?.trim()
  if (!transport) return null
  if (transport !== 'resend' && transport !== 'capture')
    throw new ConfigError(`MAIL_TRANSPORT must be resend or capture, got "${transport}"`)
  const from = parseMailFrom(env.MAIL_FROM)
  if (transport === 'capture') {
    requireLocalhost(appOrigin, 'MAIL_TRANSPORT=capture')
    return { transport, from, dir: env.MAIL_CAPTURE_DIR?.trim() || '.mail' }
  }
  return {
    transport,
    from,
    apiKey: parseResendKey(credential('resend_api_key') ?? env.RESEND_API_KEY),
    apiBase: parseBase(env.RESEND_API_BASE, 'https://api.resend.com', 'RESEND_API_BASE'),
  }
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function isValidArticleTestHost(entry: string): boolean {
  const url = URL.parse(`http://${entry}`)
  const portMatch = /:(\d+)$/.exec(entry)
  if (!url || !portMatch) return false
  const port = Number(portMatch[1])
  return (
    LOOPBACK_HOSTS.has(url.hostname) &&
    port >= 1 &&
    port <= 65535 &&
    url.username === '' &&
    url.password === '' &&
    url.pathname === '/' &&
    url.search === '' &&
    url.hash === '' &&
    entry === `${url.hostname}:${port}`
  )
}

function parseArticleTestHosts(value: string | undefined, appOrigin: string, production: boolean): string[] {
  const hosts = (value ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
  if (!hosts.length) return []
  if (production) throw new ConfigError('ARTICLE_TEST_HOSTS is not allowed in production')
  requireLocalhost(appOrigin, 'ARTICLE_TEST_HOSTS')
  for (const entry of hosts)
    if (!isValidArticleTestHost(entry))
      throw new ConfigError(
        `ARTICLE_TEST_HOSTS must be loopback host:port pairs (localhost, 127.0.0.1, or [::1]), got "${entry}"`,
      )
  return hosts
}

function parsePrivateAddresses(value: string | undefined, name: string): boolean {
  const text = value?.trim()
  if (!text) return false
  if (text !== 'allow') throw new ConfigError(`${name} must be allow or unset, got "${value}"`)
  return true
}

/** The longest model name that is kept with a transcript. */
const MODEL_MAX = 200

/**
 * The transcription server, off unless TRANSCRIPTION_URL is set. It is sent no key, so an address with a password in it
 * is refused, without repeating it, rather than silently called without.
 */
function parseTranscription(env: Env): Config['transcription'] {
  const address = env.TRANSCRIPTION_URL?.trim()
  const model = env.TRANSCRIPTION_MODEL?.trim()
  if (!address) {
    if (model) throw new ConfigError('TRANSCRIPTION_MODEL is set, but TRANSCRIPTION_URL is missing')
    return null
  }
  const url = URL.parse(address)
  if (url?.username || url?.password || url?.search || url?.hash)
    throw new ConfigError('TRANSCRIPTION_URL must have no user name, password, query or fragment')
  if (model && (model.length > MODEL_MAX || hasControlCharacter(model)))
    throw new ConfigError(`TRANSCRIPTION_MODEL must be at most ${MODEL_MAX} characters, without control characters`)
  return { baseUrl: parseBase(address, '', 'TRANSCRIPTION_URL'), model: model || 'whisper-1' }
}

function parseGutenbergBase(env: Env): string | null {
  const freeBooks = env.FREE_BOOKS?.trim().toLowerCase()
  if (freeBooks === 'off') return null
  if (freeBooks) throw new ConfigError(`FREE_BOOKS must be off or unset, got "${env.FREE_BOOKS}"`)
  return parseBase(env.GUTENBERG_BASE, 'https://www.gutenberg.org', 'GUTENBERG_BASE')
}

function parseSignup(value: string | undefined, mail: MailConfig | null): SignupMode {
  const text = value?.trim().toLowerCase()
  if (!text) return 'invite'
  const mode = SIGNUP_MODES.find((m) => m === text)
  if (!mode) throw new ConfigError(`SIGNUP must be off, invite or open, got "${value}"`)
  if (mode === 'open' && !mail) throw new ConfigError('SIGNUP=open needs mail (set MAIL_TRANSPORT)')
  return mode
}

const isHttpsUrl = (text: string) =>
  text.length <= 200 && /^https:\/\/\S+$/.test(text) && URL.parse(text)?.protocol === 'https:'

/** An https:// URL of at most 200 characters, or null when unset. Shared by SITE_CONTACT and SOURCE_URL. */
export function parseHttpsUrl(value: string | undefined, name: string): string | null {
  const text = value?.trim()
  if (!text) return null
  if (isHttpsUrl(text)) return text
  throw new ConfigError(`${name} must be an https:// URL of at most 200 characters`)
}

function parseSiteContact(value: string | undefined): SiteContact | null {
  const text = value?.trim()
  if (!text) return null
  if (!text.includes('@') && isHttpsUrl(text)) return { kind: 'url', value: text }
  const email = text.includes('@') ? parseEmail(text) : null
  if (email) return { kind: 'email', value: email }
  throw new ConfigError('SITE_CONTACT must be an email address or an https:// URL of at most 200 characters')
}

/** Sizes are binary, as in the rest of the code: 1GB is 1024³ bytes. */
const SIZE_UNITS = { KB, MB, GB } as const
const SIZE = /^(\d{1,7}) ?(KB|MB|GB)$/i

function parseSize(value: string | undefined, name: string, fallback: number): number {
  const text = value?.trim()
  if (!text) return fallback
  const match = SIZE.exec(text)
  const unit = match?.[2]?.toUpperCase() as keyof typeof SIZE_UNITS | undefined
  const bytes = match && unit ? Number(match[1]) * SIZE_UNITS[unit] : 0
  if (!bytes || !Number.isSafeInteger(bytes))
    throw new ConfigError(`${name} must be a size such as 500MB or 2GB, got "${value}"`)
  return bytes
}

function parseCount(value: string | undefined, name: string, fallback: number): number {
  const text = value?.trim()
  if (!text) return fallback
  const count = /^\d{1,9}$/.test(text) ? Number(text) : 0
  if (!count) throw new ConfigError(`${name} must be a whole number above 0, got "${value}"`)
  return count
}

function parseLimits(env: Env): InstanceLimits {
  const limits: InstanceLimits = {
    userAudioBytes: parseSize(env.LIMIT_USER_AUDIO, 'LIMIT_USER_AUDIO', DEFAULT_LIMITS.userAudioBytes),
    audiobookBytes: parseSize(env.LIMIT_AUDIOBOOK_SIZE, 'LIMIT_AUDIOBOOK_SIZE', DEFAULT_LIMITS.audiobookBytes),
    userPictureBytes: parseSize(env.LIMIT_USER_PICTURES, 'LIMIT_USER_PICTURES', DEFAULT_LIMITS.userPictureBytes),
    books: parseCount(env.LIMIT_BOOKS, 'LIMIT_BOOKS', DEFAULT_LIMITS.books),
    articles: parseCount(env.LIMIT_ARTICLES, 'LIMIT_ARTICLES', DEFAULT_LIMITS.articles),
    articleTextBytes: parseSize(env.LIMIT_ARTICLE_TEXT, 'LIMIT_ARTICLE_TEXT', DEFAULT_LIMITS.articleTextBytes),
  }
  if (limits.audiobookBytes > limits.userAudioBytes)
    throw new ConfigError('LIMIT_AUDIOBOOK_SIZE must not be larger than LIMIT_USER_AUDIO')
  if (limits.articleTextBytes > MAX_BOOK_HTML_BYTES)
    throw new ConfigError('LIMIT_ARTICLE_TEXT must be at most 8MB, the most text a book can hold')
  return limits
}

export function parseConfig(env: Env, readFile: ReadFile = readOptionalFile): Config {
  const production = env.NODE_ENV === 'production'
  const credential = (name: string) =>
    env.CREDENTIALS_DIRECTORY ? readFile(join(env.CREDENTIALS_DIRECTORY, name)) : null

  const databaseUrl = env.DATABASE_URL?.trim() || null
  if (databaseUrl && !/^postgres(ql)?:\/\//.test(databaseUrl))
    throw new ConfigError('DATABASE_URL must start with postgres://')
  const kek = parseKek(credential('kek') ?? env.KEK, 'KEK')
  const kekPrevious = parseKek(credential('kek_previous') ?? env.KEK_PREVIOUS, 'KEK_PREVIOUS')
  if (kek && kekPrevious && kek.id === kekPrevious.id) throw new ConfigError('KEK_PREVIOUS is the same key as KEK')

  const cookieSecure = parseSwitch(env.COOKIE_SECURE, 'COOKIE_SECURE') !== false

  if (production) {
    const missing = [
      !databaseUrl && 'DATABASE_URL',
      !kek && 'KEK (the kek credential or the KEK variable)',
      !env.APP_ORIGIN && 'APP_ORIGIN',
    ].filter(Boolean)
    if (missing.length > 0) throw new ConfigError(`Missing configuration: ${missing.join(', ')}`)
  }

  const appOrigin = parseOrigin(env.APP_ORIGIN?.trim() || `http://localhost:${env.PORT ?? 3000}`, 'APP_ORIGIN')
  const mail = parseMail(env, credential, appOrigin)
  const signup = parseSignup(env.SIGNUP, mail)
  const siteContact = parseSiteContact(env.SITE_CONTACT)
  if (production && signup === 'open' && !siteContact)
    throw new ConfigError('SIGNUP=open needs SITE_CONTACT for the privacy page')
  return {
    production,
    databaseUrl,
    kek,
    kekPrevious,
    appOrigin,
    cookieSecure,
    anthropicApiBase: (env.ANTHROPIC_API_BASE?.trim() || 'https://api.anthropic.com').replace(/\/+$/, ''),
    openAiApiBase: parseBase(env.OPENAI_API_BASE, 'https://api.openai.com', 'OPENAI_API_BASE'),
    geminiApiBase: parseBase(env.GEMINI_API_BASE, 'https://generativelanguage.googleapis.com', 'GEMINI_API_BASE'),
    elevenLabsApiBase: parseBase(env.ELEVENLABS_API_BASE, 'https://api.elevenlabs.io', 'ELEVENLABS_API_BASE'),
    readwiseApiBase: parseBase(env.READWISE_API_BASE, 'https://readwise.io', 'READWISE_API_BASE'),
    openLibraryBase: parseBase(env.OPEN_LIBRARY_BASE, 'https://openlibrary.org', 'OPEN_LIBRARY_BASE'),
    openLibraryCoversBase: parseBase(
      env.OPEN_LIBRARY_COVERS_BASE,
      'https://covers.openlibrary.org',
      'OPEN_LIBRARY_COVERS_BASE',
    ),
    openLibraryContact: parseContact(env.OPEN_LIBRARY_CONTACT, 'OPEN_LIBRARY_CONTACT'),
    googleBooksApiKey: parseGoogleBooksKey(credential('google_books_api_key') ?? env.GOOGLE_BOOKS_API_KEY),
    googleBooksBase: parseBase(env.GOOGLE_BOOKS_BASE, 'https://www.googleapis.com/books/v1', 'GOOGLE_BOOKS_BASE'),
    librivoxBase: parseBase(env.LIBRIVOX_BASE, 'https://librivox.org', 'LIBRIVOX_BASE'),
    gutenbergBase: parseGutenbergBase(env),
    wiktionaryBase: parseBase(env.WIKTIONARY_BASE, 'https://en.wiktionary.org', 'WIKTIONARY_BASE'),
    wikipediaBase: parseWikipediaBase(env.WIKIPEDIA_BASE),
    wikimediaContact: parseContact(env.WIKIMEDIA_CONTACT, 'WIKIMEDIA_CONTACT'),
    githubApiBase: parseBase(env.GITHUB_API_BASE, 'https://api.github.com', 'GITHUB_API_BASE'),
    githubRawBase: parseBase(env.GITHUB_RAW_BASE, 'https://raw.githubusercontent.com', 'GITHUB_RAW_BASE'),
    githubToken: parseGitHubToken(credential('github_token') ?? env.GITHUB_TOKEN),
    mail,
    mailWebhookKey: parseWebhookSecret(credential('resend_webhook_secret') ?? env.RESEND_WEBHOOK_SECRET),
    mailIn: parseMailIn(env, credential),
    signup,
    siteContact,
    sourceUrl: parseHttpsUrl(env.SOURCE_URL, 'SOURCE_URL'),
    voicesDir: voicesDirOf(env),
    audiobooksDir: parseAbsoluteDir(env.AUDIOBOOKS_DIR, 'AUDIOBOOKS_DIR'),
    backupStatusDir: parseAbsoluteDir(env.BACKUP_STATUS_DIR, 'BACKUP_STATUS_DIR'),
    articleTestHosts: parseArticleTestHosts(env.ARTICLE_TEST_HOSTS, appOrigin, production),
    aiEndpointPrivate: parsePrivateAddresses(env.AI_ENDPOINT_PRIVATE_ADDRESSES, 'AI_ENDPOINT_PRIVATE_ADDRESSES'),
    webhookPrivate: parsePrivateAddresses(env.WEBHOOK_PRIVATE_ADDRESSES, 'WEBHOOK_PRIVATE_ADDRESSES'),
    transcription: parseTranscription(env),
    limits: parseLimits(env),
    oidc: parseOidc(env, credential, production),
    logFormat: checkedLogFormat(env),
    errorReportingDsn: parseDsn(env.ERROR_REPORTING_DSN),
    metrics: parseMetrics(env),
    trustedProxies: parseTrustedProxies(env.TRUSTED_PROXIES),
    androidApps: parseAndroidApps(env.ANDROID_APPS),
  }
}

function parseIssuer(text: string, production: boolean): { issuer: string; allowHttp: boolean } {
  const url = URL.parse(text)
  const allowHttp = url?.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname) && !production
  if (
    !url ||
    (url.protocol !== 'https:' && !allowHttp) ||
    url.search ||
    url.hash ||
    text.includes('#') ||
    url.username ||
    url.password ||
    text.length > 500 ||
    /\s/.test(text)
  )
    throw new ConfigError(
      `OIDC_ISSUER must be an https:// URL of at most 500 characters, without a query or fragment (http://localhost is allowed outside production), got "${text}"`,
    )
  return { issuer: text, allowHttp }
}

function parseOidcText(value: string | null | undefined, name: string, max: number): string | null {
  const text = value?.trim()
  if (!text) return null
  if (text.length > max || hasControlCharacter(text))
    throw new ConfigError(`${name} must be at most ${max} characters, without control characters`)
  return text
}

/** A comma-separated list of group names, each trimmed, empty ones dropped; null when nothing is left. */
function parseGroups(value: string | undefined, name: string): string[] | null {
  const groups = (value ?? '')
    .split(',')
    .map((group) => parseOidcText(group, name, 255))
    .filter((group) => group !== null)
  return groups.length > 0 ? groups : null
}

/** true or false, any case; null when unset or empty. */
function parseSwitch(value: string | undefined, name: string): boolean | null {
  const text = value?.trim().toLowerCase()
  if (!text) return null
  if (text !== 'true' && text !== 'false') throw new ConfigError(`${name} must be true or false, got "${value}"`)
  return text === 'true'
}

/**
 * Single sign-on, off unless OIDC_ISSUER is set. The redirect URI is always `<APP_ORIGIN>/oidc/callback`, so it isn't
 * a setting.
 */
export function parseOidc(
  env: Env,
  credential: (name: string) => string | null,
  production: boolean,
): OidcConfig | null {
  const secret = parseOidcText(credential('oidc_client_secret') ?? env.OIDC_CLIENT_SECRET, 'OIDC_CLIENT_SECRET', 500)
  const clientId = parseOidcText(env.OIDC_CLIENT_ID, 'OIDC_CLIENT_ID', 255)
  const name = parseOidcText(env.OIDC_NAME, 'OIDC_NAME', 40)
  const linkByEmail = parseSwitch(env.OIDC_LINK_BY_EMAIL, 'OIDC_LINK_BY_EMAIL')
  const newAccounts = parseSwitch(env.OIDC_NEW_ACCOUNTS, 'OIDC_NEW_ACCOUNTS')
  const groupsClaim = parseOidcText(env.OIDC_GROUPS_CLAIM, 'OIDC_GROUPS_CLAIM', 100)
  const adminGroups = parseGroups(env.OIDC_ADMIN_GROUPS, 'OIDC_ADMIN_GROUPS')
  const allowedGroups = parseGroups(env.OIDC_ALLOWED_GROUPS, 'OIDC_ALLOWED_GROUPS')
  const issuerText = env.OIDC_ISSUER?.trim()
  if (!issuerText) {
    const given = [
      clientId && 'OIDC_CLIENT_ID',
      secret && 'OIDC_CLIENT_SECRET',
      name && 'OIDC_NAME',
      linkByEmail !== null && 'OIDC_LINK_BY_EMAIL',
      newAccounts !== null && 'OIDC_NEW_ACCOUNTS',
      groupsClaim && 'OIDC_GROUPS_CLAIM',
      adminGroups && 'OIDC_ADMIN_GROUPS',
      allowedGroups && 'OIDC_ALLOWED_GROUPS',
    ].find(Boolean)
    if (given) throw new ConfigError(`${given} is set, but OIDC_ISSUER is missing`)
    return null
  }
  if (!clientId) throw new ConfigError('OIDC_CLIENT_ID is required when OIDC_ISSUER is set')
  return {
    ...parseIssuer(issuerText, production),
    clientId,
    clientSecret: secret,
    name: name ?? 'single sign-on',
    linkByEmail: linkByEmail ?? false,
    newAccounts: newAccounts ?? false,
    groupsClaim: groupsClaim ?? 'groups',
    adminGroups: adminGroups ?? [],
    allowedGroups: allowedGroups ?? [],
  }
}

/** A folder's absolute path, set in `name`, or null when unset. */
function parseAbsoluteDir(value: string | undefined, name: string): string | null {
  const text = value?.trim()
  if (!text) return null
  if (!isAbsolute(text)) throw new ConfigError(`${name} must be an absolute path, got "${text}"`)
  return resolve(text)
}

/** A Sentry-compatible DSN: http(s)://<public key>@<host>/<project>, or null when unset. */
function parseDsn(value: string | undefined): string | null {
  const text = value?.trim()
  if (!text) return null
  const url = URL.parse(text)
  if (!url || !/^https?:$/.test(url.protocol) || !url.username || !/^\/[^/]+$/.test(url.pathname.replace(/\/$/, '')))
    throw new ConfigError('ERROR_REPORTING_DSN must be a DSN such as https://<key>@<host>/<project>')
  return text
}

const PORT_TEXT = /^\d{1,5}$/

/**
 * The metrics listener: METRICS_PORT, a port of its own, and METRICS_HOST, 127.0.0.1 unless set, so only this machine
 * scrapes it. Null when METRICS_PORT is unset. The site's own port (PORT, 3000 unless set) is refused, so metrics never
 * share the port readers reach.
 */
function parseMetrics(env: Env): { port: number; host: string } | null {
  const text = env.METRICS_PORT?.trim()
  if (!text) return null
  const port = Number(text)
  if (!PORT_TEXT.test(text) || port < 1 || port > 65_535)
    throw new ConfigError(`METRICS_PORT must be a port from 1 to 65535, got "${text}"`)
  if (port === Number(env.PORT?.trim() || 3000))
    throw new ConfigError('METRICS_PORT must differ from PORT, which serves the site')
  return { port, host: env.METRICS_HOST?.trim() || '127.0.0.1' }
}

const DEFAULT_TRUSTED_PROXIES = ['127.0.0.1', '::1']

function parseTrustedProxies(value: string | undefined): readonly string[] {
  const entries = (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  if (!entries.length) return DEFAULT_TRUSTED_PROXIES
  const wrong = entries.find((entry) => !isProxyEntry(entry))
  if (wrong !== undefined)
    throw new ConfigError(`TRUSTED_PROXIES must list IP addresses or ranges such as 172.16.0.0/12, got "${wrong}"`)
  return entries
}

const ANDROID_PACKAGE = /^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/
const SHA256_FINGERPRINT = /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/

/** Comma-separated `<package>=<fingerprint>` entries. A package may come again, as Play signs an app with several keys. */
function parseAndroidApps(value: string | undefined): AndroidApp[] {
  const apps = new Map<string, Set<string>>()
  for (const entry of (value ?? '').split(',').map((text) => text.trim())) {
    if (!entry) continue
    const [, packageName = '', hex = ''] = /^([^=]*)=(.*)$/.exec(entry) ?? []
    const fingerprint = hex.toUpperCase()
    if (!ANDROID_PACKAGE.test(packageName) || !SHA256_FINGERPRINT.test(fingerprint))
      throw new ConfigError(
        `ANDROID_APPS must list <package>=<SHA-256 fingerprint> entries, such as app.example=AB:CD:…, got "${entry}"`,
      )
    apps.set(packageName, (apps.get(packageName) ?? new Set()).add(fingerprint))
  }
  return [...apps].map(([packageName, fingerprints]) => ({ packageName, fingerprints: [...fingerprints] }))
}

function checkedLogFormat(env: Env): LogFormat {
  const format = parseLogFormat(env)
  if (!format) throw new ConfigError(`LOG_FORMAT must be json or text, got "${env.LOG_FORMAT?.trim()}"`)
  return format
}

export const voicesDirOf = (env: Env) => resolve(env.VOICES_DIR?.trim() || '.cache/voices')

function readOptionalFile(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/**
 * The configuration, read from the environment once. Two processes: safe, as every process reads the same shared
 * settings; only what is set for one alone, such as its PORT and METRICS_PORT, differs.
 */
let cached: Config | undefined

export function getConfig(): Config {
  cached ??= parseConfig(process.env)
  return cached
}
