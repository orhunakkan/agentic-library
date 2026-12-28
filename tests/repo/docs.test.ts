import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

/**
 * Keeps the contributor docs true to the repo: their relative links point to files that exist, every `pnpm <name>` they
 * show is a real script, the licence is MIT, the local Postgres is pinned like CI's and bound to localhost, and no
 * billing word comes back.
 */

const DOCS = [
  'README.md',
  'AGENTS.md',
  'CODE_STANDARDS.md',
  'CONTRIBUTING.md',
  'TRANSLATING.md',
  'CODE_OF_CONDUCT.md',
  'SECURITY.md',
  '.github/pull_request_template.md',
  'docs/data-inventory.md',
  'docs/threat-model.md',
]
const ISSUE_FORMS = ['config.yml', 'bug_report.yml', 'feature_request.yml', 'translation.yml'].map(
  (name) => `.github/ISSUE_TEMPLATE/${name}`,
)
/** pnpm's own commands that the docs may show, beside the package's scripts. */
const PNPM_COMMANDS = new Set(['install', 'exec', 'dlx'])
/** `Pro` as a capitalised plan name only; the rest in any case. */
const BILLING_WORDS = [/\b(Paddle|Pro)\b/, /\b(pricing|prices?|subscriptions?)\b/i]

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate)
}

const read = (file: string) => readFileSync(file, 'utf8')

function packageJson(): Record<string, unknown> {
  const parsed: unknown = JSON.parse(read('package.json'))
  if (!isRecord(parsed)) throw new Error('package.json is not an object')
  return parsed
}

function scriptNames(): Set<string> {
  const scripts = packageJson().scripts
  return new Set(isRecord(scripts) ? Object.keys(scripts) : [])
}

/** Relative links and `<img>` sources in a Markdown file that point to nothing, resolved from the file's own folder. */
function brokenLinks(
  file: string,
  text: string,
  exists: (path: string) => boolean,
  readFile: (path: string) => string = read,
): string[] {
  const targets = [...text.matchAll(/\]\(([^)\s]+)\)|^\[[^\]]+\]:\s*(\S+)|<img\b[^>]*\ssrc="([^"]+)"/gm)].map(
    ([, inline, reference, image]) => inline ?? reference ?? image ?? '',
  )
  return targets
    .filter((target) => target && !/^([a-z][a-z+.-]*:|#)/i.test(target))
    .flatMap((target) => {
      const [path = '', anchor] = target.split('#')
      const full = join(dirname(file), path)
      if (!exists(full)) return [`${file} links ${path}, which doesn't exist`]
      if (anchor && full.endsWith('.md') && !headingAnchors(readFile(full)).has(anchor))
        return [`${file} links ${path}#${anchor}, a heading that doesn't exist`]
      return []
    })
}

/** The anchors GitHub gives a Markdown file's headings: lower case, spaces as hyphens, other punctuation dropped. */
function headingAnchors(text: string): Set<string> {
  const headings = [...text.matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)].map(([, heading]) => heading ?? '')
  return new Set(
    headings.map((heading) =>
      heading
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, '')
        .replace(/\s/g, '-'),
    ),
  )
}

/** Each `pnpm <name>` in the file's code, inline or in blocks, that is neither a script nor one of pnpm's commands. */
function unknownScripts(file: string, text: string, scripts: ReadonlySet<string>): string[] {
  const code = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```|`([^`\n]+)`/g)].map(
    ([, block, inline]) => block ?? inline ?? '',
  )
  const names = code.flatMap((snippet) => [...snippet.matchAll(/\bpnpm ([a-z][\w:-]*)/g)].map(([, name]) => name ?? ''))
  return [...new Set(names)]
    .filter((name) => !scripts.has(name) && !PNPM_COMMANDS.has(name))
    .map((name) => `${file} shows pnpm ${name}, which isn't a script in package.json`)
}

