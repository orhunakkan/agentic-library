import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { nameMd5, partialMd5 } from '~/shared/koreader/digest'

const md5 = (bytes: Uint8Array | string) => createHash('md5').update(bytes).digest('hex')

describe('partialMd5', () => {
  it('hashes 1 KiB samples at 0, 1 KiB, 4 KiB, 16 KiB and on, as KOReader does', () => {
    const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => i % 251)
    const samples = [0, 1024, 4096, 16_384, 65_536, 262_144].map((offset) => bytes.subarray(offset, offset + 1024))
    const joined = new Uint8Array(samples.reduce((n, sample) => n + sample.length, 0))
    let at = 0
    for (const sample of samples) {
      joined.set(sample, at)
      at += sample.length
    }
    expect(partialMd5(bytes)).toBe(md5(joined))
  })

  it('hashes the whole of a file shorter than 1 KiB', () => {
    const bytes = Uint8Array.from({ length: 700 }, (_, i) => (i * 7) % 256)
    expect(partialMd5(bytes)).toBe(md5(bytes))
  })

  it('hashes nothing for an empty file', () => {
    expect(partialMd5(new Uint8Array())).toBe(md5(''))
  })
})

describe('nameMd5', () => {
  it('hashes the file name’s UTF-8 bytes, extension and all', () => {
    expect(nameMd5('Les Misérables — Tome I.epub')).toBe(md5(Buffer.from('Les Misérables — Tome I.epub', 'utf8')))
  })
})
