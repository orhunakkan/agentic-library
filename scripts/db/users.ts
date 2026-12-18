import { parseArgs } from 'node:util'
import { type AccessEnded, endedDetail, endUserAccess } from '../../src/server/access-tokens/store.ts'
import { deleteAccount, setRole } from '../../src/server/admin/store.ts'
import { recordEvent } from '../../src/server/audit.ts'
import { closeDb, getDb, type Pool } from '../../src/server/db.ts'
import { clearFailures } from '../../src/server/login-attempts.ts'
import { removePasskeysForReset } from '../../src/server/passkeys/store.ts'
import { generatePassword, hashPassword } from '../../src/server/passwords.ts'
import { turnOff } from '../../src/server/totp/store.ts'
import {
  createUser,
  findUserByUsername,
  isValidUsername,
  listUsers,
  normalizeUsername,
  ROLES,
  setDisabled,
  setPasswordHash,
} from '../../src/server/users.ts'
import { pauseForReset } from '../../src/server/webhooks/store.ts'
import { isOneOf } from '../../src/shared/lib/json-shape.ts'
import { ROLE_IN_SENTENCE } from '../../src/shared/permissions.ts'

const USAGE = `usage: node scripts/db/users.ts <command>
  create <username> --role <role>         create an account and print its generated password once
  set-password <username>                 print a new generated password, end the user's sessions and access
                                          tokens, remove their passkeys and turn off two-step
                                          sign-in
  disable <username> | enable <username>  disabling also ends the user's sessions and access tokens
  unlock <username>                       clear the sign-in lock after failed attempts
  revoke-sessions <username>              end every session and access token of the user
  set-role <username> <role>              change the role; refused for the only enabled admin
  delete <username>                       delete the account and everything in it; refused for the only enabled admin
  list                                    every account with its role, sessions, whether a key is saved and its email
                                          status
<role> is admin, auditor (sees every account, changes nothing) or member`

class UsageError extends Error {}

/** The roles, as a usage error names them: “admin, auditor or member”. */
const ROLE_LIST = `${ROLES.slice(0, -1).join(', ')} or ${ROLES.at(-1)}`

const detail = { via: 'users script', osUser: process.env.USER ?? process.env.USERNAME ?? null }

/** What ending the user's access ended: the sessions always, and each other kind only when there were some. */
function endedText({ sessionsEnded, tokensEnded, opdsKeysEnded, appsEnded }: AccessEnded): string {
  const others: [number, string][] = [
    [tokensEnded, 'access token(s)'],
    [opdsKeysEnded, 'e-reader key(s)'],
    [appsEnded, 'connected app(s)'],
  ]
  const ended = others.filter(([count]) => count > 0).map(([count, kind]) => `${count} ${kind}`)
  return `${[`${sessionsEnded} session(s)`, ...ended].join(', ')} ended`
}

async function existing(db: Pool, username: string | undefined) {
  if (!username) throw new UsageError('missing <username>')
  const user = await findUserByUsername(db, username)
  if (!user) throw new Error(`no user named "${normalizeUsername(username)}"`)
  return user
}

function assertAdminChange<T>(username: string, result: T): asserts result is Exclude<T, 'missing' | 'last_admin'> {
  if (result === 'missing') throw new Error(`no user named "${username}"`)
  if (result === 'last_admin') throw new Error(`${username} is the only enabled admin`)
}

async function createAccount(db: Pool, name: string | undefined, role: string | undefined): Promise<void> {
  if (!name) throw new UsageError('missing <username>')
  const username = normalizeUsername(name)
  if (!isValidUsername(username))
    throw new Error('usernames are 3–32 characters: a-z, 0-9, _ and -, starting with a letter or digit')
  if (!isOneOf(role, ROLES)) throw new UsageError(`--role must be ${ROLE_LIST}`)
  const password = generatePassword()
  const user = await createUser(db, username, await hashPassword(password), role)
  await recordEvent(db, 'user.created', { userId: user.id, detail: { ...detail, role } })
  console.log(`created ${user.username} (${user.role})\npassword: ${password}\nIt is shown only this once.`)
}

