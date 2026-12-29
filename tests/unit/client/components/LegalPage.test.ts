import { describe, expect, it } from 'vitest'
import { legalHead } from '~/client/components/LegalPage'

describe('legalHead', () => {
  it('emits an absolute canonical link when appOrigin is provided', () => {
    const head = legalHead('Privacy', '/privacy', 'What Folio keeps.', 'https://agenticlibrary.app')
    expect(head.links).toEqual([{ rel: 'canonical', href: 'https://agenticlibrary.app/privacy' }])
  })

  it('omits the canonical link when appOrigin is undefined', () => {
    const head = legalHead('Privacy', '/privacy', 'What Folio keeps.', undefined)
    expect(head.links).toEqual([])
  })
})
