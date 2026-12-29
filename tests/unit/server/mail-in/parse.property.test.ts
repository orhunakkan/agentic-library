import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  type IncomingMail,
  MAX_FILE_NAME,
  MAX_MAIL_FILE_BYTES,
  MAX_MAIL_FILES,
  MAX_MESSAGE_ID,
  MAX_SENDER_ADDRESS,
  MAX_SENDER_NAME,
  MAX_SUBJECT,
  readMessage,
} from '~/server/mail-in/parse'
import { BOOK_FILE_EXTENSIONS } from '~/shared/import/book-files'
import { assertProperty } from '../../../support/shared/arbitraries'

// biome-ignore lint/suspicious/noControlCharactersInRegex: asserts headers were stripped of ASCII control characters.
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/

const TRUSTED_SERVERS = ['mx.cloudflare.net', 'mail.folio.example', null] as const

function assertWellTypedMail(mail: IncomingMail | null, authservId: string | null): void {
  if (mail === null) return

  expect(typeof mail.messageId).toBe('string')
  expect(mail.messageId.length).toBeGreaterThan(0)
  expect(mail.messageId.length).toBeLessThanOrEqual(MAX_MESSAGE_ID)

  expect(typeof mail.subject).toBe('string')
  expect(mail.subject.length).toBeLessThanOrEqual(MAX_SUBJECT)
  expect(CONTROL_CHARS.test(mail.subject)).toBe(false)

  expect(typeof mail.sender.name).toBe('string')
  expect(mail.sender.name.length).toBeLessThanOrEqual(MAX_SENDER_NAME)
  expect(CONTROL_CHARS.test(mail.sender.name)).toBe(false)

  expect(typeof mail.sender.address).toBe('string')
  expect(mail.sender.address.length).toBeLessThanOrEqual(MAX_SENDER_ADDRESS)
  expect(CONTROL_CHARS.test(mail.sender.address)).toBe(false)

  expect(typeof mail.senderVerified).toBe('boolean')
  if (authservId === null) expect(mail.senderVerified).toBe(false)

  expect(Array.isArray(mail.files)).toBe(true)
  expect(mail.files.length).toBeLessThanOrEqual(MAX_MAIL_FILES)

  const seenNames = new Set<string>()
  for (const file of mail.files) {
    expect(typeof file.name).toBe('string')
    expect(file.name.length).toBeGreaterThan(0)
    expect(file.name.length).toBeLessThanOrEqual(MAX_FILE_NAME)
    expect(file.name.includes('/')).toBe(false)
    expect(file.name.includes('\\')).toBe(false)
    expect(seenNames.has(file.name)).toBe(false)
    seenNames.add(file.name)
    expect(file.bytes).toBeInstanceOf(Uint8Array)
    expect(file.bytes.length).toBeLessThanOrEqual(MAX_MAIL_FILE_BYTES)
  }

  if (mail.files.length > 0) {
    expect(mail.html).toBeNull()
  } else {
    expect(typeof mail.html).toBe('string')
    expect((mail.html as string).length).toBeGreaterThan(0)
    expect((mail.html as string).includes('\u0000')).toBe(false)
  }
}

const boundaryTokenArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-_=()";\\/\r\n '),
  minLength: 0,
  maxLength: 32,
})

const headerLineArb: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 80 }).map((text) => `Subject: ${text}`),
  fc.string({ maxLength: 80 }).map((text) => `From: ${text}`),
  fc.string({ maxLength: 80 }).map((text) => `Message-ID: ${text}`),
  fc.string({ maxLength: 100 }).map((text) => `Authentication-Results: ${text}`),
  boundaryTokenArb.map((boundary) => `Content-Type: multipart/mixed; boundary="${boundary}"`),
  fc.string({ maxLength: 60 }).map((text) => `Content-Transfer-Encoding: ${text}`),
  fc.string({ maxLength: 80 }),
)

