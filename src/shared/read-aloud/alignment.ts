import type { SpokenWord } from './cloud.ts'

export interface Alignment {
  characters: string[]
  starts: number[]
  ends: number[]
}

export interface SayMap {
  say: string
  offsets: number[]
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
 * What an utterance from `start` says for a gap: its `say`, set off by spaces unless it is `inWord`, when the gap starts
 * in the utterance, and nothing for a marker or the rest of a formula begun before it. `utterances` and `sayMap` both say gaps this way,
 * so the text a voice is sent is the text its timings are mapped back onto.
 */
export function gapSaid(gap: SayGap, start: number): string {
  if (!gap.say || gap.start < start) return ''
  return gap.inWord ? gap.say : ` ${gap.say} `
}

/**
 * The text an utterance says, each character mapped to its place in the page. A gap that starts in the span is said
 * as its `say`, whose characters map to the gap, the last one to the gap's end; the rest of a gap is left out.
 */
export function sayMap(pageText: string, start: number, end: number, gaps: readonly SayGap[] = []): SayMap {
  let say = ''
  const offsets: number[] = []
  let space = -1
  const add = (character: string, offset: number) => {
    if (SPACE.test(character)) {
      if (say && space < 0) space = offset
      return
    }
    if (space >= 0) {
      say += ' '
      offsets.push(space)
      space = -1
    }
    say += character
    offsets.push(offset)
  }
  for (let i = start; i < end; i++) {
    const gap = gaps.find((g) => g.start <= i && i < g.end)
    if (!gap) {
      add(pageText[i] ?? '', i)
      continue
    }
    const said = gapSaid(gap, start)
    const last = said.trimEnd().length - 1
    for (let k = 0; k < said.length; k++) add(said[k] ?? '', k >= last ? gap.end - 1 : gap.start)
    i = gap.end - 1
  }
  return { say, offsets }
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
    const end = map.offsets[last]
    if (start === undefined || end === undefined) continue
    words.push({
      start,
      end: end + 1,
      t0: ms(alignment.starts[entryOfChar[first] ?? 0]),
      t1: ms(alignment.ends[entryOfChar[last] ?? 0]),
    })
  }
  return words
}