/** The bullets listed under each "Open risks:" in a threat model, each with its continuation lines joined. */
function openRisks(text: string): string[] {
  const sections = text.split(/(?:^|\n)Open risks:\n/).slice(1)
  return sections.flatMap((section) => {
    const list = section.split(/\n(?=\S)(?!- )/)[0] ?? ''
    return list
      .split(/\n(?=- )/)
      .map((bullet) => bullet.trim().replace(/\s*\n\s*/g, ' '))
      .filter(Boolean)
  })
}

const ISSUE_LINK = /\[#(\d+)\]\(https:\/\/github\.com\/orhunakkan\/agentic-library\/issues\/(\d+)\)/

/** Each open risk that links no issue of this repository, or links one under another number than it shows. */
function unlinkedRisks(text: string): string[] {
  return openRisks(text).filter((risk) => {
    const link = ISSUE_LINK.exec(risk)
    return !link || link[1] !== link[2]
  })
}

function billingWords(file: string, text: string): string[] {
  return text
    .split('\n')
    .filter((line) => BILLING_WORDS.some((words) => words.test(line)))
    .map((line) => `${file} mentions billing: ${line.trim().slice(0, 60)}`)
}

/** The `@sha256:` digest of the postgres image in a compose file or in ci.yml's service, or null. */
const postgresDigest = (text: string) => /image:\s*postgres:[\w.-]+@(sha256:[0-9a-f]{64})/.exec(text)?.[1] ?? null

/** The postgres image, by any of the names Docker Hub answers to, with or without a tag or digest. */
const POSTGRES_IMAGE = /^(docker\.io\/(library\/)?)?postgres([:@]|$)/

/** The bind addresses a published port may start with: loopback, or FOLIO_BIND with loopback as its default. */
const LOOPBACK_BINDS = ['127.0.0.1:', `\${FOLIO_BIND:-127.0.0.1}:`]

/**
 * Each way a compose file can expose more than it should: a service on the postgres image, such as Postgres or the
 * backup, not on ci.yml's digest, a port published beyond loopback by default, or, with `privatePostgres`, Postgres
 * publishing a port at all.
 */
function composeProblems(
  file: string,
  composeText: string,
  ciText: string,
  { privatePostgres = false } = {},
): string[] {
  const problems: string[] = []
  const compose: unknown = parse(composeText)
  const services = isRecord(compose) && isRecord(compose.services) ? compose.services : {}
  for (const [name, service] of Object.entries(services)) {
    const image = isRecord(service) && typeof service.image === 'string' ? service.image : ''
    if (name === 'postgres' && !POSTGRES_IMAGE.test(image))
      problems.push(`${file}: postgres is not on the postgres image`)
    if (POSTGRES_IMAGE.test(image)) {
      const digest = /@(sha256:[0-9a-f]{64})$/.exec(image)?.[1] ?? null
      if (!digest) problems.push(`${file}: ${name} is not pinned by @sha256:`)
      else if (digest !== postgresDigest(ciText)) problems.push(`${file}: ${name} is not pinned by ci.yml’s digest`)
    }
    const ports = isRecord(service) && Array.isArray(service.ports) ? service.ports : []
    if (privatePostgres && name === 'postgres' && ports.length)
      problems.push(`${file}: postgres publishes a port, but only Folio should reach it`)
    for (const port of ports)
      if (typeof port !== 'string' || !LOOPBACK_BINDS.some((bind) => port.startsWith(bind)))
        problems.push(`${file}: ${name} publishes ${JSON.stringify(port)}, not on 127.0.0.1`)
  }
  return problems
}

describe('the contributor docs', () => {
  it.each(DOCS)('%s links only to files that exist', (file) => {
    expect(brokenLinks(file, read(file), existsSync)).toEqual([])
  })

  it.each(DOCS)('%s shows only pnpm scripts that exist', (file) => {
    expect(unknownScripts(file, read(file), scriptNames())).toEqual([])
  })

  it.each([...DOCS, ...ISSUE_FORMS, '.env.example'])('%s never mentions billing', (file) => {
    expect(billingWords(file, read(file))).toEqual([])
  })

  it('show the licence as MIT, in package.json and LICENSE', () => {
    expect(packageJson().license).toBe('MIT')
    expect(packageJson().private).toBe(true)
    const licence = read('LICENSE')
    expect(licence.startsWith('MIT License\n')).toBe(true)
    expect(licence).toContain('\nCopyright (c) 2026 Orhun Akkan\n')
  })

  it('pin the local Postgres like CI, bound to 127.0.0.1 only', () => {
    expect(composeProblems('compose.yaml', read('compose.yaml'), read('.github/workflows/ci.yml'))).toEqual([])
  })

  it('pin the self-hosters’ Postgres like CI, unpublished, with Folio on 127.0.0.1 unless FOLIO_BIND says otherwise', () => {
    const file = 'selfhost/compose.yaml'
    expect(composeProblems(file, read(file), read('.github/workflows/ci.yml'), { privatePostgres: true })).toEqual([])
  })

  it('keep the self-hosters’ backup behind its own profile, on the postgres image, publishing no port', () => {
    const compose: unknown = parse(read('selfhost/compose.yaml'))
    const services = isRecord(compose) && isRecord(compose.services) ? compose.services : {}
    const backup = isRecord(services.backup) ? services.backup : {}
    expect(backup.profiles).toEqual(['backup'])
    expect(backup.ports).toBeUndefined()
    expect(String(backup.image)).toMatch(/^postgres:/)
  })

  it.each(ISSUE_FORMS)('%s parses as YAML', (file) => {
    expect(isRecord(parse(read(file)))).toBe(true)
  })

  it('turn off blank issues, and offer the three contact links', () => {
    const config: unknown = parse(read('.github/ISSUE_TEMPLATE/config.yml'))
    expect(isRecord(config) && config.blank_issues_enabled).toBe(false)
    const links = isRecord(config) && Array.isArray(config.contact_links) ? config.contact_links : []
    expect(links.map((link) => (isRecord(link) ? link.url : null))).toEqual([
      'https://github.com/orhunakkan/agentic-library/security/advisories/new',
      'https://agenticlibrary.app/copyright',
      'https://agenticlibrary.app/privacy',
    ])
  })
})

describe('the threat model', () => {
  /** It may have none: every risk it found so far is built (#157–#163). The drift checks below cover the reading. */
  it('links an issue from each open risk', () => {
    expect(unlinkedRisks(read('docs/threat-model.md'))).toEqual([])
  })
})

describe('each check fails on a doc that drifted', () => {
  it('names an open risk with no issue, or with a link that shows another number', () => {
    const text = [
      'Open risks:',
      '',
      '- One that is tracked:',
      '  [#1](https://github.com/orhunakkan/agentic-library/issues/1).',
      '- One that was never filed.',
      '- One whose link went astray: [#3](https://github.com/orhunakkan/agentic-library/issues/4).',
      '',
      'Accepted: something [#9](https://github.com/orhunakkan/agentic-library/issues/9).',
    ].join('\n')
    expect(openRisks(text)).toHaveLength(3)
    expect(unlinkedRisks(text)).toEqual([
      '- One that was never filed.',
      '- One whose link went astray: [#3](https://github.com/orhunakkan/agentic-library/issues/4).',
    ])
  })

  it('names a broken relative link, and ignores web links and anchors', () => {
    const text =
      'See [docs](docs/missing.md), [the guide](CONTRIBUTING.md#setup), [site](https://x.org) and [top](#top).'
    expect(brokenLinks('README.md', text, existsSync)).toEqual(["README.md links docs/missing.md, which doesn't exist"])
    expect(brokenLinks('.github/x.md', '[c](../CONTRIBUTING.md)\n[ref]: ../nowhere.md', existsSync)).toEqual([
      ".github/x.md links ../nowhere.md, which doesn't exist",
    ])
  })

  it('names a missing image in an HTML img tag, as well as in Markdown', () => {
    const text = '<img src=".github/assets/missing.png" alt="m"> <img alt="l" src="LICENSE"> ![x](nowhere.png)'
    expect(brokenLinks('README.md', text, existsSync)).toEqual([
      "README.md links .github/assets/missing.png, which doesn't exist",
      "README.md links nowhere.png, which doesn't exist",
    ])
  })

  it('names a link to a heading that doesn’t exist, and finds the ones that do', () => {
    expect(brokenLinks('README.md', '[s](CONTRIBUTING.md#setup) [q](README.md#quick-start)', existsSync)).toEqual([])
    expect(brokenLinks('README.md', '[n](CONTRIBUTING.md#nope)', existsSync)).toEqual([
      "README.md links CONTRIBUTING.md#nope, a heading that doesn't exist",
    ])
  })

  it('names a pnpm script that package.json doesn’t have', () => {
    const text = 'Run `pnpm check`, then:\n\n```sh\npnpm install\npnpm test:e2e\n```\n'
    expect(unknownScripts('README.md', text, new Set(['check']))).toEqual([
      "README.md shows pnpm test:e2e, which isn't a script in package.json",
    ])
  })

  it('names an unpinned or non-loopback compose file', () => {
    const ci = read('.github/workflows/ci.yml')
    expect(composeProblems('compose.yaml', 'services:\n  postgres:\n    image: postgres:18\n', ci)).toEqual([
      'compose.yaml: postgres is not pinned by @sha256:',
    ])
    const otherDigest = `services:\n  postgres:\n    image: postgres:18@sha256:${'0'.repeat(64)}\n    ports: ["5432:5432"]\n`
    expect(composeProblems('compose.yaml', otherDigest, ci)).toEqual([
      'compose.yaml: postgres is not pinned by ci.yml’s digest',
      'compose.yaml: postgres publishes "5432:5432", not on 127.0.0.1',
    ])
    const pinned = postgresDigest(ci)
    const published = `services:\n  postgres:\n    image: postgres:18@${pinned}\n    ports: ["127.0.0.1:5432:5432"]\n`
    expect(composeProblems('selfhost/compose.yaml', published, ci, { privatePostgres: true })).toEqual([
      'selfhost/compose.yaml: postgres publishes a port, but only Folio should reach it',
    ])
    const backup = `services:\n  postgres:\n    image: postgres:18@${pinned}\n  backup:\n    image: postgres:17\n`
    expect(composeProblems('selfhost/compose.yaml', backup, ci)).toEqual([
      'selfhost/compose.yaml: backup is not pinned by @sha256:',
    ])
    for (const image of ['postgres', 'docker.io/library/postgres:18', `postgres@sha256:${'0'.repeat(64)}`])
      expect(composeProblems('compose.yaml', `services:\n  postgres:\n    image: ${image}\n`, ci), image).toHaveLength(
        1,
      )
    const named = `services:\n  postgres:\n    image: docker.io/library/postgres:18@${pinned}\n`
    expect(composeProblems('compose.yaml', named, ci)).toEqual([])
    expect(composeProblems('compose.yaml', 'services:\n  postgres:\n    image: mysql:9\n', ci)).toEqual([
      'compose.yaml: postgres is not on the postgres image',
    ])
    const folio = (port: string) =>
      `services:\n  postgres:\n    image: postgres:18@${pinned}\n  folio:\n    ports: ["${port}"]\n`
    expect(composeProblems('selfhost/compose.yaml', folio(`\${FOLIO_BIND:-127.0.0.1}:3000:3000`), ci)).toEqual([])
    for (const port of [`\${FOLIO_BIND:-0.0.0.0}:3000:3000`, `\${FOLIO_BIND}:3000:3000`, '3000:3000'])
      expect(composeProblems('selfhost/compose.yaml', folio(port), ci), port).toEqual([
        `selfhost/compose.yaml: folio publishes "${port}", not on 127.0.0.1`,
      ])
  })

  it('names a billing word, and leaves words that only start like one alone', () => {
    expect(billingWords('README.md', 'Upgrade to Pro for more.\nPay through Paddle.\nProjects and providers.')).toEqual(
      ['README.md mentions billing: Upgrade to Pro for more.', 'README.md mentions billing: Pay through Paddle.'],
    )
  })
})
