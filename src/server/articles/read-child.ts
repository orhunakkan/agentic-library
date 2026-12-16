import { Worker } from 'node:worker_threads'
import { readHtml } from './read-html.ts'
import type { ReadRequest } from './read-page.ts'

/**
 * The process `readPage` starts to read one page of someone else's HTML. It takes one message, answers with the draft,
 * and ends. It has no environment, so no secret, and the server kills it when it takes too long; a page that breaks it
 * ends it without an answer.
 *
 * A second thread ends the process after `limitMs`, in case the server went away and can't: a page that keeps the main
 * thread busy stops any timer there.
 */
process.once('message', ({ html, finalUrl, title, limitMs }: ReadRequest) => {
  new Worker(`setTimeout(() => process.kill(process.pid, 'SIGKILL'), ${Number(limitMs)})`, { eval: true }).unref()
  process.send?.(readHtml(html, finalUrl, title), () => process.disconnect?.())
})
