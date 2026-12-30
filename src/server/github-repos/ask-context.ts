import '@tanstack/react-start/server-only'
import type Anthropic from '@anthropic-ai/sdk'
import { repoHref } from '../../shared/github-repos/links.ts'
import { compareCodeUnits } from '../../shared/lib/natural-order.ts'
import type { PageText } from '../ask/book-text.ts'
import { type BookContext, CHARS_PER_TOKEN } from '../ask/context.ts'
import type { AskTurn } from '../ask/input.ts'
import { treeKey } from './actions.ts'
import {
  childrenOf,
  classifyContent,
  classifyEntry,
  nameOf,
  parentOf,
  type RepoTree,
  readmeOf,
  VIEW_MAX_BYTES,
} from './files.ts'
import { type GitHubFailure, type GitHubOptions, getRaw } from './github.ts'
import type { TreeEntry } from './github-parse.ts'
import { takeView } from './pacing.ts'
import type { RepoRow } from './store.ts'
import { loadFolder, loadTree } from './trees.ts'

export const REPO_ASK_TREE_PATHS = 3_000
export const REPO_ASK_TREE_CHARS = 120_000
export const REPO_ASK_README_CHARS = 60_000
export const REPO_ASK_FILE_CHARS = 60_000
/** A code file is cited in blocks of this many lines. */
export const REPO_ASK_CODE_LINES = 40

/** Room kept at the end of the tree's text for the notes on what it leaves out. */
const TREE_NOTE_ROOM = 200

const entryLine = (entry: TreeEntry) => {
  if (entry.type === 'tree') return `${entry.path}/`
  if (entry.type === 'commit') return `${entry.path} (submodule)`
  return entry.path
}

/**
 * The repository's tree as Ask sends it: one path per line in code-unit order, folders ending in `/`, at most
 * REPO_ASK_TREE_PATHS paths and REPO_ASK_TREE_CHARS characters. A note at the end says what was left out, and when
 * GitHub sent only part of the tree.
 */
export function treeListing(tree: RepoTree): string {
  const entries = [...tree.byPath.values()].sort((a, b) => compareCodeUnits(a.path, b.path))
  const lines: string[] = []
  let chars = 0
  for (const entry of entries) {
    const line = entryLine(entry)
    if (lines.length >= REPO_ASK_TREE_PATHS || chars + line.length + 1 > REPO_ASK_TREE_CHARS - TREE_NOTE_ROOM) break
    lines.push(line)
    chars += line.length + 1
  }
  const notes: string[] = []
  const left = entries.length - lines.length
  if (left > 0) notes.push(`The list stops here: ${left} more paths are left out.`)
  if (!tree.complete)
    notes.push('GitHub sent only part of this tree: the folders listed may hold more than the list shows.')
  return [lines.join('\n'), ...(notes.length ? ['', ...notes] : [])].join('\n')
}

/** `text` cut to at most `max` characters, at the last line break before it when there is one. */
export function cutSource(text: string, max: number): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false }
  const head = text.slice(0, max)
  const lineEnd = head.lastIndexOf('\n')
  return { text: lineEnd > 0 ? head.slice(0, lineEnd) : head, cut: true }
}

/** A file Ask sends as a cited document: the repository's README, the open file, or the open folder's README. */
export interface RepoSource {
  path: string
  role: 'readme' | 'open' | 'folder-readme'
  kind: 'markdown' | 'code'
  text: string
  cut?: boolean
}

const ROLE_TITLE: Record<RepoSource['role'], string> = {
  readme: 'the repository’s README',
  open: 'the file the reader has open',
  'folder-readme': 'the README of the folder the reader has open',
}

interface SourceBlock {
  text: string
  label: string
}

/** Markdown in blocks at its blank lines; code in blocks of REPO_ASK_CODE_LINES lines, each labelled with its lines. */
function sourceBlocks(source: RepoSource): SourceBlock[] {
  if (source.kind === 'markdown')
    return source.text
      .split(/\n\s*\n/)
      .map((block) => block.replace(/^\n+/, '').trimEnd())
      .filter((block) => block.trim())
      .map((text) => ({ text, label: source.path }))
  const lines = source.text.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const blocks: SourceBlock[] = []
  for (let first = 0; first < lines.length; first += REPO_ASK_CODE_LINES) {
    const last = Math.min(first + REPO_ASK_CODE_LINES, lines.length)
    const text = lines.slice(first, last).join('\n')
    if (text.trim()) blocks.push({ text, label: `${source.path}, lines ${first + 1}–${last}` })
  }
  return blocks
}

/** A file as one place a citation can point to: `studyCitation` reads its address and label. */
const placeOf = (repoId: string, path: string, label: string): PageText => ({
  href: repoHref(repoId, path),
  label,
  heading: '',
  chapterIndex: 0,
  printedPage: null,
  blocks: [],
})

