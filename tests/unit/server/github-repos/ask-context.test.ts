import { describe, expect, it } from 'vitest'
import { studyCitation } from '~/server/ask/context'
import {
  cutSource,
  REPO_ASK_TREE_CHARS,
  REPO_ASK_TREE_PATHS,
  repoAskMessages,
  repoContext,
  treeListing,
} from '~/server/github-repos/ask-context'
import { buildTree } from '~/server/github-repos/files'
import type { TreeEntry } from '~/server/github-repos/github-parse'

const REPO = '7d4c1e2a-3b5f-4a6d-8e9f-0a1b2c3d4e5f'
const COMMIT = '1'.repeat(40)

const blob = (path: string): TreeEntry => ({ path, mode: '100644', type: 'blob', sha: 'b'.repeat(40), size: 10 })
const folder = (path: string): TreeEntry => ({ path, mode: '040000', type: 'tree', sha: 't'.repeat(40), size: null })
const tree = (entries: TreeEntry[], truncated = false) => buildTree({ sha: 's'.repeat(40), truncated, entries })

const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`)

describe('treeListing', () => {
  it('lists every path in code-unit order, one per line, folders ending in /', () => {
    const listing = treeListing(
      tree([blob('src/index.ts'), folder('src'), blob('README.md'), blob('a.txt'), folder('docs')]),
    )
    expect(listing).toBe('README.md\na.txt\ndocs/\nsrc/\nsrc/index.ts')
  })

  it('marks a submodule', () => {
    const submodule: TreeEntry = { path: 'vendor/lib', mode: '160000', type: 'commit', sha: 'c'.repeat(40), size: null }
    expect(treeListing(tree([folder('vendor'), submodule]))).toBe('vendor/\nvendor/lib (submodule)')
  })

  it('stops at REPO_ASK_TREE_PATHS paths and says how many it left out', () => {
    const many = Array.from({ length: REPO_ASK_TREE_PATHS + 5 }, (_, i) => blob(`f${String(i).padStart(5, '0')}`))
    const listing = treeListing(tree(many))
    const listed = listing.split('\n').filter((l) => l.startsWith('f'))
    expect(listed).toHaveLength(REPO_ASK_TREE_PATHS)
    expect(listing).toMatch(/The list stops here: 5 more paths are left out\.$/)
  })

  it('stops before REPO_ASK_TREE_CHARS characters', () => {
    const long = Array.from({ length: 1_500 }, (_, i) => blob(`${'d'.repeat(120)}/${String(i).padStart(5, '0')}`))
    const listing = treeListing(tree(long))
    expect(listing.length).toBeLessThanOrEqual(REPO_ASK_TREE_CHARS)
    expect(listing).toMatch(/more paths are left out\.$/)
  })

  it('says when GitHub sent only part of the tree', () => {
    expect(treeListing(tree([blob('README.md')], true))).toBe(
      'README.md\n\nGitHub sent only part of this tree: the folders listed may hold more than the list shows.',
    )
  })
})

describe('cutSource', () => {
  it('keeps text within the limit as it is', () => {
    expect(cutSource('abc\ndef', 7)).toEqual({ text: 'abc\ndef', cut: false })
  })

  it('cuts at the last line break before the limit', () => {
    expect(cutSource('first line\nsecond line\nthird', 20)).toEqual({ text: 'first line', cut: true })
  })

  it('cuts at the limit when no line ends near it', () => {
    expect(cutSource('x'.repeat(30), 10)).toEqual({ text: 'x'.repeat(10), cut: true })
  })
})

describe('repoContext', () => {
  it('splits Markdown at blank lines, and cites a block by the file’s path and page', () => {
    const context = repoContext(REPO, [
      {
        path: 'README.md',
        role: 'readme',
        kind: 'markdown',
        text: '# Title\n\nFirst para.\nStill first.\n\n\n- item\n',
      },
    ])
    expect(context.documents).toHaveLength(1)
    const [document] = context.documents
    expect(document?.title).toBe('README.md, the repository’s README')
    expect(document?.citations).toEqual({ enabled: true })
    const source = document?.source
    expect(
      source?.type === 'content' &&
        Array.isArray(source.content) &&
        source.content.map((b) => b.type === 'text' && b.text),
    ).toEqual(['# Title', 'First para.\nStill first.', '- item'])
    expect(studyCitation(context, { document_index: 0, start_block_index: 1, end_block_index: 2 })).toMatchObject({
      pageHref: `/account/repos/${REPO}?path=README.md`,
      label: 'README.md',
      citedText: 'First para.\nStill first.',
    })
  })

  it('splits code into blocks of 40 lines, labelled with their lines', () => {
    const text = lines(1, 85).join('\n')
    const context = repoContext(REPO, [{ path: 'src/index.ts', role: 'open', kind: 'code', text }])
    expect(context.documents[0]?.title).toBe('src/index.ts, the file the reader has open')
    expect(context.table[0]?.map((b) => b.page.label)).toEqual([
      'src/index.ts, lines 1–40',
      'src/index.ts, lines 41–80',
      'src/index.ts, lines 81–85',
    ])
    expect(context.table[0]?.[1]?.text).toBe(lines(41, 80).join('\n'))
    expect(studyCitation(context, { document_index: 0, start_block_index: 2, end_block_index: 3 })).toMatchObject({
      pageHref: `/account/repos/${REPO}?path=src%2Findex.ts`,
      label: 'src/index.ts, lines 81–85',
    })
  })

  it('skips a block of blank lines, numbering the rest by their own lines, and sends no document for an empty file', () => {
    const context = repoContext(REPO, [
      { path: 'blank.ts', role: 'open', kind: 'code', text: '' },
      { path: 'gap.ts', role: 'open', kind: 'code', text: `${'\n'.repeat(45)}end` },
    ])
    expect(context.documents.map((d) => d.title)).toEqual(['gap.ts, the file the reader has open'])
    expect(context.table[0]?.map((b) => b.page.label)).toEqual(['gap.ts, lines 41–46'])
  })

  it('says in the title when a file was cut', () => {
    const context = repoContext(REPO, [{ path: 'README.md', role: 'readme', kind: 'markdown', text: 'a', cut: true }])
    expect(context.documents[0]?.title).toBe('README.md, the repository’s README (only its first 60,000 characters)')
  })

  it('counts the characters it sends', () => {
    const context = repoContext(REPO, [{ path: 'a.md', role: 'open', kind: 'markdown', text: 'one\n\ntwo' }])
    expect(context.chars).toBe(6)
    expect(context.estimatedTokens).toBe(3)
  })
})

describe('repoAskMessages', () => {
  const context = repoContext(REPO, [{ path: 'README.md', role: 'readme', kind: 'markdown', text: 'Hello.' }])
  const base = {
    context,
    repo: { owner: 'folio-test', name: 'sample', commit: COMMIT },
    tree: 'README.md\nsrc/',
    open: 'the folder src',
    question: 'What is this?',
    quote: null,
    history: [],
  }

  it('sends the documents, then the repository and its tree as plain text, then the question', () => {
    const [first, last, ...rest] = repoAskMessages(base)
    expect(rest).toEqual([])
    expect(first?.role).toBe('user')
    const parts = first?.content as { type: string; text?: string }[]
    expect(parts.map((p) => p.type)).toEqual(['document', 'text'])
    expect(parts[1]?.text).toBe(
      `The repository is folio-test/sample, at commit ${COMMIT}. Its files and folders, one path per line, folders ending in /:\n<tree>\nREADME.md\nsrc/\n</tree>`,
    )
    expect(last).toEqual({
      role: 'user',
      content: 'The reader has the folder src open.\n\nTheir question:\nWhat is this?',
    })
  })

  it('puts the selected passage before the question, and the history between', () => {
    const messages = repoAskMessages({
      ...base,
      quote: 'export function add',
      history: [
        { role: 'user', text: 'Before' },
        { role: 'assistant', text: 'Answer' },
      ],
    })
    expect(messages.slice(1, 3)).toEqual([
      { role: 'user', content: 'Before' },
      { role: 'assistant', content: 'Answer' },
    ])
    expect(messages.at(-1)?.content).toBe(
      'The reader has the folder src open.\n\nThey selected this passage and are asking about it:\n<passage>\nexport function add\n</passage>\n\nTheir question:\nWhat is this?',
    )
  })
})
