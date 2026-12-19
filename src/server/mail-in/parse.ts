import '@tanstack/react-start/server-only'
import { createHash } from 'node:crypto'
import PostalMime, { type Address, type Attachment, type Header } from 'postal-mime'
import { BOOK_FILE_EXTENSIONS } from '../../shared/import/book-files.ts'

/** The most a kept book file may hold: 20 MiB. */
export const MAX_MAIL_FILE_BYTES = 20 * 1024 * 1024
/** The most book files kept from one message; later ones are dropped. */
export const MAX_MAIL_FILES = 5
export const MAX_SUBJECT = 500
export const MAX_SENDER_NAME = 200
export const MAX_SENDER_ADDRESS = 320
export const MAX_MESSAGE_ID = 998
export const MAX_FILE_NAME = 255

export interface IncomingMail {
  messageId: string
  subject: string
  sender: { name: string; address: string }
  /** Whether the server Folio trusts found that the sender's domain passed DMARC; false when it said nothing. */
  senderVerified: boolean
  /** Set when the message has no book file: its HTML body, or its text body as escaped paragraphs. */
  html: string | null
  files: { name: string; bytes: Uint8Array }[]
}

/** Text on one line, without control characters, cut to `max`. */
const oneLine = (text: string | undefined, max: number) =>
  (text ?? '')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: header text loses its control characters.
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** A text body as HTML: each run of lines between blank lines a paragraph, its line breaks kept. */
function textAsHtml(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('\n')
}

function senderOf(from: Address | undefined): IncomingMail['sender'] {
  const mailbox = from?.group ? from.group[0] : from
  return {
    name: oneLine(mailbox?.name, MAX_SENDER_NAME),
    address: oneLine(mailbox?.address, MAX_SENDER_ADDRESS),
  }
}

/** The attachment's name without any path, cut to 255 characters with its extension kept; null if none is left. */
function fileNameOf(filename: string | null): string | null {
  const base = oneLine(filename?.split(/[\\/]/).pop(), Number.MAX_SAFE_INTEGER)
  if (!base || base === '.' || base === '..') return null
  if (base.length <= MAX_FILE_NAME) return base
  const extension = BOOK_FILE_EXTENSIONS.find((ext) => base.toLowerCase().endsWith(ext)) ?? ''
  return base.slice(0, MAX_FILE_NAME - extension.length) + base.slice(base.length - extension.length)
}

const isBookFile = (name: string) => BOOK_FILE_EXTENSIONS.some((ext) => name.toLowerCase().endsWith(ext))

function bytesOf(content: Attachment['content']): Uint8Array {
  if (typeof content === 'string') return new TextEncoder().encode(content)
  return content instanceof Uint8Array ? content : new Uint8Array(content)
}

function bookFiles(attachments: readonly Attachment[]): IncomingMail['files'] {
  const files: IncomingMail['files'] = []
  for (const attachment of attachments) {
    if (files.length >= MAX_MAIL_FILES) break
    const name = fileNameOf(attachment.filename)
    /** A message keeps each name once, as the table does, so its counts and caps hold only what is stored. */
    if (!name || !isBookFile(name) || files.some((file) => file.name === name)) continue
    const bytes = bytesOf(attachment.content)
    if (bytes.length > MAX_MAIL_FILE_BYTES) continue
    files.push({ name, bytes })
  }
  return files
}

/** The Message-ID without its angle brackets, or the SHA-256 of the raw message when it has none that fits. */
function messageIdOf(value: string | undefined, raw: Uint8Array): string {
  const id = oneLine(value, Number.MAX_SAFE_INTEGER).replace(/^<|>$/g, '').trim()
  if (id && id.length <= MAX_MESSAGE_ID) return id
  return `sha256:${createHash('sha256').update(raw).digest('hex')}`
}

/** Where the quoted string opening at `start` closes, past any escaped character; -1 if it never does. */
function closingQuote(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '"') return i
  }
  return -1
}

/** Where the (possibly nested) comment opening at `start` closes, past any escaped character; -1 if it never does. */
function closingComment(text: string, start: number): number {
  let depth = 1
  for (let i = start + 1; i < text.length; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '(') depth++
    else if (text[i] === ')' && --depth === 0) return i
  }
  return -1
}

