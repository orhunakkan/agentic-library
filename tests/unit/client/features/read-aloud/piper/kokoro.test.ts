import { describe, expect, it } from 'vitest'
import { kokoroIds, kokoroParts, kokoroPhonemes, styleRow } from '~/client/features/read-aloud/piper/kokoro'

describe('kokoroPhonemes', () => {
  it('fixes the pronunciation of "kokoro" in US and GB English', () => {
    expect(kokoroPhonemes('kəkˈoːɹoʊ', 'us')).toBe('kˈoʊkəɹoʊ')
    expect(kokoroPhonemes('kəkˈɔːɹəʊ', 'gb')).toBe('kˈəʊkəɹəʊ')
  })

  it('applies the four IPA symbol swaps', () => {
    expect(kokoroPhonemes('pʲ r x ɬ', 'us')).toBe('pj ɹ k l')
  })

  it('inserts a space before "hundred" when glued to a preceding letter, r or length mark', () => {
    expect(kokoroPhonemes('tˈuːhˈʌndɹɪd', 'us')).toBe('tˈuː hˈʌndɹɪd')
    expect(kokoroPhonemes('fˈɔːɹhˈʌndɹɪd', 'us')).toBe('fˈɔːɹ hˈʌndɹɪd')
    expect(kokoroPhonemes('fˈaɪvhˈʌndɹɪd', 'gb')).toBe('fˈaɪv hˈʌndɹɪd')
    expect(kokoroPhonemes('wˈʌn hˈʌndɹɪd', 'us')).toBe('wˈʌn hˈʌndɹɪd')
  })

  it('attaches a stray space before a trailing z at punctuation, space or end of string', () => {
    expect(kokoroPhonemes('dˈɒɡ z.', 'gb')).toBe('dˈɒɡz.')
    expect(kokoroPhonemes('dˈɒɡ z!', 'gb')).toBe('dˈɒɡz!')
    expect(kokoroPhonemes('dˈɒɡ z', 'us')).toBe('dˈɒɡz')
    expect(kokoroPhonemes('dˈɒɡ z kˈæt', 'us')).toBe('dˈɒɡz kˈæt')
    expect(kokoroPhonemes('ə zˈuː', 'us')).toBe('ə zˈuː')
  })

  it('flaps "ti" to "di" after "nine" in US English only, and never before a length mark', () => {
    expect(kokoroPhonemes('nˈaɪnti', 'us')).toBe('nˈaɪndi')
    expect(kokoroPhonemes('nˈaɪnti', 'gb')).toBe('nˈaɪnti')
    expect(kokoroPhonemes('nˈaɪntiːn', 'us')).toBe('nˈaɪntiːn')
  })

  it('trims leading and trailing whitespace', () => {
    expect(kokoroPhonemes('  həloʊ  ', 'us')).toBe('həloʊ')
  })
})

describe('kokoroParts', () => {
  const fullVocab = Object.fromEntries([...'ab .!?'].map((ch, i) => [ch, i + 1]))

  it('returns nothing for blank input and keeps a short string whole', () => {
    expect(kokoroParts('')).toEqual([])
    expect(kokoroParts('   ')).toEqual([])
    expect(kokoroParts('  həloʊ. wɜːld!  ')).toEqual(['həloʊ. wɜːld!'])
  })

  it('splits at sentence ends first so each part fits within 510 ids', () => {
    const first = `${'a'.repeat(300)}.`
    const second = `${'b'.repeat(300)}!`
    const parts = kokoroParts(`${first} ${second}`)
    expect(parts).toEqual([first, second])
    for (const part of parts) expect(kokoroIds(part, fullVocab).length).toBeLessThanOrEqual(510)
  })

  it('splits a single long sentence at spaces so each part fits within 510 ids', () => {
    const words = Array.from({ length: 100 }, () => 'aaaaaa').join(' ')
    const parts = kokoroParts(words)
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.join(' ')).toBe(words)
    for (const part of parts) expect(kokoroIds(part, fullVocab).length).toBeLessThanOrEqual(510)
  })

  it('hard-splits an unspaced run longer than the cap so no part exceeds 510 ids', () => {
    const run = 'a'.repeat(1100)
    const parts = kokoroParts(run)
    expect(parts.join('')).toBe(run)
    for (const part of parts) expect(kokoroIds(part, fullVocab).length).toBeLessThanOrEqual(510)
  })
})

describe('kokoroIds', () => {
  const vocab: Record<string, number> = { $: 0, ' ': 16, h: 50, ə: 83, l: 54, o: 57 }

  it('wraps mapped characters in $ (0) at both ends and drops characters missing from the vocab', () => {
    expect(kokoroIds('həlo', vocab)).toEqual([0, 50, 83, 54, 57, 0])
    expect(kokoroIds('h★ə?l', vocab)).toEqual([0, 50, 83, 54, 0])
    expect(kokoroIds('', vocab)).toEqual([0, 0])
  })
})

describe('styleRow', () => {
  const table = new Float32Array(510 * 256)
  for (let row = 0; row < 510; row++) table[row * 256] = row + 0.5

  it('picks the 256-float row at tokens * 256, clamped to 0..509', () => {
    const row0 = styleRow(table, 0)
    expect(row0).toHaveLength(256)
    expect(row0[0]).toBe(0.5)

    const row42 = styleRow(table, 42)
    expect(row42).toHaveLength(256)
    expect(row42[0]).toBe(42.5)

    expect(styleRow(table, -5)[0]).toBe(0.5)
    expect(styleRow(table, 509)[0]).toBe(509.5)
    expect(styleRow(table, 999)[0]).toBe(509.5)
  })
})
