import { createHash } from 'node:crypto'
import { afterAll, describe, expect } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import {
  findIdentity,
  identitiesOf,
  linkIdentity,
  makeState,
  stateTimes,
  sweepStates,
  takeState,
  touchIdentity,
  unlinkIdentity,
} from '~/server/oidc/store'
import { createUser } from '~/server/users'
import { MAX_NEXT_LENGTH } from '~/shared/lib/safe-next'
import { it, raw } from '../../../support/server/db-test'

afterAll(() => closeDb())

const ISSUER = 'https://idp.test'
const user = (name: string) => createUser(getDb(), name, 'hash', 'member')

describe('states', () => {
  it('keep only the state’s hash, with the verifier, nonce and next', async () => {
    const made = await makeState(getDb(), { intent: 'sign-in', userId: null, next: '/library/1', ip: '192.0.2.1' })
    expect(made.state).toMatch(/^[\w-]{43}$/)
    expect(made.nonce).toMatch(/^[\w-]{43}$/)
    expect(made.codeVerifier).toMatch(/^[\w-]{43}$/)
    const [row] = await raw<{ state_hash: Buffer; ip: string; expires_in: number }[]>`
      select state_hash, host(ip) as ip, extract(epoch from expires_at - created_at)::int as expires_in from oidc_states`
    expect(row?.state_hash).toEqual(createHash('sha256').update(made.state).digest())
    expect(row?.ip).toBe('192.0.2.1')
    expect(row?.expires_in).toBe(600)
  })

  it('are taken once, giving back what was made', async () => {
    const made = await makeState(getDb(), { intent: 'sign-in', userId: null, next: '/library/1', ip: null })
    expect(await takeState(getDb(), made.state, null)).toEqual({
      intent: 'sign-in',
      userId: null,
      codeVerifier: made.codeVerifier,
      nonce: made.nonce,
      next: '/library/1',
    })
    expect(await takeState(getDb(), made.state, null)).toBeNull()
  })

  it('aren’t taken once expired, or for a state never made', async () => {
    const made = await makeState(getDb(), { intent: 'sign-in', userId: null, next: '/', ip: null })
    await raw`update oidc_states set expires_at = now() - interval '1 second'`
    expect(await takeState(getDb(), made.state, null)).toBeNull()
    expect(await takeState(getDb(), 'never-made', null)).toBeNull()
  })

  it('for a link or confirmation are taken only by the user they were made for', async () => {
    const ann = await user('ann')
    const bob = await user('bob')
    const link = await makeState(getDb(), { intent: 'link', userId: ann.id, next: '/account', ip: null })
    expect(await takeState(getDb(), link.state, null)).toBeNull()
    expect(await takeState(getDb(), link.state, bob.id)).toBeNull()
    expect(await takeState(getDb(), link.state, ann.id)).toMatchObject({ intent: 'link', userId: ann.id })
    const confirm = await makeState(getDb(), { intent: 'confirm', userId: ann.id, next: '/account', ip: null })
    expect(await takeState(getDb(), confirm.state, ann.id)).toMatchObject({ intent: 'confirm', userId: ann.id })
  })

  it('for a sign-in are taken whoever is signed in', async () => {
    const ann = await user('ann')
    const made = await makeState(getDb(), { intent: 'sign-in', userId: null, next: '/', ip: null })
    expect(await takeState(getDb(), made.state, ann.id)).toMatchObject({ intent: 'sign-in', userId: null })
  })

  it('keep a user only for a link or confirmation, as the table checks', async () => {
    const ann = await user('ann')
    await expect(makeState(getDb(), { intent: 'link', userId: null, next: '/', ip: null })).rejects.toThrow(
      /oidc_states_check/,
    )
    await expect(makeState(getDb(), { intent: 'sign-in', userId: ann.id, next: '/', ip: null })).rejects.toThrow(
      /oidc_states_check/,
    )
    await expect(
      raw`insert into oidc_states (state_hash, intent, user_id, code_verifier, nonce, next, expires_at)
        values ('\\x01', 'logout', ${ann.id}, 'v', 'n', '/', now())`,
    ).rejects.toThrow(/oidc_states_intent_check/)
  })

  it('send an over-long next to the default page', async () => {
    const back = async (next: string) => {
      const made = await makeState(getDb(), { intent: 'sign-in', userId: null, next, ip: null })
      return (await takeState(getDb(), made.state, null))?.next
    }
    const longest = `/${'a'.repeat(MAX_NEXT_LENGTH - 1)}`
    expect(await back(longest)).toBe(longest)
    expect(await back(`${longest}a`)).toBe('/library')
  })

  it('are counted per IP since a time, for the rate limit', async () => {
    const since = new Date(Date.now() - 60_000)
    await makeState(getDb(), { intent: 'sign-in', userId: null, next: '/', ip: '192.0.2.1' })
    await makeState(getDb(), { intent: 'sign-in', userId: null, next: '/', ip: '192.0.2.1' })
    await makeState(getDb(), { intent: 'sign-in', userId: null, next: '/', ip: '192.0.2.2' })
    expect(await stateTimes(getDb(), '192.0.2.1', since)).toHaveLength(2)
    expect(await stateTimes(getDb(), '192.0.2.1', new Date(Date.now() + 1000))).toHaveLength(0)
  })

  it('are swept an hour after they were made', async () => {
    await makeState(getDb(), { intent: 'sign-in', userId: null, next: '/', ip: null })
    await makeState(getDb(), { intent: 'sign-in', userId: null, next: '/old', ip: null })
    await raw`update oidc_states set created_at = now() - interval '61 minutes' where next = '/old'`
    await sweepStates(getDb())
    expect(await raw`select next from oidc_states`).toEqual([{ next: '/' }])
  })

  it('go with their user', async () => {
    const ann = await user('ann')
    await makeState(getDb(), { intent: 'link', userId: ann.id, next: '/account', ip: null })
    await raw`delete from users where id = ${ann.id}`
    expect(await raw`select 1 from oidc_states`).toHaveLength(0)
  })
})

