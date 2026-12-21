import '@tanstack/react-start/server-only'
import { AI_REPORT, type AiReportErrorAnswer, type AiReportErrorCode } from '~/shared/ai-reports/contract'
import { providerOf } from '~/shared/lib/ai-models'
import { getEndpoint } from '../ai-endpoint/store.ts'
import { recordEvent } from '../audit.ts'
import { requestIp } from '../auth.ts'
import { getConfig } from '../config.ts'
import type { Db } from '../db.ts'
import { mailAvailable, sendMail } from '../mail/mail.ts'
import { aiReportMessage } from '../mail/messages.ts'
import { takePace } from '../pace.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { getAiModel } from '../users.ts'

/** An answer and a comment at their longest, four bytes a character, with room for the JSON around them. */
const MAX_BODY_BYTES = 24 * 1024

const reports = signedInEndpoints<AiReportErrorCode, AiReportErrorAnswer>({
  maxBytes: MAX_BODY_BYTES,
  codes: { signedOut: 'signed_out', invalid: 'invalid', failed: 'failed' },
})
const { fail } = reports

/** The address reports of AI answers go to: the site's contact, when it is an email address and mail is on. */
export function aiReportsTo(): string | null {
  const { siteContact } = getConfig()
  return mailAvailable() && siteContact?.kind === 'email' ? siteContact.value : null
}

/** The model the reader has chosen, by its id or the name their own endpoint gives it. */
async function chosenModel(db: Db, userId: number): Promise<string | null> {
  const choice = await getAiModel(db, userId)
  return providerOf(choice) === 'compatible' ? ((await getEndpoint(db, userId))?.model ?? null) : choice
}

/** Emails a reader's report of an AI answer to the site's contact, and stores only that there was one. */
export const handleAiReport = (request: Request) =>
  reports.serve(AI_REPORT, request, { log: 'ai report' }, async ({ session, db, input }) => {
    const { userId } = session
    const to = aiReportsTo()
    if (to === null) return fail(503, 'unavailable')
    const retryAt = await takePace(db, 'ai-report', String(userId))
    if (retryAt) return fail(429, 'limited', { retryAt: retryAt.toISOString() })
    const model = await chosenModel(db, userId)
    const result = await sendMail(db, { to, ...aiReportMessage({ ...input, model, origin: getConfig().appOrigin }) })
    if (result !== 'sent') return fail(503, 'unavailable')
    const { surface, reason } = input
    await recordEvent(db, 'ai.reported', { userId, ip: requestIp(request), detail: { surface, reason } })
    return { status: 201, answer: { sent: true } as const }
  })
