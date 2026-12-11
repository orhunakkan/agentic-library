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
