import { Trans, useLingui } from '@lingui/react/macro'
import { DialogTitle } from './ConfirmDialog'
import { ShownOnce } from './PasswordPanel'

export function InviteLinkPanel({ titleId, link, onDone }: { titleId: string; link: string; onDone: () => void }) {
  const { t } = useLingui()
  return (
    <>
      <DialogTitle id={titleId}>{t`Invite link`}</DialogTitle>
      <ShownOnce
        id="invite-link"
        testId="invite-link"
        label={t`Invite link`}
        value={link}
        textSize="text-[14px]"
        onDone={onDone}
      >
        <Trans>Send it to them yourself. Folio shows it only now.</Trans>
      </ShownOnce>
    </>
  )
}
