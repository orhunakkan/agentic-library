import { codePointCount } from '../lib/code-point-count.ts'
import { PAGE_TEXT_MAX } from './limits.ts'

/**
 * A page's text as it is kept, whoever wrote it: line endings as \n, control characters other than line breaks and tabs
 * dropped (the database can't store a NUL), and no space around it.
 */
export const cleanPageText = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/\p{Cc}/gu, (char) => (char === '\n' || char === '\t' ? char : ''))
    .trim()

/** Whether a text is more than a page keeps. */
export const isPageTextTooLong = (text: string): boolean => codePointCount(text) > PAGE_TEXT_MAX
