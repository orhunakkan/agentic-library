import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Guards the production image: every base image pinned by digest, a last stage that runs as a user other than root,
 * checks its own health and starts through `scripts/docker/start.ts`, and a `.dockerignore` that keeps the repo's
 * history, local secrets and the host's `node_modules` out of the build context.
 */

const FIXTURES = 'tests/fixtures/docker'
const CMD = ['node', 'scripts/docker/start.ts']
const MUST_IGNORE = ['.env', '.git', 'node_modules']
const PINNED_IMAGE = /@sha256:[0-9a-f]{64}$/
const ROOT_USERS = new Set(['root', '0'])

type Rule = 'base-pin' | 'user' | 'healthcheck' | 'cmd' | 'dockerignore'

interface Instruction {
  keyword: string
  args: string
}

/** The Dockerfile's instructions, with comments dropped and continued lines joined. */
function instructionsOf(text: string): Instruction[] {
  const logical = text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n')
    .replace(/\\\n/g, ' ')
  return logical
    .split('\n')
    .map((line) => /^\s*([A-Za-z]+)\s+(.*)$/.exec(line))
    .filter((match) => match !== null)
    .map(([, keyword = '', args = '']) => ({ keyword: keyword.toUpperCase(), args: args.trim() }))
}

/** The image a `FROM` names, after its flags, and the stage name it gives, if any. */
function fromOf(args: string): { image: string; stage: string | null } {
  const words = args.split(/\s+/).filter((word) => !word.startsWith('--'))
  const asIndex = words.findIndex((word) => word.toUpperCase() === 'AS')
  return { image: words[0] ?? '', stage: asIndex >= 0 ? (words[asIndex + 1] ?? null) : null }
}

/** The user a `USER` sets, without its group. */
const userOf = (args: string) => args.split(':')[0]?.trim() ?? ''

function execForm(args: string): unknown {
  try {
    return JSON.parse(args)
  } catch {
    return args
  }
}

