interface Word {
  text: string
  /** Where the word starts in what was heard. */
  at: number
}

/** The words of `text`, case folded, by the language's own rules, or at spaces for a tag the browser doesn't know. */
function wordsOf(text: string, lang: string): Word[] {
  const words: Word[] = []
  try {
    for (const { segment, index, isWordLike } of new Intl.Segmenter(lang, { granularity: 'word' }).segment(text))
      if (isWordLike) words.push({ text: segment.toLocaleLowerCase(lang), at: index })
  } catch {
    for (const { 0: word, index } of text.matchAll(/\S+/g)) words.push({ text: word.toLowerCase(), at: index })
  }
  return words
}

/** Two words side by side, as one key. */
const pair = (a: Word, b: Word) => `${a.text}\u0000${b.text}`

/**
 * What the reader said, out of what the microphone `heard` while Folio was saying `said`, or null when it heard only
 * Folio. A heard word is Folio's when it and a neighbour stand side by side in `said`. The first run of two or more
 * words that aren't is the reader's, and so is everything heard from there on. One stray word, such as a name misheard,
 * is never taken for the reader.
 */
export function readerSpeech(heard: string, said: string, lang: string): string | null {
  const words = wordsOf(heard, lang)
  const saidWords = wordsOf(said, lang)
  const pairs = new Set(saidWords.slice(1).map((word, i) => pair(saidWords[i] as Word, word)))
  const echo = (i: number) => {
    const word = words[i] as Word
    const before = words[i - 1]
    const after = words[i + 1]
    return (
      (before !== undefined && pairs.has(pair(before, word))) || (after !== undefined && pairs.has(pair(word, after)))
    )
  }
  for (let i = 0; i + 1 < words.length; i++) {
    if (!echo(i) && !echo(i + 1)) return heard.slice((words[i] as Word).at).trim()
  }
  return null
}