const malformedMimeArb: fc.Arbitrary<Uint8Array> = fc
  .record({
    headers: fc.array(headerLineArb, { minLength: 0, maxLength: 12 }),
    boundary: boundaryTokenArb,
    filename: fc.string({ maxLength: 64 }),
    bodyChunks: fc.array(fc.string({ maxLength: 120 }), { minLength: 0, maxLength: 6 }),
    separator: fc.constantFrom('\r\n', '\n', '\r'),
  })
  .map(({ headers, boundary, filename, bodyChunks, separator }) => {
    const parts = [
      ...headers,
      '',
      `--${boundary}`,
      `Content-Disposition: attachment; filename="${filename}"`,
      '',
      ...bodyChunks,
      `--${boundary}--`,
    ].join(separator)
    return new TextEncoder().encode(parts)
  })

const localPartArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789._-'),
  minLength: 1,
  maxLength: 16,
})

const domainLabelArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'),
  minLength: 1,
  maxLength: 12,
})

const validEmailAddressArb: fc.Arbitrary<string> = fc
  .tuple(localPartArb, domainLabelArb, fc.constantFrom('example.com', 'example.org', 'folio.test'))
  .map(([local, sub, tld]) => `${local}@${sub}.${tld}`)

const validSubjectWordArb: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_,.!'),
  minLength: 1,
  maxLength: 14,
})

const validSubjectArb: fc.Arbitrary<string> = fc
  .array(validSubjectWordArb, { minLength: 1, maxLength: 6 })
  .map((words) => words.join('  '))

const validMessageIdArb: fc.Arbitrary<string> = fc
  .tuple(domainLabelArb, domainLabelArb)
  .map(([left, right]) => `${left}.${right}@mx.folio.localhost`)

const validAttachmentArb = fc.record({
  stem: fc.string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789_-'), minLength: 1, maxLength: 12 }),
  extension: fc.constantFrom(...BOOK_FILE_EXTENSIONS),
  payload: fc.uint8Array({ minLength: 1, maxLength: 128 }),
})

const validBodyArb = fc.record({
  kind: fc.constantFrom<'text' | 'html'>('text', 'html'),
  words: fc.array(validSubjectWordArb, { minLength: 1, maxLength: 12 }),
})

const validMailScenarioArb = fc.record({
  senderAddress: validEmailAddressArb,
  subject: validSubjectArb,
  messageId: validMessageIdArb,
  mode: fc.oneof(
    validBodyArb.map((body) => ({ kind: 'body' as const, body })),
    fc
      .array(validAttachmentArb, { minLength: 1, maxLength: MAX_MAIL_FILES })
      .map((attachments) => ({ kind: 'attachments' as const, attachments })),
  ),
})

function buildValidMime(scenario: {
  senderAddress: string
  subject: string
  messageId: string
  mode:
    | { kind: 'body'; body: { kind: 'text' | 'html'; words: string[] } }
    | { kind: 'attachments'; attachments: { stem: string; extension: string; payload: Uint8Array }[] }
}): { raw: Uint8Array; expectedFiles: { name: string; bytes: Uint8Array }[] } {
  const baseHeaders = [
    'Authentication-Results: mx.folio.localhost; dmarc=pass',
    `From: Reader <${scenario.senderAddress}>`,
    `Subject: ${scenario.subject}`,
    `Message-ID: <${scenario.messageId}>`,
    'MIME-Version: 1.0',
  ]

  if (scenario.mode.kind === 'body') {
    const text = scenario.mode.body.words.join(' ')
    const isHtml = scenario.mode.body.kind === 'html'
    const mime = [
      ...baseHeaders,
      `Content-Type: ${isHtml ? 'text/html' : 'text/plain'}; charset="utf-8"`,
      '',
      isHtml ? `<article><p>${text}</p></article>` : text,
    ].join('\r\n')
    return { raw: new TextEncoder().encode(mime), expectedFiles: [] }
  }

  const boundary = 'folio-prop-boundary-987654321'
  const expectedFiles = scenario.mode.attachments.map((attachment, index) => ({
    name: `${attachment.stem}-${index}${attachment.extension}`,
    bytes: attachment.payload,
  }))
  const parts = expectedFiles.flatMap((file) => [
    `--${boundary}`,
    'Content-Type: application/octet-stream',
    `Content-Disposition: attachment; filename="${file.name}"`,
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(file.bytes).toString('base64'),
  ])
  const mime = [
    ...baseHeaders,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    ...parts,
    `--${boundary}--`,
  ].join('\r\n')
  return { raw: new TextEncoder().encode(mime), expectedFiles }
}

