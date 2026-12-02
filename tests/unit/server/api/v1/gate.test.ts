import { describe, expect, it } from 'vitest'
import { absolute } from '~/server/api/v1/gate'
import { getConfig } from '~/server/config'

describe('absolute', () => {
  it('puts the app’s origin before a path, so a client outside the browser can open it', () => {
    expect(absolute('/read/pride-and-prejudice/chapter-3/2')).toBe(
      `${getConfig().appOrigin}/read/pride-and-prejudice/chapter-3/2`,
    )
  })
})
