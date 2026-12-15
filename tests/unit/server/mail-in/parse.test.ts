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
    const names = ['1.epub', '2.pdf', '3.mobi', '4.azw3', '5.azw', '6.epub']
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

describe('the sender’s DMARC result', () => {
  const TRUSTED = 'mx.cloudflare.net'
  /** The newsletter fixture with these header lines put at its top, as the receiving server prepends them. */
  const withHeaders = (...lines: string[]) =>
    new Uint8Array([
      ...new TextEncoder().encode(lines.map((line) => `${line}\r\n`).join('')),
      ...fixture('newsletter-html.eml'),
    ])
  const verified = async (raw: Uint8Array, trusted: string | null = TRUSTED) =>
    (await readMessage(raw, trusted))?.senderVerified

  it('is verified when the first Authentication-Results, from the trusted server, says dmarc=pass', async () => {
    expect(await verified(withHeaders(`Authentication-Results: ${TRUSTED}; spf=pass; dkim=pass; dmarc=pass`))).toBe(
      true,
    )
    expect(
      await verified(
        withHeaders(
          'Authentication-Results: MX.Cloudflare.NET 1;',
          '  spf=pass smtp.mailfrom=weekly.example; dkim=pass header.d=weekly.example;',
          '  DMARC=Pass (p=REJECT) header.from=weekly.example',
        ),
      ),
    ).toBe(true)
  })

  it('isn’t verified when DMARC failed, had no policy, or is missing, or with no message at all', async () => {
    for (const result of ['dmarc=fail', 'dmarc=none', 'dmarc=temperror', 'spf=pass; dkim=pass', 'dmarc=passed'])
      expect(await verified(withHeaders(`Authentication-Results: ${TRUSTED}; ${result}`))).toBe(false)
    expect(await verified(fixture('newsletter-html.eml'))).toBe(false)
  })

  it('trusts only the first Authentication-Results, and only from the server Folio is told to trust', async () => {
    expect(await verified(withHeaders('Authentication-Results: mx.attacker.example; dmarc=pass'))).toBe(false)
    expect(await verified(withHeaders(`Authentication-Results: ${TRUSTED}.attacker.example; dmarc=pass`))).toBe(false)
    expect(
      await verified(
        withHeaders(`Authentication-Results: ${TRUSTED}; dmarc=fail`, `Authentication-Results: ${TRUSTED}; dmarc=pass`),
      ),
    ).toBe(false)
    expect(
      await verified(
        withHeaders(
          'Received: from relay.example',
          `Authentication-Results: ${TRUSTED}; dmarc=pass (spoofed) dmarc=fail`,
        ),
      ),
    ).toBe(false)
    expect(await verified(withHeaders(`Authentication-Results: ${TRUSTED}; dmarc=pass`), null)).toBe(false)
    expect(await verified(withHeaders(`Authentication-Results: ${TRUSTED} x; dmarc=pass`))).toBe(false)
    expect(await verified(withHeaders(`Authentication-Results: ${TRUSTED} 1 2; dmarc=pass`))).toBe(false)
  })

  it('isn’t fooled by a comment, a quoted value or another method’s value that says dmarc=pass', async () => {
    for (const result of [
      'spf=fail (dmarc=pass)',
      'dkim=fail header.b=dmarc=pass',
      'x-dmarc=pass',
      'spf=pass smtp.mailfrom="x dmarc=pass"@evil.example',
      'spf=pass smtp.mailfrom="x dmarc=pass ("@e.example; dmarc=fail header.from=e.example; iprev=pass smtp.remote-ip="1)"',
      'spf=pass smtp.mailfrom="x;dmarc=pass"@evil.example',
      'dmarc=pass (unclosed',
      'dmarc=pass header.from="unclosed',
      'dmarc=pass spoofed',
    ])
      expect(await verified(withHeaders(`Authentication-Results: ${TRUSTED}; ${result}`)), result).toBe(false)
  })

  it('reads a DMARC result with a version, a reason, comments and quoted properties', async () => {
    for (const result of [
      'dmarc/1=pass header.from=weekly.example',
      'dmarc=pass reason="aligned (p=reject)" header.from=weekly.example',
      'dmarc = pass (p=REJECT sp=REJECT dis=NONE) header.from="weekly.example" policy.dmarc=reject',
      'spf=pass smtp.mailfrom="a;b"@weekly.example; dmarc=pass header.from=weekly.example',
    ])
      expect(await verified(withHeaders(`Authentication-Results: ${TRUSTED}; ${result}`)), result).toBe(true)
  })
})