/**
 * The cited documents a question about a repository sends, as a `BookContext`, so citations map as they do for a
 * book: each block of a source links to its file, labelled with its path and, for code, its lines. A source with no
 * text sends no document, as Claude's API refuses an empty one.
 */
export function repoContext(repoId: string, sources: readonly RepoSource[]): BookContext {
  const documents: Anthropic.Beta.BetaRequestDocumentBlock[] = []
  const table: BookContext['table'] = []
  let chars = 0
  for (const source of sources) {
    const blocks = sourceBlocks(source)
    if (!blocks.length) continue
    const cut = source.cut ? ` (only its first ${REPO_ASK_FILE_CHARS.toLocaleString('en-US')} characters)` : ''
    documents.push({
      type: 'document',
      source: { type: 'content', content: blocks.map((b) => ({ type: 'text', text: b.text })) },
      title: `${source.path}, ${ROLE_TITLE[source.role]}${cut}`,
      citations: { enabled: true },
    })
    table.push(blocks.map((b) => ({ page: placeOf(repoId, source.path, b.label), pageIndex: 0, text: b.text })))
    chars += blocks.reduce((n, b) => n + b.text.length, 0)
  }
  return { documents, table, chars, estimatedTokens: Math.ceil(chars / CHARS_PER_TOKEN) }
}

export interface RepoAskMessagesInput {
  context: BookContext
  repo: { owner: string; name: string; commit: string }
  /** The tree, as `treeListing` gives it. */
  tree: string
  /** What the reader has open, as a phrase: "the folder src" or "the repository’s root". */
  open: string
  question: string
  quote: string | null
  history: readonly AskTurn[]
}

/**
 * The messages for a question about a repository: the cited documents and, as plain text, which repository at which
 * commit and its tree, which isn't cited; then the history; then what the reader has open, the passage and the question.
 */
export function repoAskMessages(input: RepoAskMessagesInput): Anthropic.Beta.BetaMessageParam[] {
  const { owner, name, commit } = input.repo
  const about = `The repository is ${owner}/${name}, at commit ${commit}. Its files and folders, one path per line, folders ending in /:\n<tree>\n${input.tree}\n</tree>`
  const parts = [`The reader has ${input.open} open.`]
  if (input.quote)
    parts.push(`They selected this passage and are asking about it:\n<passage>\n${input.quote}\n</passage>`)
  parts.push(`Their question:\n${input.question}`)
  return [
    { role: 'user', content: [...input.context.documents, { type: 'text', text: about }] },
    ...input.history.map((t) => ({ role: t.role, content: t.text })),
    { role: 'user', content: parts.join('\n\n') },
  ]
}

/** Why a file can't be sent, from its tree entry or its bytes. */
type Unsent = 'over 1 MB' | 'a picture' | 'a symbolic link' | 'a submodule' | 'not text'

/** A file read for Ask: its text, cut, or why it can't be sent. */
export type FileRead =
  | { ok: true; text: string; kind: 'markdown' | 'code'; cut: boolean }
  | { ok: false; unsent: Unsent | 'not found at this commit' }
  | { ok: false; limited: Date }
  | GitHubFailure

const UNSENT_ENTRY = {
  'too-large': 'over 1 MB',
  picture: 'a picture',
  link: 'a symbolic link',
  submodule: 'a submodule',
} as const

/**
 * Reads one file of the repository at its pinned commit for Ask, cut at `max` characters. A fetch from GitHub takes
 * one of the reader's repository views first; a file that can't be text takes none.
 */
export async function readRepoFile(
  row: RepoRow,
  userId: number,
  entry: TreeEntry,
  max: number,
  options: GitHubOptions,
): Promise<FileRead> {
  const kind = classifyEntry(entry)
  if (kind.kind !== 'fetch') return { ok: false, unsent: UNSENT_ENTRY[kind.kind] }
  const limited = await takeView(userId)
  if (limited) return { ok: false, limited }
  const raw = await getRaw(row.owner, row.name, row.commitSha, entry.path, VIEW_MAX_BYTES, options)
  if (!raw.ok) {
    if (raw.problem === 'not-found') return { ok: false, unsent: 'not found at this commit' }
    if (raw.problem === 'too-large') return { ok: false, unsent: 'over 1 MB' }
    return raw
  }
  const content = classifyContent(raw.value, nameOf(entry.path))
  if (content.kind !== 'markdown' && content.kind !== 'code') return { ok: false, unsent: 'not text' }
  return { ok: true, kind: content.kind, ...cutSource(content.text, max) }
}

/** The tree entry of a folder's README, if it has one. */
function readmeEntry(tree: RepoTree, folder: string): TreeEntry | null {
  const readme = readmeOf(childrenOf(tree, folder) ?? [])
  return (readme && tree.byPath.get(readme.path)) ?? null
}

