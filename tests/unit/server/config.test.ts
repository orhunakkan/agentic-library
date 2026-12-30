import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ConfigError, kekId, parseConfig } from '~/server/config'
import { DEFAULT_LIMITS } from '~/shared/limits/limits.ts'

const KEK = Buffer.alloc(32, 7).toString('base64')
const KEK2 = Buffer.alloc(32, 9).toString('base64')
const PROD = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgres://agentic_prod@/agentic_prod?host=/var/run/postgresql',
  KEK,
  APP_ORIGIN: 'https://agenticlibrary.app',
}
const MAIL = { MAIL_TRANSPORT: 'resend', MAIL_FROM: 'no-reply@agenticlibrary.app', RESEND_API_KEY: 're_test_key' }
const noFiles = () => null
/** Reads a credential from `files`, keyed by its path with forward slashes, whatever the separator it was joined with. */
const fromFiles = (files: Record<string, string>) => (path: string) => files[path.replaceAll('\\', '/')] ?? null

describe('parseConfig', () => {
  it('reads a complete production configuration', () => {
    const config = parseConfig(PROD, noFiles)
    expect(config.production).toBe(true)
    expect(config.databaseUrl).toBe(PROD.DATABASE_URL)
    expect(config.kek?.key).toHaveLength(32)
    expect(config.kek?.id).toBe(kekId(Buffer.alloc(32, 7)))
    expect(config.kekPrevious).toBeNull()
    expect(config.appOrigin).toBe('https://agenticlibrary.app')
    expect(config.cookieSecure).toBe(true)
    expect(config.anthropicApiBase).toBe('https://api.anthropic.com')
    expect(config.openAiApiBase).toBe('https://api.openai.com')
    expect(config.geminiApiBase).toBe('https://generativelanguage.googleapis.com')
    expect(config.elevenLabsApiBase).toBe('https://api.elevenlabs.io')
    expect(config.readwiseApiBase).toBe('https://readwise.io')
  })

  it('stops production when a required value is missing', () => {
    for (const name of ['DATABASE_URL', 'KEK', 'APP_ORIGIN'] as const) {
      const env = { ...PROD, [name]: undefined }
      expect(() => parseConfig(env, noFiles), name).toThrow(ConfigError)
      expect(() => parseConfig(env, noFiles), name).toThrow(name)
    }
  })

  it('rejects malformed values', () => {
    expect(() => parseConfig({ ...PROD, KEK: Buffer.alloc(16).toString('base64') }, noFiles)).toThrow(/32 bytes/)
    expect(() => parseConfig({ ...PROD, KEK: 'not base64 at all!' }, noFiles)).toThrow(/32 bytes/)
    expect(() => parseConfig({ ...PROD, APP_ORIGIN: 'https://agenticlibrary.app/library' }, noFiles)).toThrow(/origin/)
    expect(() => parseConfig({ ...PROD, APP_ORIGIN: 'agenticlibrary.app' }, noFiles)).toThrow(/origin/)
    expect(() => parseConfig({ ...PROD, DATABASE_URL: 'mysql://x' }, noFiles)).toThrow(/postgres/)
    expect(() => parseConfig({ ...PROD, COOKIE_SECURE: 'yes' }, noFiles)).toThrow(/COOKIE_SECURE/)
    expect(() => parseConfig({ ...PROD, KEK_PREVIOUS: KEK }, noFiles)).toThrow(/same key/)
  })

  it('prefers the systemd credential over the KEK variable, and trims its newline', () => {
    const files: Record<string, string> = { '/run/creds/kek': `${KEK2}\n`, '/run/creds/kek_previous': `${KEK}\n` }
    const config = parseConfig({ ...PROD, KEK: undefined, CREDENTIALS_DIRECTORY: '/run/creds' }, fromFiles(files))
    expect(config.kek?.id).toBe(kekId(Buffer.alloc(32, 9)))
    expect(config.kekPrevious?.id).toBe(kekId(Buffer.alloc(32, 7)))
  })

  it('lets `vite dev` run without a database or KEK', () => {
    const config = parseConfig({ PORT: '3000' }, noFiles)
    expect(config.production).toBe(false)
    expect(config.databaseUrl).toBeNull()
    expect(config.kek).toBeNull()
    expect(config.appOrigin).toBe('http://localhost:3000')
  })

  it('reads the settings that point the outside services at local stubs', () => {
    const config = parseConfig(
      {
        COOKIE_SECURE: 'false',
        APP_ORIGIN: 'http://127.0.0.1:3100',
        ANTHROPIC_API_BASE: 'http://127.0.0.1:3100/test-anthropic/',
        ELEVENLABS_API_BASE: 'http://127.0.0.1:3100/test-elevenlabs//',
        OPENAI_API_BASE: 'http://127.0.0.1:3100/test-openai/',
        GEMINI_API_BASE: 'http://127.0.0.1:3100/test-gemini/',
        READWISE_API_BASE: 'http://127.0.0.1:3100/test-readwise/',
      },
      noFiles,
    )
    expect(config.cookieSecure).toBe(false)
    expect(config.anthropicApiBase).toBe('http://127.0.0.1:3100/test-anthropic')
    expect(config.elevenLabsApiBase).toBe('http://127.0.0.1:3100/test-elevenlabs')
    expect(config.openAiApiBase).toBe('http://127.0.0.1:3100/test-openai')
    expect(config.geminiApiBase).toBe('http://127.0.0.1:3100/test-gemini')
    expect(config.readwiseApiBase).toBe('http://127.0.0.1:3100/test-readwise')
    expect(() => parseConfig({ READWISE_API_BASE: 'ftp://readwise.example' }, noFiles)).toThrow(/READWISE_API_BASE/)
    expect(() => parseConfig({ OPENAI_API_BASE: 'ftp://openai.example' }, noFiles)).toThrow(/OPENAI_API_BASE/)
    expect(() => parseConfig({ GEMINI_API_BASE: 'ftp://gemini.example' }, noFiles)).toThrow(/GEMINI_API_BASE/)
    expect(() => parseConfig({ ELEVENLABS_API_BASE: 'ftp://elevenlabs.example' }, noFiles)).toThrow(
      /ELEVENLABS_API_BASE/,
    )
  })
})

describe('Open Library settings', () => {
  it('default to Open Library’s own addresses and no contact', () => {
    const config = parseConfig({}, noFiles)
    expect(config.openLibraryBase).toBe('https://openlibrary.org')
    expect(config.openLibraryCoversBase).toBe('https://covers.openlibrary.org')
    expect(config.openLibraryContact).toBeNull()
  })

  it('take an override, trailing slashes trimmed, and a contact', () => {
    const config = parseConfig(
      {
        OPEN_LIBRARY_BASE: 'http://127.0.0.1:3100/test-open-library/api/',
        OPEN_LIBRARY_COVERS_BASE: 'http://127.0.0.1:3100/test-open-library/covers//',
        OPEN_LIBRARY_CONTACT: ' owner@example.com ',
      },
      noFiles,
    )
    expect(config.openLibraryBase).toBe('http://127.0.0.1:3100/test-open-library/api')
    expect(config.openLibraryCoversBase).toBe('http://127.0.0.1:3100/test-open-library/covers')
    expect(config.openLibraryContact).toBe('owner@example.com')
  })

  it('refuse a bad base or contact', () => {
    expect(() => parseConfig({ OPEN_LIBRARY_BASE: 'ftp://example.com' }, noFiles)).toThrow(ConfigError)
    expect(() => parseConfig({ OPEN_LIBRARY_COVERS_BASE: 'not a url' }, noFiles)).toThrow(ConfigError)
    expect(() => parseConfig({ OPEN_LIBRARY_CONTACT: 'a'.repeat(101) }, noFiles)).toThrow(ConfigError)
    expect(() => parseConfig({ OPEN_LIBRARY_CONTACT: 'me; +https://evil' }, noFiles)).toThrow(ConfigError)
    expect(() => parseConfig({ OPEN_LIBRARY_CONTACT: `me${String.fromCharCode(10)}x` }, noFiles)).toThrow(ConfigError)
  })
})

