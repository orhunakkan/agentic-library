import { describe, expect, it } from 'vitest'
import { usernameFromClaims } from '~/server/oidc/username'
import { USERNAME_PATTERN } from '~/shared/signup/signup'

const claims = (overrides: { preferredUsername?: string; email?: string; name?: string }) => ({
  preferredUsername: overrides.preferredUsername ?? null,
  email: overrides.email ?? null,
  name: overrides.name ?? null,
})
const free = async () => false
const takenOnly =
  (...taken: string[]) =>
  async (name: string) =>
    taken.includes(name)

describe('usernameFromClaims', () => {
  it('passes over names signup keeps back, such as the Users page’s new and an admin-looking one', async () => {
    expect(await usernameFromClaims(claims({ preferredUsername: 'new' }), free)).toBe('new-2')
    expect(await usernameFromClaims(claims({ preferredUsername: 'Admin' }), free)).toBe('admin-2')
    expect(await usernameFromClaims(claims({ email: 'support@y.test' }), free)).toBe('support-2')
  })

  it('uses preferred_username first, then the email’s local part, then the name', async () => {
    expect(await usernameFromClaims(claims({ preferredUsername: 'ada', email: 'x@y.test', name: 'Z' }), free)).toBe(
      'ada',
    )
    expect(await usernameFromClaims(claims({ email: 'ada.lovelace@y.test', name: 'Z' }), free)).toBe('ada-lovelace')
    expect(await usernameFromClaims(claims({ name: 'Ada Lovelace' }), free)).toBe('ada-lovelace')
  })

  it('lowercases, replaces other characters with -, and trims leading - and _', async () => {
    expect(await usernameFromClaims(claims({ preferredUsername: 'Ada_Byron+Lovelace' }), free)).toBe(
      'ada_byron-lovelace',
    )
    expect(await usernameFromClaims(claims({ preferredUsername: '__--Ada' }), free)).toBe('ada')
    expect(await usernameFromClaims(claims({ preferredUsername: 'Zoë' }), free)).toBe('zo-')
  })

  it('cuts it to 32 characters, and pads one under 3 with reader', async () => {
    expect(await usernameFromClaims(claims({ preferredUsername: 'a'.repeat(40) }), free)).toBe('a'.repeat(32))
    expect(await usernameFromClaims(claims({ preferredUsername: 'al' }), free)).toBe('alreader')
    expect(await usernameFromClaims(claims({ preferredUsername: 'x' }), free)).toBe('xreader')
  })

  it('falls through a claim that leaves nothing, to the next', async () => {
    expect(await usernameFromClaims(claims({ preferredUsername: '---', email: 'ada@y.test' }), free)).toBe('ada')
    expect(await usernameFromClaims(claims({ preferredUsername: '日本' }), free)).toBe('reader')
  })

  it('is reader with no claims to go on', async () => {
    expect(await usernameFromClaims(claims({}), free)).toBe('reader')
  })

  it('adds -2 and up on a clash, keeping within 32 characters', async () => {
    expect(await usernameFromClaims(claims({ preferredUsername: 'ada' }), takenOnly('ada'))).toBe('ada-2')
    expect(await usernameFromClaims(claims({ preferredUsername: 'ada' }), takenOnly('ada', 'ada-2', 'ada-3'))).toBe(
      'ada-4',
    )
    const long = 'a'.repeat(32)
    expect(await usernameFromClaims(claims({ preferredUsername: long }), takenOnly(long))).toBe(`${'a'.repeat(30)}-2`)
  })

  it('takes reader- and 6 random characters once -2 to -99 are all taken', async () => {
    const all = ['ada', ...Array.from({ length: 98 }, (_, i) => `ada-${i + 2}`)]
    const name = await usernameFromClaims(claims({ preferredUsername: 'ada' }), takenOnly(...all))
    expect(name).toMatch(/^reader-[a-z0-9]{6}$/)
  })

  it('always gives a name the username rules allow', async () => {
    for (const preferredUsername of ['A', '-_-x', 'x'.repeat(100), 'Ünïcödé Nämé', '_a', '9lives'])
      expect(await usernameFromClaims(claims({ preferredUsername }), free)).toMatch(USERNAME_PATTERN)
  })
})
