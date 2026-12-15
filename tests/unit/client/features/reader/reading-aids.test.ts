import { describe, expect, it } from 'vitest'
import { rulerBand } from '~/client/features/reader/reading-aids'

const VIEW = { top: 60, bottom: 740 }

describe('rulerBand', () => {
  it('is 1.6 lines tall, centred on the place asked for', () => {
    expect(rulerBand(400, 30, VIEW)).toEqual({ top: 376, bottom: 424 })
  })

  it('stays inside the free band at its top and its bottom', () => {
    expect(rulerBand(0, 30, VIEW)).toEqual({ top: 60, bottom: 108 })
    expect(rulerBand(70, 30, VIEW)).toEqual({ top: 60, bottom: 108 })
    expect(rulerBand(900, 30, VIEW)).toEqual({ top: 692, bottom: 740 })
  })

  it('fills a free band shorter than itself', () => {
    expect(rulerBand(80, 30, { top: 60, bottom: 90 })).toEqual({ top: 60, bottom: 90 })
  })
})
