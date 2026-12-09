import type { ArticleProblem } from '~/client/features/articles/article-messages'
import type { SaveSteps } from '~/client/features/articles/article-save'
import type { ArticleSaver } from '~/client/features/articles/article-saver'
import type { ArticleFailure, ArticleResult } from '~/client/features/articles/articles-client'
import type { MailOpen } from '~/shared/mail-in/contract'

/**
 * Saving the newsletters waiting in the reader's email, in the browser, through the same article saver as a web page.
 * The waiting list's component holds the state and runs this once the Articles page is hydrated.
 */

export type MailSaveOutcome =
  | { kind: 'saved'; id: string }
  /** It was already an article (saved here before, or on another device), so it left the waiting list. */
  | { kind: 'discarded' }
  | { kind: 'failed'; failure: ArticleFailure }

export interface MailSaverDeps {
  saver: ArticleSaver
  open: (id: string) => Promise<ArticleResult<MailOpen>>
  discard: (id: string) => Promise<boolean>
  budget: { imageBytesUsed: number; userPictureBytes: number }
}

/**
 * The newsletters a run on this page is saving or about to save. A run started while another holds one leaves it out,
 * as when the Articles page's list is mounted again after the reader went to the Archive tab and back mid-save:
 * saving it twice could make two articles, as only a finished one is refused as a duplicate.
 */
const claimed = new Set<string>()

/** Problems every later newsletter would meet too, so saving stops at the first and they all keep it. */
const STOPPING: readonly ArticleProblem[] = ['signed_out', 'quota', 'limited']

/**
 * The article steps for one waiting newsletter: it is opened from the reader's email in place of a fetched page, read
 * whole when Readability finds no article in it, and titled with its subject and bylined with its sender.
 */
export function mailSaveSteps(steps: SaveSteps, id: string, open: MailSaverDeps['open']): SaveSteps {
  let opened: MailOpen | null = null
  return {
    ...steps,
    fetchArticle: async () => {
      const result = await open(id)
      if (result.ok) opened = result.value
      return result
    },
    read: async (html, finalUrl) => {
      const found = (await steps.read(html, finalUrl)) ?? { content: html }
      const title = opened?.subject || found.title
      const byline = opened?.sender.name || opened?.sender.address || found.byline
      return { ...found, title, byline }
    },
  }
}

async function saveOne(id: string, deps: MailSaverDeps): Promise<MailSaveOutcome> {
  const steps = mailSaveSteps(deps.saver.steps, id, deps.open)
  const outcome = await deps.saver.saveArticle(id, steps, deps.budget, () => {}).catch(() => null)
  if (!outcome) return { kind: 'failed', failure: { problem: 'failed' } }
  if (outcome.ok) return { kind: 'saved', id: outcome.id }
  if (outcome.failure.problem !== 'exists') return { kind: 'failed', failure: outcome.failure }
  return (await deps.discard(id)) ? { kind: 'discarded' } : { kind: 'failed', failure: { problem: 'failed' } }
}

/**
 * Saves the waiting newsletters `ids` one at a time, reporting each one's outcome as it lands, leaving out any that
 * another run on the page holds. A problem every later one would meet too (signed out, the article quota, the hourly
 * limit) stops it, and the rest keep that problem.
 */
export async function saveMailItems(
  ids: readonly string[],
  deps: MailSaverDeps,
  onOutcome: (id: string, outcome: MailSaveOutcome) => void,
): Promise<void> {
  const mine = ids.filter((id) => !claimed.has(id))
  for (const id of mine) claimed.add(id)
  const settle = (id: string, outcome: MailSaveOutcome) => {
    claimed.delete(id)
    onOutcome(id, outcome)
  }
  for (const [i, id] of mine.entries()) {
    const outcome = await saveOne(id, deps)
    settle(id, outcome)
    if (outcome.kind === 'failed' && STOPPING.includes(outcome.failure.problem)) {
      for (const rest of mine.slice(i + 1)) settle(rest, outcome)
      return
    }
  }
}
