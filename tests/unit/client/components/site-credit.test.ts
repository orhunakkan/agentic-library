import { describe, expect, it } from 'vitest'
import { SITE_CREDIT } from '~/client/components/site-credit'

describe('SITE_CREDIT', () => {
  it('describes private uploads and generated covers', () => {
    expect(SITE_CREDIT.message).toContain('private to your account')
  })
})