async function resetPassword(db: Pool, name: string | undefined): Promise<void> {
  const user = await existing(db, name)
  const password = generatePassword()
  const passwordHash = await hashPassword(password)
  const { passkeys, twoStep, webhooks } = await db.begin(async (tx) => {
    await setPasswordHash(tx, user.id, passwordHash)
    return {
      passkeys: await removePasskeysForReset(tx, user.id, { detail }),
      twoStep: await turnOff(tx, user.id, { detail }),
      webhooks: await pauseForReset(tx, user.id, { detail }),
    }
  })
  const ended = await endUserAccess(db, user.id, { via: 'script' })
  await recordEvent(db, 'password.changed', { userId: user.id, detail: { ...detail, ...endedDetail(ended) } })
  console.log(
    `new password for ${user.username}: ${password}\nIt is shown only this once. ${endedText(ended)}, ` +
      `${passkeys} passkey(s) removed.${twoStep ? ' Two-step sign-in was turned off.' : ''}` +
      `${webhooks > 0 ? ` ${webhooks} webhook(s) paused.` : ''}`,
  )
}

async function setAccountDisabled(db: Pool, name: string | undefined, disabled: boolean): Promise<void> {
  const user = await existing(db, name)
  await setDisabled(db, user.id, disabled)
  const ended = disabled
    ? await endUserAccess(db, user.id, { via: 'script' })
    : { sessionsEnded: 0, tokensEnded: 0, opdsKeysEnded: 0, appsEnded: 0 }
  await recordEvent(db, disabled ? 'user.disabled' : 'user.enabled', {
    userId: user.id,
    detail: { ...detail, ...endedDetail(ended) },
  })
  console.log(`${user.username} ${disabled ? `disabled; ${endedText(ended)}` : 'enabled'}`)
}

async function unlockAccount(db: Pool, name: string | undefined): Promise<void> {
  const user = await existing(db, name)
  const cleared = await clearFailures(db, user.username)
  await recordEvent(db, 'user.unlocked', { userId: user.id, detail: { ...detail, failuresCleared: cleared } })
  console.log(`${user.username} unlocked (${cleared} failed attempt(s) cleared)`)
}

async function revokeSessions(db: Pool, name: string | undefined): Promise<void> {
  const user = await existing(db, name)
  const ended = await endUserAccess(db, user.id, { via: 'script' })
  await recordEvent(db, 'sessions.revoked', { userId: user.id, detail: { ...detail, ...endedDetail(ended) } })
  console.log(`${endedText(ended)} for ${user.username}`)
}

async function changeRole(db: Pool, name: string | undefined, role: string | undefined): Promise<void> {
  const user = await existing(db, name)
  if (!isOneOf(role, ROLES)) throw new UsageError(`the role must be ${ROLE_LIST}`)
  const result = await setRole(db, user.id, role)
  assertAdminChange(user.username, result)
  const described = ROLE_IN_SENTENCE[role]
  if (result.from === result.to) {
    console.log(`${user.username} is already ${described}`)
    return
  }
  await recordEvent(db, 'user.role_changed', { userId: user.id, detail: { ...detail, ...result } })
  console.log(`${user.username} is now ${described}`)
}

async function removeAccount(db: Pool, name: string | undefined): Promise<void> {
  const user = await existing(db, name)
  const result = await deleteAccount(db, user.id, { detail })
  assertAdminChange(user.username, result)
  console.log(`${user.username} deleted, with everything in the account`)
}

async function printUsers(db: Pool): Promise<void> {
  const users = await listUsers(db)
  const date = (d: Date | null) => (d ? d.toISOString().slice(0, 16).replace('T', ' ') : '-')
  console.table(
    users.map((user) => ({
      username: user.username,
      role: user.role,
      created: date(user.createdAt),
      disabled: date(user.disabledAt),
      sessions: user.activeSessions,
      'api key': user.hasApiKey ? 'yes' : 'no',
      email: user.email,
    })),
  )
}

async function run(argv: string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: argv,
    options: { role: { type: 'string' } },
    allowPositionals: true,
  })
  const [command, name] = positionals
  const db = getDb()
  switch (command) {
    case 'create':
      return createAccount(db, name, values.role)
    case 'set-password':
      return resetPassword(db, name)
    case 'disable':
    case 'enable':
      return setAccountDisabled(db, name, command === 'disable')
    case 'unlock':
      return unlockAccount(db, name)
    case 'revoke-sessions':
      return revokeSessions(db, name)
    case 'set-role':
      return changeRole(db, name, positionals[2])
    case 'delete':
      return removeAccount(db, name)
    case 'list':
      return printUsers(db)
    default:
      throw new UsageError(command ? `unknown command "${command}"` : 'missing <command>')
  }
}

try {
  await run(process.argv.slice(2))
} catch (error) {
  console.error(`users: ${(error as Error).message}`)
  if (error instanceof UsageError) console.error(USAGE)
  process.exitCode = 1
} finally {
  await closeDb()
}
