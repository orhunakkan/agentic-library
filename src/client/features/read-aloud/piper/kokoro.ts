import { isObject } from '~/shared/lib/json-shape'

/**
 * Pure Kokoro-82M phoneme post-processing, chunking, tokenisation, vocab/style parsing and style selection.
 *
 * `kokoroPhonemes` ports the post-processing rules from kokoro.js's `src/phonemize.js`
 * (https://github.com/hexgrad/kokoro, commit dfb907a02bba8152ca444717ca5d78747ccb4bec, Apache-2.0).
 */

const STYLE_DIM = 256
const MAX_STYLE_ROW = 509
const MIN_STYLE_BYTES = (MAX_STYLE_ROW + 1) * STYLE_DIM * 4
/** Maximum phoneme characters per part so `kokoroIds` (with two `$` boundary tokens) has at most 510 ids. */
const MAX_PART_PHONEMES = 508

/** Kokoro's phoneme clean-up after espeak-ng, ported from kokoro.js's phonemize.js (Apache-2.0). */
export function kokoroPhonemes(ipa: string, accent: 'us' | 'gb'): string {
  let processed = ipa
    .replace(/\([^)]+\)/g, '')
    .replace(/kəkˈoːɹoʊ/g, 'kˈoʊkəɹoʊ')
    .replace(/kəkˈɔːɹəʊ/g, 'kˈəʊkəɹəʊ')
    .replace(/ʲ/g, 'j')
    .replace(/r/g, 'ɹ')
    .replace(/x/g, 'k')
    .replace(/ɬ/g, 'l')
    .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
    .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, 'z')
  if (accent === 'us') processed = processed.replace(/(?<=nˈaɪn)ti(?!ː)/g, 'di')
  return processed.trim()
}

const charCount = (text: string): number => [...text].length

function sliceOversized(token: string): string[] {
  const chars = [...token]
  const out: string[] = []
  for (let i = 0; i < chars.length; i += MAX_PART_PHONEMES) out.push(chars.slice(i, i + MAX_PART_PHONEMES).join(''))
  return out
}

function pack(items: readonly string[], overflow: (item: string) => string[]): string[] {
  const parts: string[] = []
  let current = ''
  let currentLen = 0
  for (const item of items) {
    const itemLen = charCount(item)
    if (itemLen > MAX_PART_PHONEMES) {
      if (current) {
        parts.push(current)
        current = ''
        currentLen = 0
      }
      parts.push(...overflow(item))
      continue
    }
    const nextLen = current ? currentLen + 1 + itemLen : itemLen
    if (nextLen <= MAX_PART_PHONEMES) {
      current = current ? `${current} ${item}` : item
      currentLen = nextLen
    } else {
      parts.push(current)
      current = item
      currentLen = itemLen
    }
  }
  if (current) parts.push(current)
  return parts
}

const splitAtSpaces = (sentence: string): string[] => pack(sentence.split(/\s+/).filter(Boolean), sliceOversized)

/** Splits at sentence ends, then at spaces, so each part has at most 510 ids. */
export function kokoroParts(phonemes: string): string[] {
  const trimmed = phonemes.trim()
  if (!trimmed) return []
  if (charCount(trimmed) <= MAX_PART_PHONEMES) return [trimmed]
  const sentences = trimmed
    .split(/(?<=[.!?…])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
  return pack(sentences, splitAtSpaces)
}

/** `$` (0), each character in the tokenizer's `model.vocab` (others dropped), `$`. */
export function kokoroIds(phonemes: string, vocab: Record<string, number>): number[] {
  const boundary = Object.hasOwn(vocab, '$') && typeof vocab.$ === 'number' ? vocab.$ : 0
  const ids = [boundary]
  for (const ch of phonemes) {
    if (Object.hasOwn(vocab, ch)) {
      const id = vocab[ch]
      if (typeof id === 'number') ids.push(id)
    }
  }
  ids.push(boundary)
  return ids
}

/** The style row for `tokens` phonemes (the two `$` not counted, at most 509). */
export function styleRow(table: Float32Array, tokens: number): Float32Array {
  const row = Math.min(Math.max(Math.trunc(tokens), 0), MAX_STYLE_ROW)
  const offset = row * STYLE_DIM
  return table.slice(offset, offset + STYLE_DIM)
}

/** Extracts and validates `model.vocab` from parsed `tokenizer.json`, returning null if malformed or empty. */
export function readTokenizerVocab(raw: unknown): Record<string, number> | null {
  if (!isObject(raw) || !isObject(raw.model) || !isObject(raw.model.vocab)) return null
  const entries = Object.entries(raw.model.vocab)
  if (entries.length === 0) return null
  const vocab = Object.create(null) as Record<string, number>
  for (const [token, id] of entries) {
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0) return null
    vocab[token] = id
  }
  return vocab
}

/** Decodes a little-endian float32 style table of at least 510×256 entries, returning null if truncated or misaligned. */
export function readStyleTable(buffer: ArrayBuffer): Float32Array | null {
  if (buffer.byteLength < MIN_STYLE_BYTES || buffer.byteLength % 4 !== 0) return null
  const count = buffer.byteLength / 4
  const view = new DataView(buffer)
  const out = new Float32Array(count)
  for (let i = 0; i < count; i++) out[i] = view.getFloat32(i * 4, true)
  return out
}
