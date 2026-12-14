import type { AnyRouter } from '@tanstack/react-router'
import { pageTitle, visibleText } from './i18n'

/** A time of day, such as 14:05. */
const CLOCK = /\b\d{2}:\d{2}\b/g

/**
 * The text a reader of `root` meets, for a snapshot, with each time of day as hh:mm: a time shown without a zone is in
 * the zone of the machine running the test. Fixtures keep their times between 06:00 and 18:00 UTC, so the date is the
 * same in every zone the tests run in.
 */
export const shownText = (root: HTMLElement = document.body): string[] =>
  visibleText(root).map((line) => line.replace(CLOCK, 'hh:mm'))

/** The page's title and the text of `root`, as a snapshot of a page's text holds them. */
export const pageText = (router: AnyRouter, root?: HTMLElement) => ({ title: pageTitle(router), text: shownText(root) })

/** Selects the first `phrase` in `root`'s text, as a reader would by dragging over it; fails when it isn't there. */
export function selectPhrase(root: Element | null, phrase: string): void {
  if (!root) throw new Error(`Nothing on screen to select “${phrase}” in`)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const start = node.textContent?.indexOf(phrase) ?? -1
    if (start < 0) continue
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + phrase.length)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(range)
    return
  }
  throw new Error(`“${phrase}” isn’t on screen`)
}
