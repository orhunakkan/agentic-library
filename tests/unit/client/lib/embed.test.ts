import { describe, expect, it, vi } from 'vitest'
import { isEmbedded } from '~/client/lib/embed'

/** A page whose `<html>` carries `data-embed` set to `embed`, or no such attribute when it is undefined. */
function pageWith(embed: string | undefined) {
  vi.stubGlobal('document', { documentElement: { dataset: embed === undefined ? {} : { embed } } })
}

describe('isEmbedded', () => {
  it('is true when the boot script has marked the page as embedded', () => {
    pageWith('on')
    expect(isEmbedded()).toBe(true)
  })

  it('is false for any other value', () => {
    pageWith('off')
    expect(isEmbedded()).toBe(false)
    pageWith('')
    expect(isEmbedded()).toBe(false)
  })

  it('is false when the attribute is missing', () => {
    pageWith(undefined)
    expect(isEmbedded()).toBe(false)
  })
})
