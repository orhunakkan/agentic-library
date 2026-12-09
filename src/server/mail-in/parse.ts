import '@tanstack/react-start/server-only'
import { createHash } from 'node:crypto'
import PostalMime, { type Address, type Attachment } from 'postal-mime'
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

/**
 * Reads a raw RFC 5322 message sent to a reader's Folio address. A message with a book file keeps only its files, as
 * Send to Kindle does; otherwise its body is kept as a newsletter. Null when it can't be parsed, or has neither.
 */
export async function readMessage(raw: Uint8Array): Promise<IncomingMail | null> {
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
    html,
    files,
  }
}
