import '@tanstack/react-start/server-only'
import type { SpeechReplacementView } from '../../shared/read-aloud/replacements.ts'
import { seeOther, sessionForRequest } from '../auth.ts'
import { getDb } from '../db.ts'
import { signedInForm } from '../signed-in.ts'
import { addReplacement, deleteReplacement, listReplacements, parseReplacement } from './replacements.ts'

const PAGE = '/account/pronunciation'

/** The Pronunciation page's forms: add a word, or delete one. Each goes back to the page with what came of it. */
export const handleReplacementForm = (request: Request) =>
  signedInForm(request, { log: 'pronunciation form', next: PAGE }, async ({ session, db, form }) => {
    const { userId } = session
    const intent = form.get('intent')
    if (intent === 'delete') {
      const deleted = await deleteReplacement(db, userId, String(form.get('id')))
      return seeOther(deleted ? `${PAGE}?status=deleted` : `${PAGE}?error=missing`)
    }
    const replacement = intent === 'add' ? parseReplacement(form) : null
    if (!replacement) return seeOther(`${PAGE}?error=invalid`)
    const added = await addReplacement(db, userId, replacement)
    return seeOther(typeof added === 'string' ? `${PAGE}?error=${added}` : `${PAGE}?status=added`)
  })

/** The signed-in reader's list as the page shows it, or null when no one is signed in. */
export async function speechReplacementsState(request: Request): Promise<SpeechReplacementView[] | null> {
  const session = await sessionForRequest(request)
  if (!session) return null
  const rows = await listReplacements(getDb(), session.userId)
  return rows.map(({ id, phrase, say }) => ({ id, phrase, say }))
}