/**
 * An Authentication-Results value as its `;`-separated parts, each a list of words and `=` signs. Comments go, nested
 * ones too; a quoted string stays whole inside its word, so a `;`, `(` or `=` in it splits nothing. Null for an
 * unclosed quote or comment.
 */
function resultParts(value: string): string[][] | null {
  const parts: string[][] = [[]]
  let word = ''
  const flush = () => {
    if (word) parts[parts.length - 1]?.push(word)
    word = ''
  }
  for (let i = 0; i < value.length; i++) {
    const char = value[i] ?? ''
    if (char === '"') {
      const end = closingQuote(value, i)
      if (end < 0) return null
      word += value.slice(i, end + 1)
      i = end
    } else if (char === '(') {
      flush()
      const end = closingComment(value, i)
      if (end < 0) return null
      i = end
    } else if (char === ';') {
      flush()
      parts.push([])
    } else if (char === '=') {
      flush()
      parts[parts.length - 1]?.push('=')
    } else if (/\s/.test(char)) {
      flush()
    } else {
      word += char
    }
  }
  flush()
  return parts
}

/** A part's `name=value` pairs, in order; null when anything in it isn't one. */
function pairsOf(words: readonly string[]): [string, string][] | null {
  const pairs: [string, string][] = []
  for (let i = 0; i < words.length; i += 3) {
    const [name, equals, value] = [words[i], words[i + 1], words[i + 2]]
    if (!name || name === '=' || equals !== '=' || !value || value === '=') return null
    pairs.push([name.toLowerCase(), value])
  }
  return pairs
}

const METHOD = /^([a-z0-9_-]+)(?:\/\d+)?$/
/** What may follow a result (RFC 8601): a reason, and properties named `ptype.property`. */
const AFTER_RESULT = /^(?:reason|[a-z0-9_-]+\.[a-z0-9_.-]+)$/

/**
 * Whether the message's first Authentication-Results header (RFC 8601) comes from `authservId` and says the sender
 * passed DMARC. The receiving server prepends its own, so only the first is its; any below it came with the message
 * and could say anything. Each part names its method first, so only a part that starts `dmarc=` is a DMARC result:
 * every one must be `pass`, there must be one, and one that isn't well formed fails the check.
 */
function passedDmarc(headers: readonly Header[], authservId: string | null): boolean {
  const first = headers.find((header) => header.key === 'authentication-results')
  if (!first || !authservId) return false
  const parts = resultParts(first.value)
  const [server, ...results] = parts ?? []
  const [name, version, ...rest] = server ?? []
  if (name?.toLowerCase() !== authservId || rest.length || (version !== undefined && !/^\d+$/.test(version)))
    return false
  let passed = false
  for (const words of results) {
    const method = METHOD.exec(words[0]?.toLowerCase() ?? '')?.[1]
    if (method !== 'dmarc') continue
    const pairs = pairsOf(words)
    if (pairs?.[0]?.[1].toLowerCase() !== 'pass') return false
    if (!pairs.slice(1).every(([name]) => AFTER_RESULT.test(name))) return false
    passed = true
  }
  return passed
}

/**
 * Reads a raw RFC 5322 message sent to a reader's Folio address. A message with a book file keeps only its files, as
 * Send to Kindle does; otherwise its body is kept as a newsletter. Null when it can't be parsed, or has neither. The
 * sender is verified only by `authservId`'s Authentication-Results; with none trusted, never.
 */
export async function readMessage(raw: Uint8Array, authservId: string | null = null): Promise<IncomingMail | null> {
  let email: Awaited<ReturnType<typeof PostalMime.parse>>
  try {
    email = await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer' })
  } catch {
    return null
  }
  if (!email.headerLines.length) return null
  const files = bookFiles(email.attachments)
  const body = files.length ? '' : email.html?.trim() || textAsHtml(email.text ?? '')
  const html = body.replaceAll('\u0000', '') || null
  if (!files.length && !html) return null
  return {
    messageId: messageIdOf(email.messageId, raw),
    subject: oneLine(email.subject, MAX_SUBJECT),
    sender: senderOf(email.from),
    senderVerified: passedDmarc(email.headers, authservId),
    html,
    files,
  }
}
