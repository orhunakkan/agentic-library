import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link, redirect, useRouteContext } from '@tanstack/react-router'
import { UserPlus } from 'lucide-react'
import { useId } from 'react'
import { AccountPage, Button, Notice } from '~/client/features/account/ui'
import { AddUserDialog } from '~/client/features/admin/AddUserDialog'
import { ConfirmDialog, Modal, UsersSignIn } from '~/client/features/admin/ConfirmDialog'
import { DeleteUserDialog } from '~/client/features/admin/DeleteUserDialog'
import { InviteDialog } from '~/client/features/admin/InviteDialog'
import { InviteLinkPanel } from '~/client/features/admin/InviteLinkPanel'
import { InvitesList } from '~/client/features/admin/InvitesList'
import { PasswordPanel } from '~/client/features/admin/PasswordPanel'
import { UsersList } from '~/client/features/admin/UsersList'
import { type UsersDialog, useUsers } from '~/client/features/admin/use-users'
import type { ConfirmAction } from '~/client/features/admin/users-store'
import { getUsersPage } from '~/server/account-functions'
import { pageI18n } from '~/shared/i18n/catalogs'
import { SITE_NAME } from '~/shared/lib/site'
import { can } from '~/shared/permissions'

export const Route = createFileRoute('/account/users/')({
  beforeLoad: ({ context }) => {
    if (!context.viewer) throw redirect({ to: '/login', search: { next: '/account/users' } })
  },
  loader: () => getUsersPage(),
  head: ({ match }) => ({
    meta: [
      { title: `${pageI18n(match.context)._(msg`Users`)} | ${SITE_NAME}` },
      { name: 'robots', content: 'noindex' },
    ],
  }),
  component: UsersScreen,
})

/** What the dialog says before each change that asks first. */
const CONFIRM: Record<
  ConfirmAction,
  { title: (username: string) => MessageDescriptor; body: MessageDescriptor; confirm: MessageDescriptor }
> = {
  disable: {
    title: (username) => msg`Disable ${username}?`,
    body: msg`They are signed out everywhere and can’t sign in until you enable them.`,
    confirm: msg`Disable`,
  },
  'reset-password': {
    title: (username) => msg`Reset ${username}’s password?`,
    body: msg`They are signed out everywhere, their passkeys are removed and two-step sign-in is turned off. You’ll see the new password once.`,
    confirm: msg`Reset password`,
  },
}

function UsersScreen() {
  const page = Route.useLoaderData()
  const users = useUsers(page.users, page.invites)
  const titleId = useId()
  const { viewer } = useRouteContext({ from: '__root__' })
  const { t } = useLingui()
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Users`}
      titleTestId="users-title"
      lead={
        page.manage.users
          ? t`Everyone who can sign in to Folio. Only admins and auditors see this page.`
          : t`Everyone who can sign in to Folio. You can look at every account here, but not change one.`
      }
      nav
    >
      {page.manage.users && (
        <noscript>
          <Notice kind="error" data-testid="users-no-script">
            {t`Managing users needs JavaScript.`}
          </Notice>
        </noscript>
      )}
      {page.manage.users && (
        <div className="mt-8 flex justify-end">
          <Button type="button" variant="secondary" data-testid="users-add" onClick={users.openAdd}>
            <UserPlus className="size-4" aria-hidden />
            {t`Add user`}
          </Button>
        </div>
      )}
      <div className={page.manage.users ? 'mt-4' : 'mt-8'}>
        <UsersList users={users.users} busy={users.busy} onChoose={page.manage.users ? users.choose : undefined} />
      </div>
      {viewer && can(viewer.role, 'activity.view') && (
        <p className="mt-6 text-[15px] text-muted" data-testid="users-activity">
          <Trans>
            What each account has done, from sign-ins to imports, is on the{' '}
            <Link to="/account/activity" className="font-medium text-accent underline-offset-4 hover:underline">
              Activity page
            </Link>
            .
          </Trans>
        </p>
      )}
      {page.manage.invites && (
        <InvitesList
          invites={users.invites}
          signup={page.signup}
          onInvite={users.openInvite}
          onRevoke={users.chooseRevoke}
        />
      )}
      {users.status && (
        <Notice kind={users.status.kind} data-testid="users-status">
          {t(users.status.text)}
          {users.status.signedOut && <UsersSignIn testId="users-sign-in" />}
        </Notice>
      )}
      <Modal open={users.dialog !== null} labelledBy={titleId} onClose={users.close}>
        {users.dialog && <DialogBody dialog={users.dialog} titleId={titleId} users={users} />}
      </Modal>
    </AccountPage>
  )
}

function DialogBody({
  dialog,
  titleId,
  users,
}: {
  dialog: UsersDialog
  titleId: string
  users: ReturnType<typeof useUsers>
}) {
  const { t } = useLingui()
  switch (dialog.kind) {
    case 'add':
      return (
        <AddUserDialog
          titleId={titleId}
          sending={users.sending}
          error={users.dialogError}
          onAdd={users.add}
          onCancel={users.close}
        />
      )
    case 'confirm': {
      const copy = CONFIRM[dialog.action]
      return (
        <ConfirmDialog
          testId="user-action"
          testKey={dialog.action}
          titleId={titleId}
          title={t(copy.title(dialog.username))}
          body={t(copy.body)}
          confirm={t(copy.confirm)}
          sending={users.sending}
          error={users.dialogError}
          onConfirm={users.confirm}
          onCancel={users.close}
        />
      )
    }
    case 'delete':
      return (
        <DeleteUserDialog
          titleId={titleId}
          username={dialog.username}
          sending={users.sending}
          error={users.dialogError}
          onDelete={users.remove}
          onCancel={users.close}
        />
      )
    case 'password':
      return (
        <PasswordPanel titleId={titleId} username={dialog.username} password={dialog.password} onDone={users.close} />
      )
    case 'invite':
      return (
        <InviteDialog
          titleId={titleId}
          sending={users.sending}
          error={users.dialogError}
          onCreate={users.invite}
          onCancel={users.close}
        />
      )
    case 'invite-link':
      return <InviteLinkPanel titleId={titleId} link={dialog.link} onDone={users.close} />
    case 'revoke':
      return (
        <ConfirmDialog
          testId="invite-revoke"
          titleId={titleId}
          title={t`Revoke this invite?`}
          body={t`The link stops working.`}
          confirm={t`Revoke`}
          sending={users.sending}
          error={users.dialogError}
          onConfirm={users.revoke}
          onCancel={users.close}
        />
      )
  }
}
