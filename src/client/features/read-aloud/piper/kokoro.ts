/**
 * Pure Kokoro-82M phoneme post-processing, chunking, tokenisation and style selection.
 *
 * `kokoroPhonemes` ports the post-processing rules from kokoro.js's `src/phonemize.js`
 * (https://github.com/hexgrad/kokoro, commit dfb907a02bba8152ca444717ca5d78747ccb4bec, Apache-2.0).
 */

const STYLE_DIM = 256
const MAX_STYLE_ROW = 509
/** Maximum phoneme characters per part so `kokoroIds` (with two `$` boundary tokens) has at most 510 ids. */
const MAX_PART_PHONEMES = 508

/** Kokoro's phoneme clean-up after espeak-ng, ported from kokoro.js's phonemize.js (Apache-2.0). */
export function kokoroPhonemes(ipa: string, accent: 'us' | 'gb'): string {
  let processed = ipa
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

function splitAtSpaces(sentence: string): string[] {
  const words = sentence.split(/\s+/).filter(Boolean)
  const parts: string[] = []
  let current = ''
  for (const word of words) {
    if (charCount(word) > MAX_PART_PHONEMES) {
      if (current) {
        parts.push(current)
        current = ''
      }
      parts.push(...sliceOversized(word))
      continue
    }
    const next = current ? `${current} ${word}` : word
    if (charCount(next) <= MAX_PART_PHONEMES) current = next
    else {
      if (current) parts.push(current)
      current = word
    }
  }
  if (current) parts.push(current)
  return parts
}

/** Splits at sentence ends, then at spaces, so each part has at most 510 ids. */
export function kokoroParts(phonemes: string): string[] {
  const trimmed = phonemes.trim()
  if (!trimmed) return []
  if (charCount(trimmed) <= MAX_PART_PHONEMES) return [trimmed]
  const sentences = trimmed
    .split(/(?<=[.!?…])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
  const parts: string[] = []
  let current = ''
  for (const sentence of sentences) {
    if (charCount(sentence) > MAX_PART_PHONEMES) {
      if (current) {
        parts.push(current)
        current = ''
      }
      parts.push(...splitAtSpaces(sentence))
      continue
    }
    const next = current ? `${current} ${sentence}` : sentence
    if (charCount(next) <= MAX_PART_PHONEMES) current = next
    else {
      if (current) parts.push(current)
      current = sentence
    }
  }
  if (current) parts.push(current)
  return parts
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
