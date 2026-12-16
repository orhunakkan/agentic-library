import { readHtml } from './read-html.ts'
import type { ReadRequest } from './read-page.ts'

/**
 * The process `readPage` starts to read one page of someone else's HTML. It takes one message, answers with the draft,
 * and ends. It has no environment, so no secret, and the server kills it when it takes too long; a page that breaks it
 * ends it without an answer.
 */
process.once('message', ({ html, finalUrl, title }: ReadRequest) => {
  process.send?.(readHtml(html, finalUrl, title), () => process.disconnect?.())
})
