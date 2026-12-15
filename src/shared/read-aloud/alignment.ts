import type { SpokenWord } from './cloud.ts'

export interface Alignment {
  characters: string[]
  starts: number[]
  ends: number[]
}

export interface SayMap {
  say: string
  /** Where what each character of `say` stands for starts in the page. */
  offsets: number[]
  /** Where it ends there: the next character, or the end of the gap the character is said for. */
  ends: number[]
}

/**
 * A stretch of page text read aloud as `say` instead: a note's marker or a citation, said as nothing, a formula, or a
 * word the reader replaced.
 */
export interface SayGap {
  start: number
  end: number
  say: string
  /** Said with no space set around it, as a replaced word is, so "Nguyen’s" keeps its ending. */
  inWord?: true
}

const SPACE = /\s/

/**
 * What an utterance from `start` says for a gap: its `say`, set off by spaces unless it is `inWord`, when the gap
 * starts in the utterance, and nothing for a marker or the rest of a formula begun before it. `utterances` and
 * `sayMap` both say gaps this way, so the text a voice is sent is the text its timings are mapped back onto.
 */
export function gapSaid(gap: SayGap, start: number): string {
  if (!gap.say || gap.start < start) return ''
  return gap.inWord ? gap.say : ` ${gap.say} `
}

/**
 * The text an utterance says, each character mapped to its place in the page. A gap that starts in the span is said
 * as its `say`, each of whose characters stands for the whole gap; the rest of a gap is left out.
 */
export function sayMap(pageText: string, start: number, end: number, gaps: readonly SayGap[] = []): SayMap {
  let say = ''
  const offsets: number[] = []
  const ends: number[] = []
  const push = (character: string, from: number, to: number) => {
    say += character
    offsets.push(from)
    ends.push(to)
  }
  let space: { from: number; to: number } | null = null
  const add = (character: string, from: number, to: number) => {
    if (SPACE.test(character)) {
      if (say) space ??= { from, to }
      return
    }
    if (space) push(' ', space.from, space.to)
    space = null
    push(character, from, to)
  }
  for (let i = start; i < end; i++) {
    const gap = gaps.find((g) => g.start <= i && i < g.end)
    if (!gap) {
      add(pageText[i] ?? '', i, i + 1)
      continue
    }
    const said = gapSaid(gap, start)
    for (let k = 0; k < said.length; k++) add(said[k] ?? '', gap.start, gap.end)
    i = gap.end - 1
  }
  return { say, offsets, ends }
}

export function wordsFrom(map: SayMap, alignment: Alignment | null): SpokenWord[] {
  if (!alignment || alignment.characters.join('') !== map.say) return []
  const entryOfChar: number[] = []
  alignment.characters.forEach((c, k) => {
    for (let n = 0; n < c.length; n++) entryOfChar.push(k)
  })
  const ms = (seconds: number | undefined) => Math.max(0, Math.round((seconds ?? 0) * 1000))
  const words: SpokenWord[] = []
  for (const m of map.say.matchAll(/\S+/g)) {
    const first = m.index
    const last = m.index + m[0].length - 1
    const start = map.offsets[first]
    const end = map.ends[last]
    if (start === undefined || end === undefined) continue
    words.push({
      start,
      end,
      t0: ms(alignment.starts[entryOfChar[first] ?? 0]),
      t1: ms(alignment.ends[entryOfChar[last] ?? 0]),
    })
  }
  return words
}
