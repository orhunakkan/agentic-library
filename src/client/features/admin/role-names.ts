import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { Role } from '~/shared/permissions'

/**
 * A role's name as the pages show it, translated where it's shown. It lives on the client, not beside the roles in
 * `~/shared/permissions`, because `scripts/` imports that module and a Lingui macro throws under plain Node.
 */
export const ROLE_NAMES: Record<Role, MessageDescriptor> = {
  admin: msg`Admin`,
  auditor: msg`Auditor`,
  member: msg`Member`,
}

/**
 * The Users page's line after an account's role changes, as in “ada is now an admin.”: a whole sentence for each role,
 * so a translation can fit the role's name to the sentence.
 */
export function roleChangedText(role: Role, username: string): MessageDescriptor {
  switch (role) {
    case 'admin':
      return msg`${username} is now an admin.`
    case 'auditor':
      return msg`${username} is now an auditor.`
    case 'member':
      return msg`${username} is now a member.`
  }
}