describe('Google Books settings', () => {
  const KEY = `AIza${'Sy-_1'.repeat(7)}`

  it('default to no key, so Google Books is never asked', () => {
    const config = parseConfig({}, noFiles)
    expect(config.googleBooksApiKey).toBeNull()
    expect(config.googleBooksBase).toBe('https://www.googleapis.com/books/v1')
  })

  it('take a key, from the environment or a systemd credential, and a base', () => {
    const config = parseConfig(
      { GOOGLE_BOOKS_API_KEY: ` ${KEY} `, GOOGLE_BOOKS_BASE: 'http://127.0.0.1:3100/test-google-books/' },
      noFiles,
    )
    expect(config.googleBooksApiKey).toBe(KEY)
    expect(config.googleBooksBase).toBe('http://127.0.0.1:3100/test-google-books')
    const fromCredential = parseConfig({ CREDENTIALS_DIRECTORY: '/run/creds' }, (path) =>
      path === '/run/creds/google_books_api_key' ? `${KEY}\n` : null,
    )
    expect(fromCredential.googleBooksApiKey).toBe(KEY)
  })

  it('refuse a malformed key, without repeating it, and a bad base', () => {
    const bad = 'AIza key with spaces and more'
    expect(() => parseConfig({ GOOGLE_BOOKS_API_KEY: bad }, noFiles)).toThrow(ConfigError)
    expect(() => parseConfig({ GOOGLE_BOOKS_API_KEY: bad }, noFiles)).not.toThrow(new RegExp(bad))
    expect(() => parseConfig({ GOOGLE_BOOKS_BASE: 'ftp://x' }, noFiles)).toThrow(ConfigError)
  })
})

describe('LibriVox’s address', () => {
  it('is LibriVox’s own, or an override, which must be an http address', () => {
    expect(parseConfig({}, noFiles).librivoxBase).toBe('https://librivox.org')
    const local = 'http://127.0.0.1:3100/test-librivox'
    expect(parseConfig({ LIBRIVOX_BASE: `${local}/` }, noFiles).librivoxBase).toBe(local)
    expect(() => parseConfig({ LIBRIVOX_BASE: 'ftp://x' }, noFiles)).toThrow(/LIBRIVOX_BASE/)
  })
})

describe('Wikimedia settings', () => {
  it('default to Wiktionary and Wikipedia themselves and no contact', () => {
    const config = parseConfig({}, noFiles)
    expect(config.wiktionaryBase).toBe('https://en.wiktionary.org')
    expect(config.wikipediaBase).toBe('https://{lang}.wikipedia.org')
    expect(config.wikimediaContact).toBeNull()
  })

  it('take an override, trailing slashes trimmed, and a contact', () => {
    const config = parseConfig(
      {
        WIKTIONARY_BASE: 'http://127.0.0.1:3100/test-wikimedia/wiktionary/',
        WIKIPEDIA_BASE: 'http://127.0.0.1:3100/test-wikimedia/wikipedia/{lang}/',
        WIKIMEDIA_CONTACT: 'owner@example.com',
      },
      noFiles,
    )
    expect(config.wiktionaryBase).toBe('http://127.0.0.1:3100/test-wikimedia/wiktionary')
    expect(config.wikipediaBase).toBe('http://127.0.0.1:3100/test-wikimedia/wikipedia/{lang}')
    expect(config.wikimediaContact).toBe('owner@example.com')
  })

  it('refuse a Wikipedia base without {lang} once, a bad base and a bad contact', () => {
    expect(() => parseConfig({ WIKIPEDIA_BASE: 'https://en.wikipedia.org' }, noFiles)).toThrow(/\{lang\} once/)
    expect(() => parseConfig({ WIKIPEDIA_BASE: 'https://{lang}.wikipedia.org/{lang}' }, noFiles)).toThrow(ConfigError)
    expect(() => parseConfig({ WIKIPEDIA_BASE: 'ftp://{lang}.wikipedia.org' }, noFiles)).toThrow(ConfigError)
    expect(() => parseConfig({ WIKTIONARY_BASE: 'not a url' }, noFiles)).toThrow(ConfigError)
    expect(() => parseConfig({ WIKIMEDIA_CONTACT: 'me; +https://evil' }, noFiles)).toThrow(/WIKIMEDIA_CONTACT/)
  })
})