describe('identities', () => {
  it('link an account, and are found by issuer and subject with the account’s standing', async () => {
    const ann = await user('ann')
    expect(await findIdentity(getDb(), ISSUER, 'sub-ann')).toBeNull()
    expect(
      await linkIdentity(getDb(), {
        userId: ann.id,
        issuer: ISSUER,
        subject: 'sub-ann',
        email: 'ann@idp.test',
        via: 'account',
      }),
    ).toBe('linked')
    expect(await findIdentity(getDb(), ISSUER, 'sub-ann')).toMatchObject({
      userId: ann.id,
      username: 'ann',
      role: 'member',
      disabled: false,
      issuer: ISSUER,
      subject: 'sub-ann',
      email: 'ann@idp.test',
      lastUsedAt: null,
    })
    expect(await findIdentity(getDb(), 'https://other.test', 'sub-ann')).toBeNull()
    await raw`update users set disabled_at = now() where id = ${ann.id}`
    expect((await findIdentity(getDb(), ISSUER, 'sub-ann'))?.disabled).toBe(true)
  })

  it('belong to one account: linking one another account holds is refused', async () => {
    const ann = await user('ann')
    const bob = await user('bob')
    await linkIdentity(getDb(), { userId: ann.id, issuer: ISSUER, subject: 'sub-ann', email: null, via: 'account' })
    expect(
      await linkIdentity(getDb(), { userId: bob.id, issuer: ISSUER, subject: 'sub-ann', email: null, via: 'account' }),
    ).toBe('taken')
    expect(
      await linkIdentity(getDb(), { userId: ann.id, issuer: ISSUER, subject: 'sub-ann', email: null, via: 'account' }),
    ).toBe('linked')
  })

  it('are one per account per provider', async () => {
    const ann = await user('ann')
    await linkIdentity(getDb(), { userId: ann.id, issuer: ISSUER, subject: 'one', email: null, via: 'account' })
    expect(
      await linkIdentity(getDb(), { userId: ann.id, issuer: ISSUER, subject: 'two', email: null, via: 'account' }),
    ).toBe('already')
    expect(
      await linkIdentity(getDb(), {
        userId: ann.id,
        issuer: 'https://other.test',
        subject: 'two',
        email: null,
        via: 'account',
      }),
    ).toBe('linked')
  })

  it('list an account’s identities, oldest first, and record their use', async () => {
    const ann = await user('ann')
    await linkIdentity(getDb(), {
      userId: ann.id,
      issuer: ISSUER,
      subject: 'one',
      email: 'ann@idp.test',
      via: 'account',
    })
    await linkIdentity(getDb(), {
      userId: ann.id,
      issuer: 'https://other.test',
      subject: 'two',
      email: null,
      via: 'account',
    })
    await raw`update user_identities set created_at = now() - interval '1 day' where subject = 'one'`
    const found = await findIdentity(getDb(), ISSUER, 'one')
    await touchIdentity(getDb(), found?.id ?? '')
    const listed = await identitiesOf(getDb(), ann.id)
    expect(listed.map((i) => [i.issuer, i.subject, i.email])).toEqual([
      [ISSUER, 'one', 'ann@idp.test'],
      ['https://other.test', 'two', null],
    ])
    expect(listed[0]?.lastUsedAt).toBeInstanceOf(Date)
    expect(listed[1]?.lastUsedAt).toBeNull()
    expect(listed[0]?.createdAt).toBeInstanceOf(Date)
  })

  it('unlink only the account’s own', async () => {
    const ann = await user('ann')
    const bob = await user('bob')
    await linkIdentity(getDb(), { userId: ann.id, issuer: ISSUER, subject: 'one', email: null, via: 'account' })
    expect(await unlinkIdentity(getDb(), bob.id, ISSUER)).toBe(false)
    expect(await unlinkIdentity(getDb(), ann.id, ISSUER)).toBe(true)
    expect(await identitiesOf(getDb(), ann.id)).toEqual([])
  })

  it('say how they were linked, and become linked with the password when linked again from the account page', async () => {
    const ann = await user('ann')
    await linkIdentity(getDb(), { userId: ann.id, issuer: ISSUER, subject: 'one', email: null, via: 'email' })
    expect(await findIdentity(getDb(), ISSUER, 'one')).toMatchObject({ via: 'email' })
    expect(
      await linkIdentity(getDb(), { userId: ann.id, issuer: ISSUER, subject: 'one', email: null, via: 'email' }),
    ).toBe('linked')
    expect(await findIdentity(getDb(), ISSUER, 'one')).toMatchObject({ via: 'email' })
    const bob = await user('bob')
    expect(
      await linkIdentity(getDb(), { userId: bob.id, issuer: ISSUER, subject: 'one', email: null, via: 'account' }),
    ).toBe('taken')
    expect(await findIdentity(getDb(), ISSUER, 'one')).toMatchObject({ userId: ann.id, via: 'email' })
    await linkIdentity(getDb(), { userId: ann.id, issuer: ISSUER, subject: 'one', email: null, via: 'account' })
    expect(await findIdentity(getDb(), ISSUER, 'one')).toMatchObject({ via: 'account' })
  })

  it('go with their user', async () => {
    const ann = await user('ann')
    await linkIdentity(getDb(), { userId: ann.id, issuer: ISSUER, subject: 'one', email: null, via: 'account' })
    await raw`delete from users where id = ${ann.id}`
    expect(await raw`select 1 from user_identities`).toHaveLength(0)
  })

  it('keep the issuer, subject and email to the table’s lengths', async () => {
    const ann = await user('ann')
    await expect(
      linkIdentity(getDb(), { userId: ann.id, issuer: ISSUER, subject: 's'.repeat(256), email: null, via: 'account' }),
    ).rejects.toThrow(/user_identities_subject_check/)
    await expect(
      linkIdentity(getDb(), { userId: ann.id, issuer: '', subject: 's', email: null, via: 'account' }),
    ).rejects.toThrow(/user_identities_issuer_check/)
  })
})
