import { describe, expect, it, vi } from 'vitest'
import type { FileLookup } from '~/server/github-repos/ask-tools'
import {
  pathOfCall,
  READ_FILE_CLAUDE,
  READ_FILE_OPENAI,
  REPO_ASK_READ_CHARS,
  REPO_ASK_READS_MAX,
  REPO_ASK_ROUNDS_MAX,
  repoTools,
} from '~/server/github-repos/ask-tools'

const text = (body: string): FileLookup => ({ ok: true, kind: 'code', text: body, cut: false })

describe('the read_file tool', () => {
  it('is one strict tool taking a path, for Claude and as an OpenAI function', () => {
    const schema = {
      type: 'object',
      properties: { path: { type: 'string', description: expect.any(String) } },
      required: ['path'],
      additionalProperties: false,
    }
    expect(READ_FILE_CLAUDE).toEqual({
      name: 'read_file',
      description: 'Read one file of the repository at the pinned commit',
      input_schema: schema,
      strict: true,
    })
    expect(READ_FILE_OPENAI).toEqual({
      type: 'function',
      name: 'read_file',
      description: 'Read one file of the repository at the pinned commit',
      parameters: schema,
      strict: true,
    })
  })
})

describe('pathOfCall', () => {
  it('reads the path from Claude’s input object or OpenAI’s JSON arguments', () => {
    expect(pathOfCall({ path: 'src/index.ts' })).toBe('src/index.ts')
    expect(pathOfCall('{"path":"docs/guide.md"}')).toBe('docs/guide.md')
  })

  it('takes a leading ./ or / as the repository’s root', () => {
    expect(pathOfCall({ path: './src/index.ts' })).toBe('src/index.ts')
    expect(pathOfCall({ path: '/README.md' })).toBe('README.md')
  })

  it('answers null for anything else: no path, dot segments, other fields, bad JSON', () => {
    for (const input of [{}, { path: 7 }, { path: '' }, { path: 'a/../b' }, { path: 'a', more: 1 }, '{', null, 'x'])
      expect(pathOfCall(input), JSON.stringify(input)).toBeNull()
  })
})

describe('repoTools', () => {
  it('reads a file and answers its text, saying what was read', async () => {
    const read = vi.fn(async () => text('export const a = 1'))
    const tools = repoTools(read)
    expect(await tools.call('read_file', { path: 'src/a.ts' })).toBe(
      '<file path="src/a.ts">\nexport const a = 1\n</file>',
    )
    expect(read).toHaveBeenCalledWith('src/a.ts', 60_000)
    expect(tools.detail()).toEqual({ reads: 1 })
    expect(tools.maxRounds).toBe(REPO_ASK_ROUNDS_MAX)
  })

  it('says when a file was cut', async () => {
    const tools = repoTools(async () => ({ ok: true, kind: 'markdown', text: 'head', cut: true }))
    expect(await tools.call('read_file', { path: 'big.md' })).toBe(
      '<file path="big.md">\nhead\n</file>\n(Only the first 60,000 characters of big.md were read.)',
    )
  })

  it('answers in words when a read can’t happen, and carries on', async () => {
    const outcomes: Record<string, FileLookup> = {
      'gone.ts': { ok: false, missing: true },
      'data.bin': { ok: false, unsent: 'not text' },
      'huge.json': { ok: false, unsent: 'over 1 MB' },
      'paced.ts': { ok: false, limited: new Date() },
      'busy.ts': { ok: false, problem: 'busy' },
    }
    const tools = repoTools(async (path) => outcomes[path] ?? text('x'))
    expect(await tools.call('read_file', { path: 'gone.ts' })).toBe(
      'gone.ts isn’t a file in this repository at this commit.',
    )
    expect(await tools.call('read_file', { path: 'data.bin' })).toBe('data.bin can’t be read: it is not text.')
    expect(await tools.call('read_file', { path: 'huge.json' })).toBe('huge.json can’t be read: it is over 1 MB.')
    expect(await tools.call('read_file', { path: 'paced.ts' })).toBe(
      'No more files can be read for now: the reader has opened as many repository files as Folio allows this hour. Answer with what you have.',
    )
    expect(await tools.call('read_file', { path: 'busy.ts' })).toBe(
      'GitHub didn’t send busy.ts. Answer without it, or try another file.',
    )
    expect(await tools.call('read_file', { path: '../x' })).toBe('../x isn’t a path in this repository.')
    expect(await tools.call('write_file', { path: 'a' })).toBe('There is no tool named write_file.')
  })

  it('stops reading at REPO_ASK_READS_MAX files, counting every file it tried, and says so', async () => {
    const read = vi.fn(async () => text('x'))
    const tools = repoTools(read)
    for (let i = 0; i < REPO_ASK_READS_MAX; i++) await tools.call('read_file', { path: `f${i}` })
    expect(tools.done).toBe(true)
    expect(await tools.call('read_file', { path: 'one-more' })).toBe(
      `No more files can be read for this question: the limit is ${REPO_ASK_READS_MAX}. Answer with what you have.`,
    )
    expect(read).toHaveBeenCalledTimes(REPO_ASK_READS_MAX)
    expect(tools.detail()).toEqual({ reads: REPO_ASK_READS_MAX })
  })

  it('counts a path that isn’t a file as a read, so calls that look up nothing are capped too', async () => {
    const read = vi.fn(async (): Promise<FileLookup> => ({ ok: false, missing: true }))
    const tools = repoTools(read)
    for (let i = 0; i < REPO_ASK_READS_MAX + 4; i++) await tools.call('read_file', { path: `nowhere${i}.ts` })
    expect(read).toHaveBeenCalledTimes(REPO_ASK_READS_MAX)
    expect(tools.detail()).toEqual({ reads: REPO_ASK_READS_MAX })
    expect(tools.done).toBe(true)
  })

  it('reads at most REPO_ASK_READ_CHARS characters in all, cutting the last file to what is left', async () => {
    const read = vi.fn(async (_path: string, max: number) => text('y'.repeat(max)))
    const tools = repoTools(read)
    for (let i = 0; i < 4; i++) await tools.call('read_file', { path: `f${i}` })
    expect(read.mock.calls.map(([, max]) => max)).toEqual([60_000, 60_000, 60_000, 60_000])
    expect(tools.done).toBe(true)
    expect(await tools.call('read_file', { path: 'f5' })).toBe(
      `No more files can be read for this question: ${REPO_ASK_READ_CHARS.toLocaleString('en-US')} characters have been read. Answer with what you have.`,
    )

    const shorter = vi.fn(async (_path: string, max: number) => text('z'.repeat(Math.min(max, 50_000))))
    const others = repoTools(shorter)
    for (const path of ['a', 'b', 'c', 'd', 'e']) await others.call('read_file', { path })
    expect(shorter.mock.calls.map(([, max]) => max)).toEqual([60_000, 60_000, 60_000, 60_000, 40_000])
  })
})