/** The patterns a `.dockerignore` lists, without comments, blank lines or a leading `/`. */
const ignoredBy = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim().replace(/^\//, ''))
    .filter((line) => line && !line.startsWith('#'))

/** Each problem with a Dockerfile and its `.dockerignore`, as `[<rule>] <what's wrong>`. */
function dockerProblems(dockerfile: string, dockerignore: string): string[] {
  const problems: string[] = []
  const report = (rule: Rule, message: string) => problems.push(`[${rule}] ${message}`)
  const instructions = instructionsOf(dockerfile)

  const stages = new Set<string>()
  let lastStage: Instruction[] = []
  for (const instruction of instructions) {
    if (instruction.keyword !== 'FROM') {
      lastStage.push(instruction)
      continue
    }
    const { image, stage } = fromOf(instruction.args)
    if (!stages.has(image) && !PINNED_IMAGE.test(image)) report('base-pin', `FROM ${image} isn't pinned by @sha256:`)
    if (stage) stages.add(stage)
    lastStage = []
  }

  const users = lastStage.filter((instruction) => instruction.keyword === 'USER').map((user) => userOf(user.args))
  const user = users.at(-1)
  if (user === undefined) report('user', 'the last stage sets no USER, so the image runs as root')
  else if (ROOT_USERS.has(user)) report('user', `the last stage runs as ${user}`)

  const healthcheck = lastStage.filter((instruction) => instruction.keyword === 'HEALTHCHECK').at(-1)
  if (!healthcheck || /^NONE$/i.test(healthcheck.args)) report('healthcheck', 'the last stage has no HEALTHCHECK')

  const cmd = lastStage.filter((instruction) => instruction.keyword === 'CMD').at(-1)
  const command = cmd ? execForm(cmd.args) : undefined
  if (JSON.stringify(command) !== JSON.stringify(CMD))
    report('cmd', `the CMD is ${JSON.stringify(command ?? null)}, not ${JSON.stringify(CMD)}`)

  const ignored = new Set(ignoredBy(dockerignore))
  for (const name of MUST_IGNORE)
    if (!ignored.has(name) && !ignored.has(`**/${name}`)) report('dockerignore', `.dockerignore doesn't list ${name}`)
  return problems
}

const RULES: readonly Rule[] = ['base-pin', 'user', 'healthcheck', 'cmd', 'dockerignore']
const read = (file: string) => readFileSync(file, 'utf8')

describe('the image', () => {
  it('follows every rule', () => {
    expect(dockerProblems(read('Dockerfile'), read('.dockerignore'))).toEqual([])
  })
})

describe('each rule catches its own mistake', () => {
  it('has one fixture per rule, and no other', () => {
    expect(readdirSync(FIXTURES).sort()).toEqual([...RULES].sort())
  })

  it.each(RULES)('%s fails with exactly its own rule', (rule) => {
    const problems = dockerProblems(
      read(join(FIXTURES, rule, 'Dockerfile')),
      read(join(FIXTURES, rule, '.dockerignore')),
    )
    expect(problems.length, problems.join('\n')).toBeGreaterThan(0)
    for (const problem of problems) expect(problem).toContain(`[${rule}]`)
  })
})

describe('forms a line-by-line check would miss', () => {
  const PIN = `@sha256:${'a'.repeat(64)}`
  const IGNORE = '.env\n.git\nnode_modules\n'
  const image = (lines: string) =>
    `FROM node:26${PIN} AS base\n${lines}\nUSER node\nHEALTHCHECK CMD node -e "1"\nCMD ["node", "scripts/docker/start.ts"]\n`

  it('passes the plain Dockerfile these probes start from', () => {
    expect(dockerProblems(image(''), IGNORE)).toEqual([])
  })

  it('accepts a FROM of an earlier stage, but not of an unpinned image with flags', () => {
    expect(dockerProblems(`FROM node:26${PIN} AS base\nFROM base AS runtime\n${image('')}`, IGNORE)).toEqual([])
    expect(dockerProblems(`FROM --platform=$BUILDPLATFORM node:26 AS base\n${image('')}`, IGNORE)).toEqual([
      "[base-pin] FROM node:26 isn't pinned by @sha256:",
    ])
  })

  it('judges only the last stage, and its last USER, root by name, by id or with a group', () => {
    const earlierOnly = `FROM node:26${PIN}\nUSER node\nHEALTHCHECK CMD true\nFROM node:26${PIN}\nCMD ["node", "scripts/docker/start.ts"]\n`
    expect(dockerProblems(earlierOnly, IGNORE).map((problem) => problem.slice(0, 13))).toEqual([
      '[user] the la',
      '[healthcheck]',
    ])
    for (const root of ['root', '0', '0:0', 'root:node'])
      expect(
        dockerProblems(image(`USER node\nUSER ${root}`).replace('USER node\nHEALTHCHECK', 'HEALTHCHECK'), IGNORE),
      ).toEqual([`[user] the last stage runs as ${root.split(':')[0]}`])
  })

  it('refuses HEALTHCHECK NONE, and a CMD in shell form or split over lines', () => {
    expect(dockerProblems(image('').replace('HEALTHCHECK CMD node -e "1"', 'HEALTHCHECK NONE'), IGNORE)).toEqual([
      '[healthcheck] the last stage has no HEALTHCHECK',
    ])
    const shellForm = image('').replace('CMD ["node", "scripts/docker/start.ts"]', 'CMD node scripts/docker/start.ts')
    expect(dockerProblems(shellForm, IGNORE)).toHaveLength(1)
    const continued = image('').replace(
      'CMD ["node", "scripts/docker/start.ts"]',
      'CMD ["node", \\\n  "scripts/docker/start.ts"]',
    )
    expect(dockerProblems(continued, IGNORE)).toEqual([])
  })

  it('accepts a .dockerignore that leaves the names out at any depth, with **/', () => {
    expect(dockerProblems(image(''), '**/.env\n**/.env.*\n.git\n**/node_modules\n')).toEqual([])
  })

  it('reads a .dockerignore with comments and leading slashes', () => {
    expect(dockerProblems(image(''), '# secrets\n/.env\n/.git\nnode_modules\n')).toEqual([])
    expect(dockerProblems(image(''), '.env.example\n.git\nnode_modules/foo\n')).toEqual([
      "[dockerignore] .dockerignore doesn't list .env",
      "[dockerignore] .dockerignore doesn't list node_modules",
    ])
  })
})
