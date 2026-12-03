import type { Db } from '~/server/db.ts'
import { createUser, type Role, type User } from '~/server/users.ts'

export function testUser(db: Db, username: string, passwordHash: string | null, role: Role = 'member'): Promise<User> {
  return createUser(db, username, passwordHash, role)
}
