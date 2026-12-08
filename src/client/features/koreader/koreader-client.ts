import { postBody } from '~/client/lib/post'
import { fileSource, type KoreaderLinkBody, linkBody } from '~/shared/koreader/source'

/** Why a file wasn't linked: not an EPUB or a PDF, one that couldn't be read, or the server didn't take it. */
export type LinkProblem = 'format' | 'unreadable' | 'failed'

/** What a link came to: when the book was linked, or why it wasn't. */
export type LinkAnswer = { ok: true; at: string } | { ok: false; problem: LinkProblem }

const bookPath = (bookId: string) => `/account/books/${encodeURIComponent(bookId)}/koreader`

/** Links one of the reader's books to the file it was imported from, so KOReader's progress sync finds it. */
export async function sendLink(bookId: string, body: KoreaderLinkBody): Promise<LinkAnswer> {
  const answer = await postBody(bookPath(bookId), JSON.stringify(body), 'application/json')
  if (!answer?.ok || answer.data.linked !== true || typeof answer.data.at !== 'string')
    return { ok: false, problem: 'failed' }
  return { ok: true, at: answer.data.at }
}

/**
 * Links a book imported before files were fingerprinted, from the EPUB or PDF the reader chooses again: both
 * fingerprints, and an EPUB's spine map made from a fresh read of the file with its chapter titles (the server keeps
 * the map only if they match the book's), or a PDF's page count. The file is read in the browser and never sent.
 */
export async function linkFile(bookId: string, file: File): Promise<LinkAnswer> {
  let body: KoreaderLinkBody | null
  try {
    body = await readLink(file)
  } catch {
    return { ok: false, problem: 'unreadable' }
  }
  return body ? sendLink(bookId, body) : { ok: false, problem: 'format' }
}

/**
 * The link for a file, or null when it isn't an EPUB or a PDF. The import pipeline and pdf.js are loaded only when a
 * file is chosen.
 */
async function readLink(file: File): Promise<KoreaderLinkBody | null> {
  const fileName = file.name
  const bytes = new Uint8Array(await file.arrayBuffer())
  const source = fileSource(fileName, bytes)
  if (!source) return null
  if (source.format === 'pdf') {
    const { pdfPageCount } = await import('~/client/features/import/pdf-open')
    return linkBody({ ...source, pdfPages: await pdfPageCount(bytes) }, [])
  }
  const { openBook, saveableChapters } = await import('~/shared/import/draft')
  const draft = await openBook(fileName, bytes)
  const saved = saveableChapters(draft.chapters)
  return linkBody({ ...source, spine: draft.spine }, saved.ok ? saved.chapters : draft.chapters)
}

/** Forgets the file one of the reader's books is linked to; answers whether the server did. */
export async function unlinkFile(bookId: string): Promise<boolean> {
  const answer = await postBody(bookPath(bookId), JSON.stringify({ unlink: true }), 'application/json')
  return answer?.ok === true
}
