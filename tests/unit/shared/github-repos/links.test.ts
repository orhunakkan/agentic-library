import { describe, expect, it } from 'vitest'
import { repoHref, repoRawHref } from '~/shared/github-repos/links'

describe('the addresses', () => {
  it('builds the viewer’s and the raw endpoint’s', () => {
    expect(repoHref('r1')).toBe('/account/repos/r1')
    expect(repoHref('r1', 'docs/My Notes.md')).toBe('/account/repos/r1?path=docs%2FMy+Notes.md')
    expect(repoHref('r1', 'README.md', 'code')).toBe('/account/repos/r1?path=README.md&view=code')
    expect(repoHref('r1', 'a.md', 'preview', 'user-content-x y')).toBe('/account/repos/r1?path=a.md#user-content-x%20y')
    expect(repoRawHref('r1', 'img/a b.png')).toBe('/account/repos/r1/raw?path=img%2Fa+b.png')
  })
})
