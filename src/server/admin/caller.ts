import '@tanstack/react-start/server-only'
import type { AdminProblem } from '~/shared/admin/users'
import { can, type Permission } from '~/shared/permissions'
import { type Gate, signedInEndpoints } from '../signed-in.ts'

const MAX_BODY_BYTES = 1024

export const admins = signedInEndpoints<AdminProblem>({ maxBytes: MAX_BODY_BYTES })

export const { fail } = admins

/** A gate that lets through an account whose role holds `permission`, and answers anyone else 404 not_found. */
export const requires =
  (permission: Permission) =>
  ({ session }: Gate) =>
    can(session.role, permission) ? undefined : fail(404, 'not_found')
