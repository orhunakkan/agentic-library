import type { MessageDescriptor } from '@lingui/core'
import { Trans, useLingui } from '@lingui/react/macro'
import { KeyRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn } from '~/client/lib/cn'
import { Button, Notice } from '../account/ui'
import { signInProblemMessage } from './passkey-problems'
import { signInWithPasskey } from './passkeys-client'
import { canUsePasskeys } from './support'

export function PasskeySignIn({ next, showDivider = true }: { next?: string; showDivider?: boolean }) {
  const { t } = useLingui()
  const [supported, setSupported] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [problem, setProblem] = useState<MessageDescriptor | null>(null)
  useEffect(() => setSupported(canUsePasskeys()), [])
  if (!supported) return null

  async function signIn() {
    setWaiting(true)
    setProblem(null)
    const result = await signInWithPasskey(next, navigator.credentials)
    if (result.ok) {
      window.location.assign(result.value)
      return
    }
    setWaiting(false)
    setProblem(signInProblemMessage(result.problem))
  }

  return (
    <div className={cn(showDivider ? 'mt-6' : 'mt-4', 'max-w-[420px]')}>
      {showDivider && (
        <div className="flex items-center gap-3 text-[13px] text-muted">
          <span className="h-px flex-1 bg-line" />
          <Trans>or</Trans>
          <span className="h-px flex-1 bg-line" />
        </div>
      )}
      {problem && (
        <Notice kind="error" id="passkey-error" data-testid="passkey-sign-in-error">
          {t(problem)}
        </Notice>
      )}
      <Button
        type="button"
        variant="secondary"
        data-testid="passkey-sign-in"
        className={cn((showDivider || problem) && 'mt-6', 'w-full sm:w-auto')}
        disabled={waiting}
        aria-describedby={problem ? 'passkey-error' : undefined}
        onClick={signIn}
      >
        <KeyRound className="size-4" aria-hidden />
        {waiting ? t`Waiting for your passkey…` : t`Sign in with a passkey`}
      </Button>
    </div>
  )
}
