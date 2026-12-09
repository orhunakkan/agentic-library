import { parseHtml } from './html.ts'
import { decodePath, dirname, joinPath } from './path.ts'

/** One SMIL `par`: the element it narrates and the stretch of audio that narrates it, paths resolved in the EPUB. */
export interface SmilPar {
  /** `<path>#<id>` of the text element. */
  textSrc: string
  audioSrc: string
  beginMs: number
  endMs: number
}

const FULL_CLOCK = /^(\d+):([0-5]\d):([0-5]\d(?:\.\d+)?)$/
const PARTIAL_CLOCK = /^([0-5]?\d):([0-5]\d(?:\.\d+)?)$/
const TIMECOUNT = /^(\d+(?:\.\d+)?)(h|min|s|ms)?$/
const UNIT_MS: Record<string, number> = { h: 3_600_000, min: 60_000, s: 1000, ms: 1 }

/**
 * A SMIL clock value in milliseconds, rounded: a full clock (`1:02:03.5`), a partial clock (`02:03.5`) or a timecount
 * in hours, minutes, seconds or milliseconds (`0.5h`, `2min`, `3.5s`, `1500ms`), seconds when it has no unit
 * (`12.3`). Null for anything else.
 */
export function parseClock(value: string): number | null {
  const clock = value.trim()
  const full = FULL_CLOCK.exec(clock)
  if (full) return Math.round(Number(full[1]) * 3_600_000 + Number(full[2]) * 60_000 + Number(full[3]) * 1000)
  const partial = PARTIAL_CLOCK.exec(clock)
  if (partial) return Math.round(Number(partial[1]) * 60_000 + Number(partial[2]) * 1000)
  const count = TIMECOUNT.exec(clock)
  if (count) return Math.round(Number(count[1]) * (UNIT_MS[count[2] ?? 's'] as number))
  return null
}

/** A `src` resolved against the file it is in, its path and its fragment each URL-decoded. */
function resolve(src: string, from: string): string {
  const hash = src.indexOf('#')
  const file = decodePath(hash < 0 ? src : src.slice(0, hash))
  const path = joinPath(dirname(from), file)
  return hash < 0 ? path : `${path}#${decodePath(src.slice(hash + 1))}`
}

/**
 * Every `par` of a SMIL file in document order, nested `seq`s included, with its text and audio paths resolved
 * against the SMIL file at `smilPath`. A missing `clipBegin` is the start of the file, as in SMIL. A `par` with no
 * text or audio source, no `clipEnd`, a time that isn't a clock value, or an end not after its begin is left out.
 * The parser reads attribute names in any case.
 */
export function readSmil(xml: string, smilPath: string): SmilPar[] {
  const pars: SmilPar[] = []
  for (const par of parseHtml(xml).querySelectorAll('par')) {
    const textSrc = par.querySelector('text')?.getAttribute('src')
    const audio = par.querySelector('audio')
    const audioSrc = audio?.getAttribute('src')
    const end = audio?.getAttribute('clipEnd')
    if (!textSrc || !audio || !audioSrc || end === undefined) continue
    const beginMs = parseClock(audio.getAttribute('clipBegin') ?? '0')
    const endMs = parseClock(end)
    if (beginMs === null || endMs === null || endMs <= beginMs) continue
    pars.push({ textSrc: resolve(textSrc, smilPath), audioSrc: resolve(audioSrc, smilPath), beginMs, endMs })
  }
  return pars
}
