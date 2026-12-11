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