describe('mail-in parser fuzz properties', () => {
  it('parses valid RFC 5322 messages with verified DMARC, sender, normalised subject, and exact body or book files', async () => {
    await assertProperty(
      fc.asyncProperty(validMailScenarioArb, async (scenario) => {
        const { raw, expectedFiles } = buildValidMime(scenario)
        const mail = await readMessage(raw, 'mx.folio.localhost')
        expect(mail).not.toBeNull()
        assertWellTypedMail(mail, 'mx.folio.localhost')

        const parsed = mail as IncomingMail
        expect(parsed.senderVerified).toBe(true)
        expect(parsed.sender.address).toBe(scenario.senderAddress)
        expect(parsed.subject).toBe(scenario.subject.replace(/\s+/g, ' ').trim())
        expect(parsed.messageId).toBe(scenario.messageId)
        expect(parsed.files).toHaveLength(expectedFiles.length)

        if (expectedFiles.length > 0) {
          expect(parsed.html).toBeNull()
          for (let i = 0; i < expectedFiles.length; i++) {
            expect(parsed.files[i]?.name).toBe(expectedFiles[i]?.name)
            expect(Array.from(parsed.files[i]?.bytes ?? [])).toEqual(Array.from(expectedFiles[i]?.bytes ?? []))
          }
        } else {
          expect(typeof parsed.html).toBe('string')
          expect((parsed.html as string).length).toBeGreaterThan(0)
        }
      }),
    )
  })

  it('never throws on arbitrary byte buffers and always returns null or a well-typed IncomingMail', async () => {
    await assertProperty(
      fc.asyncProperty(
        fc.uint8Array({ minLength: 0, maxLength: 2048 }),
        fc.constantFrom(...TRUSTED_SERVERS),
        async (rawBytes, authservId) => {
          const result = await readMessage(rawBytes, authservId)
          assertWellTypedMail(result, authservId)
        },
      ),
    )
  })

  it('never throws on malformed MIME headers, boundaries, and Authentication-Results strings', async () => {
    await assertProperty(
      fc.asyncProperty(malformedMimeArb, fc.constantFrom(...TRUSTED_SERVERS), async (rawMime, authservId) => {
        const result = await readMessage(rawMime, authservId)
        assertWellTypedMail(result, authservId)
      }),
    )
  })

  it('never marks a sender verified when Authentication-Results carries unclosed quotes, unclosed comments or untrusted server ids', async () => {
    const noQuotesOrBackslash = fc
      .string({ maxLength: 60 })
      .filter((text) => !text.includes('"') && !text.includes('\\') && !text.includes('\r') && !text.includes('\n'))
    const noParensOrBackslash = fc
      .string({ maxLength: 60 })
      .filter(
        (text) =>
          !text.includes('(') &&
          !text.includes(')') &&
          !text.includes('\\') &&
          !text.includes('\r') &&
          !text.includes('\n'),
      )

    const adversarialAuthValueArb = fc.oneof(
      noParensOrBackslash.map((prefix) => `mx.cloudflare.net; dmarc=pass (${prefix}`),
      noQuotesOrBackslash.map((prefix) => `mx.cloudflare.net; dmarc=pass header.from="${prefix}`),
      fc
        .string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789.-'), minLength: 1, maxLength: 30 })
        .filter((host) => host.toLowerCase() !== 'mx.cloudflare.net')
        .map((host) => `${host}; dmarc=pass`),
      noParensOrBackslash.map((comment) => `mx.cloudflare.net; spf=pass (${comment} dmarc=pass)`),
    )

    await assertProperty(
      fc.asyncProperty(adversarialAuthValueArb, async (authValue) => {
        const raw = new TextEncoder().encode(
          [
            `Authentication-Results: ${authValue.replaceAll('\r', ' ').replaceAll('\n', ' ')}`,
            'From: sender@example.com',
            'Subject: Newsletter',
            '',
            'Hello reader.',
          ].join('\r\n'),
        )
        const mail = await readMessage(raw, 'mx.cloudflare.net')
        assertWellTypedMail(mail, 'mx.cloudflare.net')
        if (mail) expect(mail.senderVerified).toBe(false)
      }),
    )
  })
})
