import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_MAIL_FILE_BYTES, MAX_MAIL_FILES, readMessage } from '~/server/mail-in/parse'

const FIXTURES = join(import.meta.dirname, '../../../fixtures/mail')
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIXTURES, name)))

/** A message with one attachment per entry in `files`, each its name and how many bytes it holds. */
function withAttachments(files: readonly { name: string; size: number }[]): Uint8Array {
  const parts = files.map(({ name, size }) =>
    [
      '--mix',
      `Content-Type: application/octet-stream; name="${name}"`,
      `Content-Disposition: attachment; filename="${name}"`,
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.alloc(size, 7).toString('base64').replace(/.{76}/g, '$&\r\n'),
    ].join('\r\n'),
  )
  const head = [
    'From: me@example.com',
    'Subject: Books',
    'Message-ID: <books@example.com>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mix"',
    '',
    '--mix',
    'Content-Type: text/plain',
    '',
    'Some books.',
  ].join('\r\n')
  return new TextEncoder().encode(`${head}\r\n${parts.join('\r\n')}\r\n--mix--\r\n`)
}

describe('readMessage', () => {
  it('keeps an HTML newsletter’s body, subject, sender and Message-ID without its angle brackets', async () => {
    const mail = await readMessage(fixture('newsletter-html.eml'))
    expect(mail).toMatchObject({
      messageId: 'issue-42@weekly.example',
      subject: 'Issue 42: On slow reading',
      sender: { name: 'The Weekly Read', address: 'editor@weekly.example' },
      files: [],
    })
    expect(mail?.html).toContain('<h1>On slow reading</h1>')
    expect(mail?.html).toContain('https://weekly.example/p.png')
  })

  it('turns a text-only message into escaped paragraphs', async () => {
    const mail = await readMessage(fixture('text-only.eml'))
    expect(mail?.html).toBe(
      '<p>First paragraph, with &lt;angle&gt; &amp; ampersand.<br>Still the first.</p>\n<p>Second paragraph.</p>',
    )
    expect(mail?.sender).toEqual({ name: '', address: 'friend@example.org' })
  })

  it('decodes an encoded subject and sender name', async () => {
    const mail = await readMessage(fixture('encoded-headers.eml'))
    expect(mail?.subject).toBe('Café notes — week 1')
    expect(mail?.sender.name).toBe('Élise Müller')
  })

  it('keeps only the book file of a message that has one, without its path', async () => {
    const mail = await readMessage(fixture('epub-attachment.eml'))
    expect(mail?.html).toBeNull()
    expect(mail?.files).toHaveLength(1)
    expect(mail?.files[0]?.name).toBe('The Book.epub')
    expect(new TextDecoder().decode(mail?.files[0]?.bytes)).toBe('PK\u0003\u0004 a tiny stand-in for an EPUB')
  })

  it('drops an attachment the importer doesn’t read, and keeps the body as a newsletter', async () => {
    const mail = await readMessage(fixture('other-attachment.eml'))
    expect(mail?.files).toEqual([])
    expect(mail?.html).toContain('The report is attached.')
  })

  it('drops a book file over 20 MiB', async () => {
    const mail = await readMessage(
      withAttachments([
        { name: 'huge.pdf', size: MAX_MAIL_FILE_BYTES + 1 },
        { name: 'fits.pdf', size: 10 },
      ]),
    )
    expect(mail?.files.map((file) => file.name)).toEqual(['fits.pdf'])
  })

  it('keeps at most five book files', async () => {
    const names = ['1.epub', '2.pdf', '3.md', '4.zip', '5.epub', '6.epub']
    const mail = await readMessage(withAttachments(names.map((name) => ({ name, size: 5 }))))
    expect(MAX_MAIL_FILES).toBe(5)
    expect(mail?.files.map((file) => file.name)).toEqual(names.slice(0, 5))
  })

  it('keeps the first of two files with the same name, as one message keeps a name once', async () => {
    const mail = await readMessage(
      withAttachments([
        { name: 'same.epub', size: 5 },
        { name: 'same.epub', size: 9 },
        { name: 'other.epub', size: 3 },
      ]),
    )
    expect(mail?.files.map((file) => [file.name, file.bytes.length])).toEqual([
      ['same.epub', 5],
      ['other.epub', 3],
    ])
  })

  it('cuts a long file name to 255 characters, keeping its extension', async () => {
    const mail = await readMessage(withAttachments([{ name: `${'a'.repeat(300)}.EPUB`, size: 5 }]))
    const name = mail?.files[0]?.name ?? ''
    expect(name).toHaveLength(255)
    expect(name.endsWith('.EPUB')).toBe(true)
  })

  it('names a message without a Message-ID by the SHA-256 of its bytes', async () => {
    const raw = fixture('no-message-id.eml')
    const mail = await readMessage(raw)
    expect(mail?.messageId).toBe(`sha256:${createHash('sha256').update(raw).digest('hex')}`)
  })

  it('answers null for a message with neither a body nor a book file', async () => {
    const empty = new TextEncoder().encode('From: a@example.com\r\nSubject: Nothing\r\n\r\n   \r\n')
    expect(await readMessage(empty)).toBeNull()
  })

  it('drops NUL characters from the body, which Postgres text can’t hold', async () => {
    const raw = new TextEncoder().encode('From: a@example.com\r\nSubject: Nul\r\n\r\nbefore\u0000after\r\n')
    expect((await readMessage(raw))?.html).toBe('<p>beforeafter</p>')
  })

  it('answers null for bytes with no header, which aren’t a message', async () => {
    expect(await readMessage(new Uint8Array([0, 1, 2, 255]))).toBeNull()
  })
})
