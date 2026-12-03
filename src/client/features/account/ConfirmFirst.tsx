import { ShieldCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button, mutedText } from './ui'

/**
 * How an account with no password confirms a change: the single sign-on provider's name, or null while the server
 * has none, and whether this session confirmed there in the last 5 minutes.
 */
export interface Confirmation {
  name: string | null
  confirmed: boolean
}

/**
 * For an account with no password, in place of a form that asks for one: a button that confirms at the single sign-on
 * provider and comes back to `next`. Once the session has confirmed, the form itself, which then submits without a
 * password. A confirmation covers one change, for 5 minutes. With no `confirmation`, the account has a password and
 * the form shows as it is.
 */
export function ConfirmFirst({
  confirmation,
  next,
  testId,
  children,
}: {
  confirmation: Confirmation | null
  next: string
  testId: string
  children?: ReactNode
}) {
  if (!confirmation || confirmation.confirmed) return children
  if (!confirmation.name)
    return (
      <p className={`${mutedText} mt-5`}>
        Your account has no password, and this server has no single sign-on now. Ask an admin to set a password.
      </p>
    )
  return (
    <form method="post" action="/oidc/start" className="mt-5 space-y-4">
      <input type="hidden" name="intent" value="confirm" />
      <input type="hidden" name="next" value={next} />
      <p className={mutedText}>
        Your account has no password, so confirm it’s you with {confirmation.name} first. That covers one change, for 5
        minutes.
      </p>
      <Button variant="secondary" data-testid={testId}>
        <ShieldCheck className="size-4" aria-hidden />
        Confirm with {confirmation.name}
      </Button>
    </form>
  )
}
