import { Trans, useLingui } from '@lingui/react/macro'
import { KeySquare } from 'lucide-react'
import { ShownOnce } from '~/client/features/admin/PasswordPanel'
import { type ChangeResult, post, readChange } from '~/client/lib/post'
import {
  formField,
  NEW_TOKEN_REFUSALS,
  type NewTokenProblem,
  newTokenProblemMessage,
  SHOWN_ONCE,
  tokenScopeMessage,
} from './access-token-text'
import { Button, CurrentPasswordField, Notice, TextField, useCreateSecret } from './ui'

const SCOPES = ['read', 'write'] as const

async function createAccessToken(form: FormData): Promise<ChangeResult<string, NewTokenProblem>> {
  try {
    const response = await post('/account/tokens/new', {
      name: formField(form, 'name'),
      expiresInDays: Number(formField(form, 'days')),
      scope: formField(form, 'scope'),
      password: formField(form, 'current'),
    })
    return await readChange(
      response,
      (answer) => (typeof answer.token === 'string' ? answer.token : undefined),
      NEW_TOKEN_REFUSALS,
    )
  } catch {
    return { ok: false, problem: 'network' }
  }
}

function ScopeFieldset() {
  const { t } = useLingui()
  return (
    <fieldset>
      <legend className="text-[14px] font-medium text-ink">
        <Trans>Access</Trans>
      </legend>
      <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
        {SCOPES.map((scope) => (
          <label key={scope} className="flex min-h-11 items-center gap-2.5 text-[15px] text-ink">
            <input
              type="radio"
              name="scope"
              value={scope}
              defaultChecked={scope === 'read'}
              data-testid="new-access-token-scope"
              data-key={scope}
              className="size-4 accent-[var(--color-accent)]"
            />
            {t(tokenScopeMessage(scope))}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/**
 * Makes an access token on the account page: a name, a lifetime, a scope and the current password. The new token is
 * shown once, to copy; `onMade` then refreshes the list of tokens.
 */
export function NewAccessToken({ username, onMade }: { username?: string; onMade: () => void }) {
  const { t } = useLingui()
  const { open, busy, problem, secret, openForm, submit, close } = useCreateSecret({
    create: createAccessToken,
    onMade,
  })

  if (secret)
    return (
      <ShownOnce
        id="new-access-token"
        testId="new-access-token"
        label={t`Your new access token`}
        value={secret}
        textSize="text-[13px]"
        onDone={close}
      >
        {t(SHOWN_ONCE)}
      </ShownOnce>
    )

  if (!open)
    return (
      <Button type="button" variant="secondary" data-testid="new-access-token-open" onClick={openForm}>
        <KeySquare className="size-4" aria-hidden />
        <Trans>Make a token</Trans>
      </Button>
    )

  const wrongPassword = problem === 'invalid_credentials'
  return (
    <form onSubmit={submit} className="space-y-5" aria-label={t`Make an access token`}>
      {username && <input type="hidden" name="username" autoComplete="username" value={username} />}
      <TextField
        id="field-token-name"
        data-testid="new-access-token-name"
        label={t`Name`}
        name="name"
        hint={t`So you know which script, app or agent uses it.`}
        required
        maxLength={60}
        autoComplete="off"
        autoFocus
      />
      <TextField
        id="field-token-days"
        data-testid="new-access-token-days"
        label={t`Lasts (days)`}
        name="days"
        type="number"
        hint={t`From 1 to 30. A token unused for 7 days ends sooner.`}
        inputMode="numeric"
        min={1}
        max={30}
        step={1}
        defaultValue={30}
        required
      />
      <ScopeFieldset />
      {wrongPassword && (
        <Notice kind="error" id="new-access-token-password-error" data-testid="new-access-token-password-error">
          {t(newTokenProblemMessage(problem))}
        </Notice>
      )}
      <CurrentPasswordField
        id="field-token-current"
        testId="new-access-token-password"
        invalid={wrongPassword}
        describedBy={wrongPassword ? 'new-access-token-password-error' : undefined}
      />
      {problem && !wrongPassword && (
        <Notice kind="error" data-testid="new-access-token-error">
          {t(newTokenProblemMessage(problem))}
        </Notice>
      )}
      <div className="flex flex-wrap gap-3">
        <Button data-testid="new-access-token-make" disabled={busy} aria-busy={busy || undefined}>
          <Trans>Make token</Trans>
        </Button>
        <Button type="button" variant="secondary" data-testid="new-access-token-cancel" onClick={close}>
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </form>
  )
}
