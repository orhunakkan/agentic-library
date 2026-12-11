import { describe, expect, it } from 'vitest'
import { ROLE_NAMES, roleChangedText } from '~/client/features/admin/role-names'
import { ROLES } from '~/shared/permissions'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

describe('ROLE_NAMES', () => {
  it('names every role, in English and in the pseudo-locale', () => {
    const english = testI18n('en')
    expect(ROLES.map((role) => english._(ROLE_NAMES[role]))).toEqual(['Admin', 'Auditor', 'Member'])
    const pseudo = testI18n('en-XA')
    for (const role of ROLES) expect(pseudo._(ROLE_NAMES[role])).not.toBe(english._(ROLE_NAMES[role]))
  })
})

describe('roleChangedText', () => {
  it('says what an account is now, as a whole sentence, in English and in the pseudo-locale', () => {
    const english = testI18n('en')
    expect(ROLES.map((role) => english._(roleChangedText(role, 'ada')))).toEqual([
      'ada is now an admin.',
      'ada is now an auditor.',
      'ada is now a member.',
    ])
    const pseudo = testI18n('en-XA')
    expect(untranslatedWords(ROLES.map((role) => pseudo._(roleChangedText(role, 'ādā'))))).toEqual([])
  })
})