describe('GitHub settings', () => {
  const TOKEN = `github_pat_${'A1_'.repeat(10)}`

  it('default to GitHub itself and no token', () => {
    const config = parseConfig({}, noFiles)
    expect(config.githubApiBase).toBe('https://api.github.com')
    expect(config.githubRawBase).toBe('https://raw.githubusercontent.com')
    expect(config.githubToken).toBeNull()
  })

  it('take overrides, and a token from the variable or the github_token credential first', () => {
    const config = parseConfig(
      {
        GITHUB_API_BASE: 'http://127.0.0.1:3100/test-github/api/',
        GITHUB_RAW_BASE: 'http://127.0.0.1:3100/x',
        GITHUB_TOKEN: TOKEN,
      },
      noFiles,
    )
    expect(config.githubApiBase).toBe('http://127.0.0.1:3100/test-github/api')
    expect(config.githubRawBase).toBe('http://127.0.0.1:3100/x')
    expect(config.githubToken).toBe(TOKEN)
    const fromCredential = parseConfig({ GITHUB_TOKEN: 'ignored', CREDENTIALS_DIRECTORY: '/run/creds' }, (path) =>
      path === '/run/creds/github_token' ? `${TOKEN}\n` : null,
    )
    expect(fromCredential.githubToken).toBe(TOKEN)
  })

  it('read a credential from the systemd credentials directory on disk, and treat a missing one as unset', () => {
    const dir = mkdtempSync(join(tmpdir(), 'folio-creds-'))
    try {
      writeFileSync(join(dir, 'github_token'), `${TOKEN}\n`)
      const config = parseConfig({ CREDENTIALS_DIRECTORY: dir })
      expect(config.githubToken).toBe(TOKEN)
      expect(config.kek).toBeNull()
      expect(config.mailWebhookKey).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('refuse a malformed token and a bad base', () => {
    expect(() => parseConfig({ GITHUB_TOKEN: 'ghp_classic0123456789012345678901' }, noFiles)).toThrow(/github_pat_/)
    expect(() => parseConfig({ GITHUB_TOKEN: 'github_pat_short' }, noFiles)).toThrow(ConfigError)
    expect(() => parseConfig({ GITHUB_API_BASE: 'ftp://x' }, noFiles)).toThrow(ConfigError)
  })
})

describe('mail settings', () => {
  const KEY = 're_test_0123456789abcdef'
  const SECRET = `whsec_${Buffer.alloc(24, 3).toString('base64')}`
  const RESEND = {
    ...PROD,
    MAIL_TRANSPORT: 'resend',
    MAIL_FROM: 'Folio <no-reply@agenticlibrary.app>',
    RESEND_API_KEY: KEY,
  }

  it('are off by default', () => {
    const config = parseConfig(PROD, noFiles)
    expect(config.mail).toBeNull()
    expect(config.mailWebhookKey).toBeNull()
  })

  it('read Resend, with the default base', () => {
    expect(parseConfig(RESEND, noFiles).mail).toEqual({
      transport: 'resend',
      from: 'Folio <no-reply@agenticlibrary.app>',
      apiKey: KEY,
      apiBase: 'https://api.resend.com',
    })
    expect(parseConfig({ ...RESEND, RESEND_API_BASE: 'http://127.0.0.1:9/resend/' }, noFiles).mail).toMatchObject({
      apiBase: 'http://127.0.0.1:9/resend',
    })
    expect(parseConfig({ ...RESEND, MAIL_FROM: ' no-reply@Agenticlibrary.app ' }, noFiles).mail?.from).toBe(
      'no-reply@agenticlibrary.app',
    )
    expect(parseConfig({ ...RESEND, MAIL_FROM: 'Folio dev  <no-reply@agenticlibrary.app>' }, noFiles).mail?.from).toBe(
      'Folio dev <no-reply@agenticlibrary.app>',
    )
  })

  it('refuse Resend without a key or MAIL_FROM, or with a malformed key', () => {
    expect(() => parseConfig({ ...RESEND, RESEND_API_KEY: undefined }, noFiles)).toThrow(/RESEND_API_KEY/)
    expect(() => parseConfig({ ...RESEND, MAIL_FROM: undefined }, noFiles)).toThrow(/MAIL_FROM/)
    expect(() => parseConfig({ ...RESEND, RESEND_API_KEY: 'sk_live_abc' }, noFiles)).toThrow(/re_/)
    expect(() => parseConfig({ ...RESEND, RESEND_API_KEY: 're_has space' }, noFiles)).toThrow(/re_/)
    expect(() => parseConfig({ ...RESEND, RESEND_API_KEY: `re_${'a'.repeat(198)}` }, noFiles)).toThrow(/200/)
    expect(() => parseConfig({ ...RESEND, MAIL_TRANSPORT: 'smtp' }, noFiles)).toThrow(/MAIL_TRANSPORT/)
  })

  it('refuse a bad MAIL_FROM', () => {
    for (const from of [
      'Folio',
      'Folio <no-reply@localhost>',
      '"Folio" <no-reply@agenticlibrary.app>',
      '<no-reply@agenticlibrary.app>',
      `${'F'.repeat(61)} <no-reply@agenticlibrary.app>`,
      'Fo\u0007lio <no-reply@agenticlibrary.app>',
      'Folio <a@b.co> <c@d.co>',
    ])
      expect(() => parseConfig({ ...RESEND, MAIL_FROM: from }, noFiles), from).toThrow(/MAIL_FROM/)
  })

  it('read capture on localhost only, with .mail by default', () => {
    const local = { MAIL_TRANSPORT: 'capture', MAIL_FROM: 'Folio <no-reply@folio.test>' }
    expect(parseConfig(local, noFiles).mail).toEqual({
      transport: 'capture',
      from: 'Folio <no-reply@folio.test>',
      dir: '.mail',
    })
    expect(
      parseConfig({ ...local, APP_ORIGIN: 'http://127.0.0.1:3100', MAIL_CAPTURE_DIR: '/tmp/mail' }, noFiles).mail,
    ).toMatchObject({ dir: '/tmp/mail' })
    expect(() => parseConfig({ ...local, APP_ORIGIN: 'https://dev.agenticlibrary.app' }, noFiles)).toThrow(/localhost/)
    expect(() => parseConfig({ ...PROD, ...local }, noFiles)).toThrow(/localhost/)
  })

  it('decode the webhook secret, and refuse one without whsec_ or too short', () => {
    expect(parseConfig({ ...RESEND, RESEND_WEBHOOK_SECRET: SECRET }, noFiles).mailWebhookKey).toEqual(
      Buffer.alloc(24, 3),
    )
    expect(() => parseConfig({ ...RESEND, RESEND_WEBHOOK_SECRET: SECRET.slice(6) }, noFiles)).toThrow(/whsec_/)
    const short = `whsec_${Buffer.alloc(15, 3).toString('base64')}`
    expect(() => parseConfig({ ...RESEND, RESEND_WEBHOOK_SECRET: short }, noFiles)).toThrow(/16 bytes/)
    expect(() => parseConfig({ ...RESEND, RESEND_WEBHOOK_SECRET: 'whsec_not base64!' }, noFiles)).toThrow(/whsec_/)
  })

  it('read the key and the secret from systemd credentials first', () => {
    const files: Record<string, string> = {
      '/run/creds/kek': `${KEK}\n`,
      '/run/creds/resend_api_key': 're_from_the_file\n',
      '/run/creds/resend_webhook_secret': `${SECRET}\n`,
    }
    const config = parseConfig(
      { ...RESEND, KEK: undefined, RESEND_API_KEY: 're_from_the_variable', CREDENTIALS_DIRECTORY: '/run/creds' },
      fromFiles(files),
    )
    expect(config.mail).toMatchObject({ apiKey: 're_from_the_file' })
    expect(config.mailWebhookKey).toEqual(Buffer.alloc(24, 3))
  })
})

describe('sign-up settings', () => {
  it('are invite only by default, so a deploy changes nothing', () => {
    expect(parseConfig(PROD, noFiles).signup).toBe('invite')
    expect(parseConfig({ ...PROD, SIGNUP: '  ' }, noFiles).signup).toBe('invite')
  })

  it('read off, invite and open in any case', () => {
    expect(parseConfig({ ...PROD, SIGNUP: 'off' }, noFiles).signup).toBe('off')
    expect(parseConfig({ ...PROD, SIGNUP: 'INVITE' }, noFiles).signup).toBe('invite')
    expect(parseConfig({ ...PROD, ...MAIL, SIGNUP: ' Open ', SITE_CONTACT: 'a@example.org' }, noFiles).signup).toBe(
      'open',
    )
  })

  it('refuse anything else', () => {
    expect(() => parseConfig({ ...PROD, SIGNUP: 'yes' }, noFiles)).toThrow(/SIGNUP must be off, invite or open/)
  })

  it('refuse open sign-up without mail, which mails its links', () => {
    expect(() => parseConfig({ ...PROD, SIGNUP: 'open' }, noFiles)).toThrow(/MAIL_TRANSPORT/)
  })
})

describe('the privacy contact', () => {
  it('is unset by default', () => {
    expect(parseConfig(PROD, noFiles).siteContact).toBeNull()
  })

  it('reads an address or an https: page', () => {
    expect(parseConfig({ ...PROD, SITE_CONTACT: ' Privacy@Example.ORG ' }, noFiles).siteContact).toEqual({
      kind: 'email',
      value: 'Privacy@example.org',
    })
    expect(parseConfig({ ...PROD, SITE_CONTACT: 'https://example.org/contact' }, noFiles).siteContact).toEqual({
      kind: 'url',
      value: 'https://example.org/contact',
    })
  })

  it('refuses anything else', () => {
    for (const value of [
      'http://example.org/contact',
      'javascript:alert(1)',
      `https://example.org/${'x'.repeat(181)}`,
      'not@an address',
      'https://exa mple.org',
    ])
      expect(() => parseConfig({ ...PROD, SITE_CONTACT: value }, noFiles), value).toThrow(/SITE_CONTACT must be/)
  })

  it('is needed before production opens sign-up, and only then', () => {
    expect(() => parseConfig({ ...PROD, ...MAIL, SIGNUP: 'open' }, noFiles)).toThrow(/SITE_CONTACT/)
    expect(parseConfig({ ...PROD, ...MAIL, SIGNUP: 'open', SITE_CONTACT: 'a@example.org' }, noFiles).signup).toBe(
      'open',
    )
    expect(parseConfig({ ...PROD, SIGNUP: 'invite' }, noFiles).siteContact).toBeNull()
    const dev = { APP_ORIGIN: 'http://localhost:3000', MAIL_TRANSPORT: 'capture', MAIL_FROM: 'no-reply@folio.test' }
    expect(parseConfig({ ...dev, SIGNUP: 'open' }, noFiles).signup).toBe('open')
  })
})

describe('the source link', () => {
  it('is unset by default', () => {
    expect(parseConfig(PROD, noFiles).sourceUrl).toBeNull()
    expect(parseConfig({ ...PROD, SOURCE_URL: '  ' }, noFiles).sourceUrl).toBeNull()
  })

  it('keeps an https: address', () => {
    expect(parseConfig({ ...PROD, SOURCE_URL: ' https://github.com/example/folio ' }, noFiles).sourceUrl).toBe(
      'https://github.com/example/folio',
    )
  })

  it('refuses anything else, naming SOURCE_URL', () => {
    for (const value of [
      'http://example.org',
      'github.com/example/folio',
      `https://example.org/${'x'.repeat(181)}`,
      'https://exa mple.org',
    ])
      expect(() => parseConfig({ ...PROD, SOURCE_URL: value }, noFiles), value).toThrow(/SOURCE_URL must be/)
  })
})

describe('the Folio voice’s files', () => {
  it('default to .cache/voices under the working directory', () => {
    expect(parseConfig(PROD, noFiles).voicesDir).toBe(resolve('.cache/voices'))
  })

  it('read VOICES_DIR, resolved', () => {
    expect(parseConfig({ ...PROD, VOICES_DIR: ' /opt/agentic-library/voices ' }, noFiles).voicesDir).toBe(
      '/opt/agentic-library/voices',
    )
    expect(parseConfig({ ...PROD, VOICES_DIR: 'voices' }, noFiles).voicesDir).toBe(resolve('voices'))
  })
})

describe('the audiobooks’ directory', () => {
  it('is off when AUDIOBOOKS_DIR is unset', () => {
    expect(parseConfig(PROD, noFiles).audiobooksDir).toBeNull()
    expect(parseConfig({ ...PROD, AUDIOBOOKS_DIR: ' ' }, noFiles).audiobooksDir).toBeNull()
  })

  it('takes an absolute path and refuses a relative one', () => {
    expect(
      parseConfig({ ...PROD, AUDIOBOOKS_DIR: ' /var/lib/agentic-library/dev-audiobooks/ ' }, noFiles).audiobooksDir,
    ).toBe('/var/lib/agentic-library/dev-audiobooks')
    expect(() => parseConfig({ ...PROD, AUDIOBOOKS_DIR: 'audiobooks' }, noFiles)).toThrow(/absolute path/)
  })
})

describe('the backups’ status folder', () => {
  it('is unset unless BACKUP_STATUS_DIR is set', () => {
    expect(parseConfig(PROD, noFiles).backupStatusDir).toBeNull()
    expect(parseConfig({ ...PROD, BACKUP_STATUS_DIR: ' ' }, noFiles).backupStatusDir).toBeNull()
  })

  it('takes an absolute path and refuses a relative one', () => {
    expect(parseConfig({ ...PROD, BACKUP_STATUS_DIR: ' /data/backup-status/ ' }, noFiles).backupStatusDir).toBe(
      '/data/backup-status',
    )
    expect(() => parseConfig({ ...PROD, BACKUP_STATUS_DIR: 'backup-status' }, noFiles)).toThrow(
      /BACKUP_STATUS_DIR must be an absolute path/,
    )
  })
})

describe('leftover billing settings', () => {
  it('are ignored, so a server that still has them starts, with no billing in its config', () => {
    const files: Record<string, string> = {
      '/run/creds/paddle_api_key': 'pdl_sdbx_apikey_0123456789abcdefghij\n',
      '/run/creds/paddle_webhook_secret': 'pdl_ntfset_0123456789abcdef\n',
    }
    const leftover = {
      ...PROD,
      PADDLE_ENV: 'sandbox',
      PADDLE_CLIENT_TOKEN: 'test_0123456789abcdef',
      PADDLE_PRICE_MONTHLY: 'pri_01monthly',
      PADDLE_API_KEY: 'not even a valid key',
      CREDENTIALS_DIRECTORY: '/run/creds',
    }
    const config = parseConfig(leftover, fromFiles(files))
    expect(config).not.toHaveProperty('billing')
    expect(config).toEqual(parseConfig({ ...PROD, CREDENTIALS_DIRECTORY: '/run/creds' }, noFiles))
  })
})

describe('ARTICLE_TEST_HOSTS', () => {
  it('is empty unless set', () => expect(parseConfig({}, noFiles).articleTestHosts).toEqual([]))
  it('accepts loopback host:port pairs outside production on localhost', () => {
    const config = parseConfig(
      {
        NODE_ENV: 'test',
        APP_ORIGIN: 'http://127.0.0.1:3000',
        ARTICLE_TEST_HOSTS: ' 127.0.0.1:3100, LOCALHOST:3200, [::1]:3300 ,',
      },
      noFiles,
    )
    expect(config.articleTestHosts).toEqual(['127.0.0.1:3100', 'localhost:3200', '[::1]:3300'])
  })
  it('refuses ARTICLE_TEST_HOSTS in production even on localhost', () => {
    expect(() =>
      parseConfig(
        {
          ...PROD,
          NODE_ENV: 'production',
          APP_ORIGIN: 'http://127.0.0.1:3000',
          ARTICLE_TEST_HOSTS: '127.0.0.1:3100',
        },
        noFiles,
      ),
    ).toThrow(new ConfigError('ARTICLE_TEST_HOSTS is not allowed in production'))
  })
  it('refuses non-localhost APP_ORIGIN, non-loopback hosts, missing ports, and extra URL parts', () => {
    expect(() =>
      parseConfig({ APP_ORIGIN: 'https://dev.agenticlibrary.app', ARTICLE_TEST_HOSTS: '127.0.0.1:1' }, noFiles),
    ).toThrow(/only runs on localhost/)
    for (const invalid of [
      'example.com:80',
      '127.0.0.1',
      '[::1]',
      '127.0.0.1:0',
      '127.0.0.1:65536',
      'http://127.0.0.1:3100',
      '127.0.0.1:3100/path',
      '127.0.0.1:3100/foo:80',
      '127.0.0.1:3100?q=:80',
      '127.0.0.1:3100#:80',
      'user:pass@127.0.0.1:3100',
    ]) {
      expect(() => parseConfig({ NODE_ENV: 'test', ARTICLE_TEST_HOSTS: invalid }, noFiles), invalid).toThrow(
        ConfigError,
      )
      expect(() => parseConfig({ NODE_ENV: 'test', ARTICLE_TEST_HOSTS: invalid }, noFiles), invalid).toThrow(
        'ARTICLE_TEST_HOSTS',
      )
      expect(() => parseConfig({ NODE_ENV: 'test', ARTICLE_TEST_HOSTS: invalid }, noFiles), invalid).toThrow(
        invalid.toLowerCase(),
      )
    }
  })
})

describe('the storage limits', () => {
  const GiB = 1024 ** 3
  const MiB = 1024 ** 2

  it('are the defaults when no LIMIT_* is set, or one is empty', () => {
    expect(parseConfig({}, noFiles).limits).toEqual(DEFAULT_LIMITS)
    expect(parseConfig({ LIMIT_USER_AUDIO: '', LIMIT_BOOKS: ' ' }, noFiles).limits).toEqual(DEFAULT_LIMITS)
  })

  it('read the hosted values, in binary units', () => {
    const { limits } = parseConfig(
      { LIMIT_USER_AUDIO: '1GB', LIMIT_AUDIOBOOK_SIZE: '1GB', LIMIT_USER_PICTURES: '100MB' },
      noFiles,
    )
    expect(limits).toEqual({ ...DEFAULT_LIMITS, userAudioBytes: GiB, audiobookBytes: GiB, userPictureBytes: 100 * MiB })
  })

  it('read a unit in any case, with an optional space, and counts as whole numbers', () => {
    const { limits } = parseConfig(
      {
        LIMIT_USER_AUDIO: '1gb',
        LIMIT_AUDIOBOOK_SIZE: '512 Mb',
        LIMIT_USER_PICTURES: '100 MB',
        LIMIT_BOOKS: '1000',
        LIMIT_ARTICLES: '3',
        LIMIT_ARTICLE_TEXT: ' 64KB ',
      },
      noFiles,
    )
    expect(limits).toEqual({
      userAudioBytes: GiB,
      audiobookBytes: 512 * MiB,
      userPictureBytes: 100 * MiB,
      books: 1000,
      articles: 3,
      articleTextBytes: 64 * 1024,
    })
  })

  it('stop the server on a value that is not a size or a count, or is zero, naming the variable', () => {
    const refused: Record<string, string>[] = [
      { LIMIT_USER_AUDIO: '1' },
      { LIMIT_USER_AUDIO: '0GB' },
      { LIMIT_USER_AUDIO: '1TB' },
      { LIMIT_USER_PICTURES: '-5' },
      { LIMIT_USER_PICTURES: '1.5GB' },
      { LIMIT_ARTICLE_TEXT: 'MB' },
      { LIMIT_BOOKS: '0' },
      { LIMIT_BOOKS: 'abc' },
      { LIMIT_ARTICLES: '2.5' },
      { LIMIT_ARTICLES: '-1' },
    ]
    for (const env of refused) {
      const [name] = Object.keys(env)
      expect(() => parseConfig(env, noFiles), JSON.stringify(env)).toThrow(ConfigError)
      expect(() => parseConfig(env, noFiles), JSON.stringify(env)).toThrow(name)
    }
  })

  it('stop the server on a size above Number.MAX_SAFE_INTEGER bytes', () => {
    expect(() => parseConfig({ LIMIT_USER_AUDIO: '9999999GB' }, noFiles)).toThrow(/LIMIT_USER_AUDIO/)
  })

  it('stop the server when one audiobook may be larger than all of a reader’s audio', () => {
    expect(() => parseConfig({ LIMIT_AUDIOBOOK_SIZE: '9GB' }, noFiles)).toThrow(/LIMIT_AUDIOBOOK_SIZE/)
    expect(() => parseConfig({ LIMIT_USER_AUDIO: '1GB' }, noFiles)).toThrow(/LIMIT_AUDIOBOOK_SIZE/)
    expect(parseConfig({ LIMIT_USER_AUDIO: '2GB' }, noFiles).limits.audiobookBytes).toBe(2 * GiB)
  })

  it('stop the server when an article may hold more text than the 8 MB a book can', () => {
    expect(() => parseConfig({ LIMIT_ARTICLE_TEXT: '9MB' }, noFiles)).toThrow(/LIMIT_ARTICLE_TEXT/)
    expect(parseConfig({ LIMIT_ARTICLE_TEXT: '8MB' }, noFiles).limits.articleTextBytes).toBe(8 * MiB)
  })
})

describe('single sign-on settings', () => {
  const ISSUER = { OIDC_ISSUER: 'https://id.example.org/realms/folio', OIDC_CLIENT_ID: 'folio' }

  it('are off unless OIDC_ISSUER is set, empty counting as unset', () => {
    expect(parseConfig(PROD, noFiles).oidc).toBeNull()
    expect(parseConfig({ ...PROD, OIDC_ISSUER: '  ' }, noFiles).oidc).toBeNull()
  })

  it('read the issuer and client, with a public client and the default name when the rest is unset', () => {
    expect(parseConfig({ ...PROD, ...ISSUER }, noFiles).oidc).toEqual({
      issuer: 'https://id.example.org/realms/folio',
      clientId: 'folio',
      clientSecret: null,
      name: 'single sign-on',
      allowHttp: false,
      linkByEmail: false,
      newAccounts: false,
      groupsClaim: 'groups',
      adminGroups: [],
      allowedGroups: [],
    })
  })

  it('read the groups claim’s name and the admin and allowed groups, comma-separated', () => {
    const oidc = parseConfig(
      {
        ...ISSUER,
        OIDC_GROUPS_CLAIM: ' roles ',
        OIDC_ADMIN_GROUPS: ' folio-admins , /staff/admins,, ',
        OIDC_ALLOWED_GROUPS: 'readers',
      },
      noFiles,
    ).oidc
    expect(oidc).toMatchObject({
      groupsClaim: 'roles',
      adminGroups: ['folio-admins', '/staff/admins'],
      allowedGroups: ['readers'],
    })
    expect(parseConfig({ ...ISSUER, OIDC_ADMIN_GROUPS: ' , ' }, noFiles).oidc?.adminGroups).toEqual([])
  })

  it('refuse a groups claim name or a group with control characters or too long', () => {
    expect(() => parseConfig({ ...ISSUER, OIDC_GROUPS_CLAIM: 'a'.repeat(101) }, noFiles)).toThrow(/OIDC_GROUPS_CLAIM/)
    expect(() => parseConfig({ ...ISSUER, OIDC_ADMIN_GROUPS: 'a,b\u0007' }, noFiles)).toThrow(/OIDC_ADMIN_GROUPS/)
    expect(() => parseConfig({ ...ISSUER, OIDC_ALLOWED_GROUPS: 'a'.repeat(256) }, noFiles)).toThrow(
      /OIDC_ALLOWED_GROUPS/,
    )
  })

  it('link by email and make new accounts only when told to, with true or false', () => {
    const on = parseConfig({ ...ISSUER, OIDC_LINK_BY_EMAIL: 'true', OIDC_NEW_ACCOUNTS: ' TRUE ' }, noFiles)
    expect(on.oidc).toMatchObject({ linkByEmail: true, newAccounts: true })
    const off = parseConfig({ ...ISSUER, OIDC_LINK_BY_EMAIL: 'false', OIDC_NEW_ACCOUNTS: '' }, noFiles)
    expect(off.oidc).toMatchObject({ linkByEmail: false, newAccounts: false })
    for (const name of ['OIDC_LINK_BY_EMAIL', 'OIDC_NEW_ACCOUNTS'])
      expect(() => parseConfig({ ...ISSUER, [name]: 'yes' }, noFiles), name).toThrow(`${name} must be true or false`)
  })

  it('read the secret from the variable, or from the oidc_client_secret credential first, and the name', () => {
    const fromVariable = parseConfig({ ...ISSUER, OIDC_CLIENT_SECRET: ' s3cret ', OIDC_NAME: ' Authentik ' }, noFiles)
    expect(fromVariable.oidc).toMatchObject({ clientSecret: 's3cret', name: 'Authentik' })
    const fromCredential = parseConfig(
      { ...ISSUER, OIDC_CLIENT_SECRET: 'ignored', CREDENTIALS_DIRECTORY: '/run/creds' },
      fromFiles({ '/run/creds/oidc_client_secret': 'from-file\n' }),
    )
    expect(fromCredential.oidc?.clientSecret).toBe('from-file')
  })

  it('allow a plain-http issuer on localhost or 127.0.0.1 outside production, for a local Keycloak', () => {
    for (const issuer of ['http://localhost:8080/realms/folio', 'http://127.0.0.1:8080/realms/folio'])
      expect(parseConfig({ ...ISSUER, OIDC_ISSUER: issuer }, noFiles).oidc).toMatchObject({ issuer, allowHttp: true })
    expect(() =>
      parseConfig({ ...PROD, ...ISSUER, OIDC_ISSUER: 'http://localhost:8080/realms/folio' }, noFiles),
    ).toThrow(/OIDC_ISSUER must be an https:\/\/ URL/)
  })

  it('refuse an issuer that isn’t an https:// URL without a query or fragment', () => {
    const refused = [
      'http://id.example.org',
      'ftp://id.example.org',
      'id.example.org',
      'https://id.example.org/?realm=folio',
      'https://id.example.org/#folio',
      'https://user:pass@id.example.org',
      `https://id.example.org/${'a'.repeat(500)}`,
    ]
    for (const issuer of refused)
      expect(() => parseConfig({ ...ISSUER, OIDC_ISSUER: issuer }, noFiles), issuer).toThrow(/OIDC_ISSUER/)
  })

  it('need a client id with the issuer', () => {
    expect(() => parseConfig({ OIDC_ISSUER: ISSUER.OIDC_ISSUER }, noFiles)).toThrow(/OIDC_CLIENT_ID is required/)
    expect(() => parseConfig({ ...ISSUER, OIDC_CLIENT_ID: 'a\u0000b' }, noFiles)).toThrow(/OIDC_CLIENT_ID/)
    expect(() => parseConfig({ ...ISSUER, OIDC_CLIENT_ID: 'a'.repeat(256) }, noFiles)).toThrow(/OIDC_CLIENT_ID/)
  })

  it('refuse a secret with control characters or over 500 characters', () => {
    expect(() => parseConfig({ ...ISSUER, OIDC_CLIENT_SECRET: 'a\tb' }, noFiles)).toThrow(/OIDC_CLIENT_SECRET/)
    expect(() => parseConfig({ ...ISSUER, OIDC_CLIENT_SECRET: 'a'.repeat(501) }, noFiles)).toThrow(/OIDC_CLIENT_SECRET/)
  })

  it('take a name of 1 to 40 characters, without control characters', () => {
    expect(parseConfig({ ...ISSUER, OIDC_NAME: 'a'.repeat(40) }, noFiles).oidc?.name).toHaveLength(40)
    expect(() => parseConfig({ ...ISSUER, OIDC_NAME: 'a'.repeat(41) }, noFiles)).toThrow(/OIDC_NAME/)
    expect(() => parseConfig({ ...ISSUER, OIDC_NAME: 'Key\ncloak' }, noFiles)).toThrow(/OIDC_NAME/)
  })

  it('stop the server when a client setting is given without OIDC_ISSUER, naming it', () => {
    for (const env of [
      { OIDC_CLIENT_ID: 'folio' },
      { OIDC_CLIENT_SECRET: 's3cret' },
      { OIDC_NAME: 'Authentik' },
      { OIDC_LINK_BY_EMAIL: 'true' },
      { OIDC_NEW_ACCOUNTS: 'false' },
      { OIDC_GROUPS_CLAIM: 'groups' },
      { OIDC_ADMIN_GROUPS: 'admins' },
      { OIDC_ALLOWED_GROUPS: 'readers' },
    ]) {
      const [name] = Object.keys(env)
      expect(() => parseConfig(env, noFiles), name).toThrow(ConfigError)
      expect(() => parseConfig(env, noFiles), name).toThrow(`${name} is set, but OIDC_ISSUER is missing`)
    }
    expect(() =>
      parseConfig({ CREDENTIALS_DIRECTORY: '/run/creds' }, fromFiles({ '/run/creds/oidc_client_secret': 'x' })),
    ).toThrow('OIDC_CLIENT_SECRET is set, but OIDC_ISSUER is missing')
  })
})

describe('AI_ENDPOINT_PRIVATE_ADDRESSES', () => {
  it('keeps readers’ AI endpoints off private addresses unless set', () => {
    expect(parseConfig({}, noFiles).aiEndpointPrivate).toBe(false)
    expect(parseConfig({ AI_ENDPOINT_PRIVATE_ADDRESSES: ' ' }, noFiles).aiEndpointPrivate).toBe(false)
  })
  it('allows them with allow', () => {
    expect(parseConfig({ AI_ENDPOINT_PRIVATE_ADDRESSES: 'allow' }, noFiles).aiEndpointPrivate).toBe(true)
    expect(parseConfig({ ...PROD, AI_ENDPOINT_PRIVATE_ADDRESSES: ' allow ' }, noFiles).aiEndpointPrivate).toBe(true)
  })
  it('stops the server on any other value, naming the setting', () => {
    for (const value of ['true', 'yes', 'ALLOWED', 'deny'])
      expect(() => parseConfig({ AI_ENDPOINT_PRIVATE_ADDRESSES: value }, noFiles), value).toThrow(
        /AI_ENDPOINT_PRIVATE_ADDRESSES/,
      )
    expect(() => parseConfig({ AI_ENDPOINT_PRIVATE_ADDRESSES: 'deny' }, noFiles)).toThrow(ConfigError)
  })
})

describe('WEBHOOK_PRIVATE_ADDRESSES', () => {
  it('keeps readers’ webhooks off private addresses unless set to allow', () => {
    expect(parseConfig({}, noFiles).webhookPrivate).toBe(false)
    expect(parseConfig({ AI_ENDPOINT_PRIVATE_ADDRESSES: 'allow' }, noFiles).webhookPrivate).toBe(false)
    expect(parseConfig({ ...PROD, WEBHOOK_PRIVATE_ADDRESSES: ' allow ' }, noFiles).webhookPrivate).toBe(true)
  })
  it('stops the server on any other value, naming the setting', () => {
    expect(() => parseConfig({ WEBHOOK_PRIVATE_ADDRESSES: 'true' }, noFiles)).toThrow(/WEBHOOK_PRIVATE_ADDRESSES/)
  })
})

describe('TRANSCRIPTION_URL', () => {
  it('turns transcribing on this server off unless set', () => {
    expect(parseConfig({}, noFiles).transcription).toBeNull()
    expect(parseConfig({ TRANSCRIPTION_URL: ' ', TRANSCRIPTION_MODEL: '' }, noFiles).transcription).toBeNull()
  })
  it('takes a base URL and a model, whisper-1 unless named', () => {
    expect(parseConfig({ TRANSCRIPTION_URL: ' http://whisper:8080/v1/ ' }, noFiles).transcription).toEqual({
      baseUrl: 'http://whisper:8080/v1',
      model: 'whisper-1',
    })
    const named = { TRANSCRIPTION_URL: 'https://speech.example.com/v1', TRANSCRIPTION_MODEL: ' large-v3 ' }
    expect(parseConfig({ ...PROD, ...named }, noFiles).transcription).toEqual({
      baseUrl: 'https://speech.example.com/v1',
      model: 'large-v3',
    })
  })
  it('stops the server on an address that isn’t one, or that carries a password or a query', () => {
    for (const value of ['whisper:8080', 'ftp://whisper/v1', 'http://me:secret@whisper/v1', 'http://whisper/v1?key=1'])
      expect(() => parseConfig({ TRANSCRIPTION_URL: value }, noFiles), value).toThrow(/TRANSCRIPTION_URL/)
    expect(() => parseConfig({ TRANSCRIPTION_URL: 'http://me:secret@whisper/v1' }, noFiles)).not.toThrow(/secret/)
  })
  it('stops the server on a model name too long to keep, or with no address to ask', () => {
    const url = { TRANSCRIPTION_URL: 'http://whisper:8080/v1' }
    expect(() => parseConfig({ ...url, TRANSCRIPTION_MODEL: 'x'.repeat(201) }, noFiles)).toThrow(/TRANSCRIPTION_MODEL/)
    expect(() => parseConfig({ ...url, TRANSCRIPTION_MODEL: 'a\u0000b' }, noFiles)).toThrow(/TRANSCRIPTION_MODEL/)
    expect(() => parseConfig({ TRANSCRIPTION_MODEL: 'large-v3' }, noFiles)).toThrow(/TRANSCRIPTION_URL/)
  })
})

describe('the free books search', () => {
  it('searches Project Gutenberg by default', () => {
    expect(parseConfig({}, noFiles).gutenbergBase).toBe('https://www.gutenberg.org')
    expect(parseConfig({ ...PROD }, noFiles).gutenbergBase).toBe('https://www.gutenberg.org')
  })

  it('takes another base, trailing slashes trimmed', () => {
    expect(parseConfig({ GUTENBERG_BASE: 'http://127.0.0.1:3100/test-gutenberg//' }, noFiles).gutenbergBase).toBe(
      'http://127.0.0.1:3100/test-gutenberg',
    )
    expect(() => parseConfig({ GUTENBERG_BASE: 'ftp://example.com' }, noFiles)).toThrow(/GUTENBERG_BASE/)
  })

  it('is off with FREE_BOOKS=off, whatever the base', () => {
    expect(parseConfig({ FREE_BOOKS: 'off' }, noFiles).gutenbergBase).toBeNull()
    expect(parseConfig({ FREE_BOOKS: ' OFF ', GUTENBERG_BASE: 'http://127.0.0.1:3100' }, noFiles).gutenbergBase).toBe(
      null,
    )
    expect(parseConfig({ FREE_BOOKS: ' ' }, noFiles).gutenbergBase).toBe('https://www.gutenberg.org')
  })

  it('ignores the base when the search is off, so a bad one doesn’t stop the server', () => {
    expect(parseConfig({ FREE_BOOKS: 'off', GUTENBERG_BASE: 'ftp://example.com' }, noFiles).gutenbergBase).toBeNull()
  })

  it('stops the server on any other FREE_BOOKS value, naming the setting', () => {
    for (const value of ['on', 'false', 'no', '0'])
      expect(() => parseConfig({ FREE_BOOKS: value }, noFiles), value).toThrow(/FREE_BOOKS/)
    expect(() => parseConfig({ FREE_BOOKS: 'no' }, noFiles)).toThrow(ConfigError)
  })
})

describe('email to Folio settings', () => {
  const MAIL_IN_SECRET = 'a-secret-of-at-least-thirty-two-characters'

  it('are off when MAIL_IN_DOMAIN is unset, even with a secret', () => {
    expect(parseConfig(PROD, noFiles).mailIn).toBeNull()
    expect(parseConfig({ ...PROD, MAIL_IN_SECRET }, noFiles).mailIn).toBeNull()
  })

  it('read the domain, lower-cased, and the secret', () => {
    const config = parseConfig({ ...PROD, MAIL_IN_DOMAIN: ' In.AgenticLibrary.app ', MAIL_IN_SECRET }, noFiles)
    expect(config.mailIn).toEqual({
      domain: 'in.agenticlibrary.app',
      secret: Buffer.from(MAIL_IN_SECRET),
      authservId: null,
      requireDmarc: false,
    })
  })

  it('read the secret from the mail_in_secret credential first', () => {
    const fromFile = 'b-secret-from-the-credential-file-0123456789'
    const config = parseConfig(
      { ...PROD, MAIL_IN_DOMAIN: 'in.example.com', MAIL_IN_SECRET, CREDENTIALS_DIRECTORY: '/run/creds' },
      fromFiles({ '/run/creds/mail_in_secret': `${fromFile}\n` }),
    )
    expect(config.mailIn?.secret).toEqual(Buffer.from(fromFile))
  })

  it('refuse a domain without a secret, naming the setting', () => {
    expect(() => parseConfig({ ...PROD, MAIL_IN_DOMAIN: 'in.example.com' }, noFiles)).toThrow(ConfigError)
    expect(() => parseConfig({ ...PROD, MAIL_IN_DOMAIN: 'in.example.com' }, noFiles)).toThrow(/MAIL_IN_SECRET/)
  })

  it('refuse a secret shorter than 32 characters, or with whitespace inside', () => {
    const domain = { ...PROD, MAIL_IN_DOMAIN: 'in.example.com' }
    expect(() => parseConfig({ ...domain, MAIL_IN_SECRET: 'x'.repeat(31) }, noFiles)).toThrow(/32 characters/)
    expect(() => parseConfig({ ...domain, MAIL_IN_SECRET: `${'x'.repeat(20)} ${'y'.repeat(20)}` }, noFiles)).toThrow(
      /MAIL_IN_SECRET/,
    )
  })

  it('refuse a domain that is not a bare hostname of at most 200 characters', () => {
    for (const bad of [
      'https://in.example.com',
      'in.example.com/',
      'user@in.example.com',
      'in_example.com',
      '-in.example.com',
      `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(20)}.com`,
    ])
      expect(() => parseConfig({ ...PROD, MAIL_IN_DOMAIN: bad, MAIL_IN_SECRET }, noFiles)).toThrow(/MAIL_IN_DOMAIN/)
  })

  it('trust the DMARC result of the server MAIL_IN_AUTHSERV_ID names, and refuse unverified mail if told to', () => {
    const on = { ...PROD, MAIL_IN_DOMAIN: 'in.example.com', MAIL_IN_SECRET }
    const config = parseConfig(
      { ...on, MAIL_IN_AUTHSERV_ID: ' MX.Example.org ', MAIL_IN_REQUIRE_DMARC: ' TRUE ' },
      noFiles,
    )
    expect(config.mailIn).toMatchObject({ authservId: 'mx.example.org', requireDmarc: true })
    expect(parseConfig({ ...on, MAIL_IN_REQUIRE_DMARC: 'false' }, noFiles).mailIn?.requireDmarc).toBe(false)
    expect(() => parseConfig({ ...on, MAIL_IN_REQUIRE_DMARC: 'yes' }, noFiles)).toThrow(/MAIL_IN_REQUIRE_DMARC/)
    for (const bad of ['mx.example.org; dmarc=pass', 'mx example', 'https://mx.example.org'])
      expect(() => parseConfig({ ...on, MAIL_IN_AUTHSERV_ID: bad }, noFiles)).toThrow(/MAIL_IN_AUTHSERV_ID/)
  })
})

describe('LOG_FORMAT', () => {
  it('writes JSON lines in production and readable text otherwise, unless set', () => {
    expect(parseConfig(PROD, noFiles).logFormat).toBe('json')
    expect(parseConfig({}, noFiles).logFormat).toBe('text')
    expect(parseConfig({ ...PROD, LOG_FORMAT: 'text' }, noFiles).logFormat).toBe('text')
    expect(parseConfig({ LOG_FORMAT: ' JSON ' }, noFiles).logFormat).toBe('json')
  })

  it('refuses any other value', () => {
    expect(() => parseConfig({ LOG_FORMAT: 'pretty' }, noFiles)).toThrow(
      new ConfigError('LOG_FORMAT must be json or text, got "pretty"'),
    )
  })
})

describe('ERROR_REPORTING_DSN', () => {
  it('is off unless set', () => {
    expect(parseConfig(PROD, noFiles).errorReportingDsn).toBeNull()
  })

  it('takes a Sentry-compatible DSN, such as a self-hosted GlitchTip’s', () => {
    const dsn = 'https://0123456789abcdef@glitchtip.example/3'
    expect(parseConfig({ ...PROD, ERROR_REPORTING_DSN: ` ${dsn} ` }, noFiles).errorReportingDsn).toBe(dsn)
  })

  it('refuses one without its key or its project', () => {
    for (const dsn of [
      'https://glitchtip.example/3',
      'https://key@glitchtip.example/',
      'ftp://key@host/3',
      'not a url',
    ])
      expect(() => parseConfig({ ...PROD, ERROR_REPORTING_DSN: dsn }, noFiles)).toThrow(
        'ERROR_REPORTING_DSN must be a DSN such as https://<key>@<host>/<project>',
      )
  })
})

describe('METRICS_PORT and METRICS_HOST', () => {
  it('serve no metrics unless METRICS_PORT is set', () => {
    expect(parseConfig(PROD, noFiles).metrics).toBeNull()
    expect(parseConfig({ ...PROD, METRICS_HOST: '0.0.0.0' }, noFiles).metrics).toBeNull()
  })

  it('serve them on 127.0.0.1 unless METRICS_HOST says otherwise', () => {
    expect(parseConfig({ ...PROD, METRICS_PORT: ' 9464 ' }, noFiles).metrics).toEqual({ port: 9464, host: '127.0.0.1' })
    expect(parseConfig({ ...PROD, METRICS_PORT: '9464', METRICS_HOST: ' 10.0.0.5 ' }, noFiles).metrics).toEqual({
      port: 9464,
      host: '10.0.0.5',
    })
  })

  it.each(['0', '65536', '94.64', 'metrics', '-1'])('refuse the port %j', (port) => {
    expect(() => parseConfig({ ...PROD, METRICS_PORT: port }, noFiles)).toThrow(
      new ConfigError(`METRICS_PORT must be a port from 1 to 65535, got "${port}"`),
    )
  })

  it('refuse the app’s own port, which readers reach', () => {
    expect(() => parseConfig({ ...PROD, PORT: '3000', METRICS_PORT: '3000' }, noFiles)).toThrow(
      new ConfigError('METRICS_PORT must differ from PORT, which serves the site'),
    )
    expect(() => parseConfig({ ...PROD, METRICS_PORT: '3000' }, noFiles)).toThrow(
      new ConfigError('METRICS_PORT must differ from PORT, which serves the site'),
    )
  })
})

describe('TRUSTED_PROXIES', () => {
  it('trusts a proxy on this machine unless set', () => {
    expect(parseConfig(PROD, noFiles).trustedProxies).toEqual(['127.0.0.1', '::1'])
    expect(parseConfig({ ...PROD, TRUSTED_PROXIES: ' ' }, noFiles).trustedProxies).toEqual(['127.0.0.1', '::1'])
  })

  it('takes addresses and ranges, separated by commas', () => {
    const config = parseConfig({ ...PROD, TRUSTED_PROXIES: ' 127.0.0.1, 172.16.0.0/12 ,, 2001:db8::/32 ' }, noFiles)
    expect(config.trustedProxies).toEqual(['127.0.0.1', '172.16.0.0/12', '2001:db8::/32'])
  })

  it.each(['localhost', '10.0.0.0/33', '127.0.0.1;10.0.0.1'])('refuses %j', (entry) => {
    expect(() => parseConfig({ ...PROD, TRUSTED_PROXIES: `::1,${entry}` }, noFiles)).toThrow(
      new ConfigError(`TRUSTED_PROXIES must list IP addresses or ranges such as 172.16.0.0/12, got "${entry}"`),
    )
  })
})

describe('ANDROID_APPS', () => {
  const PACKAGE = 'app.agenticlibrary'
  const FIRST = Array(32).fill('AB').join(':')
  const SECOND = Array(32).fill('0F').join(':')
  const androidApps = (value?: string) => parseConfig({ ...PROD, ANDROID_APPS: value }, noFiles).androidApps

  it('trusts no app unless set', () => {
    expect(androidApps()).toEqual([])
    expect(androidApps(' ')).toEqual([])
  })

  it('takes a package and its fingerprint, in upper case', () => {
    expect(androidApps(`${PACKAGE}=${FIRST.toLowerCase()}`)).toEqual([{ packageName: PACKAGE, fingerprints: [FIRST] }])
  })

  it('groups the fingerprints of one package, each once, apart from another package’s', () => {
    const list = ` ${PACKAGE}=${FIRST}, ${PACKAGE}.dev=${SECOND},, ${PACKAGE}=${SECOND},${PACKAGE}=${FIRST} `
    expect(androidApps(list)).toEqual([
      { packageName: PACKAGE, fingerprints: [FIRST, SECOND] },
      { packageName: `${PACKAGE}.dev`, fingerprints: [SECOND] },
    ])
  })

  it.each([
    ['no fingerprint', PACKAGE],
    ['an empty fingerprint', `${PACKAGE}=`],
    ['no package', `=${FIRST}`],
    ['a package of one part', `agenticlibrary=${FIRST}`],
    ['a package part that starts with a digit', `app.1library=${FIRST}`],
    ['a package with a hyphen', `app.agentic-library=${FIRST}`],
    ['a fingerprint too short', `${PACKAGE}=${FIRST.slice(3)}`],
    ['a fingerprint too long', `${PACKAGE}=${FIRST}:AB`],
    ['a fingerprint without colons', `${PACKAGE}=${FIRST.replaceAll(':', '')}`],
    ['a fingerprint that isn’t hex', `${PACKAGE}=${FIRST.replace('AB', 'XY')}`],
  ])('refuses %s', (_, entry) => {
    expect(() => androidApps(`${PACKAGE}=${FIRST},${entry}`)).toThrow(
      new ConfigError(
        `ANDROID_APPS must list <package>=<SHA-256 fingerprint> entries, such as app.example=AB:CD:…, got "${entry}"`,
      ),
    )
  })
})