/** What a question about a repository is asked with, read from GitHub at the pinned commit. */
export type RepoAskLoad =
  | { ok: true; tree: RepoTree; listing: string; sources: RepoSource[]; open: string }
  | { ok: false; problem: 'limited'; retryAt: Date }
  | { ok: false; problem: 'missing' }
  | { ok: false; problem: 'gone' }
  | GitHubFailure

/** Whether a failed step ends the question: a refused view, or GitHub busy or unavailable. */
const isStop = (read: FileRead): read is Extract<FileRead, { limited: Date }> | GitHubFailure =>
  !read.ok && !('unsent' in read)

const stopOf = (read: Extract<FileRead, { limited: Date }> | GitHubFailure): RepoAskLoad =>
  'limited' in read ? { ok: false, problem: 'limited', retryAt: read.limited } : read

/** Opens the folders needed to resolve `path` in `tree`, returning the entry or a load failure. */
async function resolveOpenEntry(
  key: ReturnType<typeof treeKey>,
  tree: RepoTree,
  path: string | null,
  options: GitHubOptions,
): Promise<{ ok: true; entry: TreeEntry | null } | { ok: false; problem: 'missing' } | GitHubFailure> {
  if (!path) return { ok: true, entry: null }
  const parent = await loadFolder(key, tree, parentOf(path), options)
  if (!parent.ok && parent.problem !== 'missing') return parent
  const entry = tree.byPath.get(path) ?? null
  if (!entry) return { ok: false, problem: 'missing' }
  if (entry.type === 'tree') {
    const folder = await loadFolder(key, tree, path, options)
    if (!folder.ok && folder.problem !== 'missing') return folder
  }
  return { ok: true, entry }
}

interface PlannedSource {
  entry: TreeEntry
  role: RepoSource['role']
  max: number
}

/** Plans which repository files Ask reads and in what order: root README, open file, then open folder's README. */
function planAskSources(
  tree: RepoTree,
  entry: TreeEntry | null,
): { openFile: TreeEntry | null; wanted: PlannedSource[] } {
  const openFile = entry && entry.type !== 'tree' ? entry : null
  const rootReadme = readmeEntry(tree, '')
  const wanted: PlannedSource[] = []
  if (rootReadme && rootReadme.path !== openFile?.path)
    wanted.push({ entry: rootReadme, role: 'readme', max: REPO_ASK_README_CHARS })
  if (openFile)
    wanted.push({ entry: openFile, role: openFile === rootReadme ? 'readme' : 'open', max: REPO_ASK_FILE_CHARS })
  const folderReadme = entry && !openFile ? readmeEntry(tree, entry.path) : null
  if (folderReadme) wanted.push({ entry: folderReadme, role: 'folder-readme', max: REPO_ASK_FILE_CHARS })
  return { openFile, wanted }
}

/**
 * Loads what Ask sends about a repository, all at the row's pinned commit: its tree (one view), the root README (one
 * view) and the open file, or the open folder's README (one view). `path` must be in the tree, or null for the root.
 */
export async function loadRepoAsk(
  row: RepoRow,
  userId: number,
  path: string | null,
  options: GitHubOptions = {},
): Promise<RepoAskLoad> {
  const limited = await takeView(userId)
  if (limited) return { ok: false, problem: 'limited', retryAt: limited }
  const key = treeKey(row)
  const loaded = await loadTree(key, options)
  if (!loaded.ok) return loaded.problem === 'not-found' ? { ok: false, problem: 'gone' } : loaded
  const tree = loaded.value
  const resolved = await resolveOpenEntry(key, tree, path, options)
  if (!resolved.ok) return resolved
  const { entry } = resolved
  const { openFile, wanted } = planAskSources(tree, entry)

  let open = entry ? `the folder ${entry.path}` : 'the repository’s root'
  const sources: RepoSource[] = []
  for (const { entry: file, role, max } of wanted) {
    const read = await readRepoFile(row, userId, file, max, options)
    if (isStop(read)) return stopOf(read)
    if (read.ok) sources.push({ path: file.path, role, kind: read.kind, text: read.text, cut: read.cut })
    if (file === openFile) open = `the file ${file.path}${read.ok ? '' : ` (${read.unsent}, so it isn’t sent)`}`
  }
  return { ok: true, tree, listing: treeListing(tree), sources, open }
}

/**
 * Reads files for Ask's read_file tool, at the row's pinned commit: a path must be a file in the tree, whose folders
 * are opened as needed; each fetch takes a repository view, as `readRepoFile` does.
 */
export function fileReader(row: RepoRow, userId: number, tree: RepoTree, options: GitHubOptions = {}) {
  return async (path: string, maxChars: number): Promise<FileRead | { ok: false; missing: true }> => {
    const folder = await loadFolder(treeKey(row), tree, parentOf(path), options)
    if (!folder.ok && folder.problem !== 'missing') return folder
    const entry = tree.byPath.get(path)
    if (entry?.type !== 'blob') return { ok: false, missing: true }
    return readRepoFile(row, userId, entry, maxChars, options)
  }
}
