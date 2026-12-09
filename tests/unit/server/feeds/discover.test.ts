import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { feedLinks } from '~/server/feeds/discover'

const page = readFileSync(new URL('../../../fixtures/feeds/page.html', import.meta.url), 'utf8')

describe('feedLinks', () => {
  it('lists the RSS, Atom and JSON Feed links a page offers, resolved, checked and in page order, at most 5', () => {
    expect(feedLinks(page, 'https://site.example.com/blog/')).toEqual([
      'https://site.example.com/feed.xml',
      'https://site.example.com/atom.xml',
      'https://site.example.com/blog/feed.json',
      'https://site.example.com/comments.xml',
      'https://site.example.com/more1.xml',
    ])
  })

  it('answers nothing for a page without feed links', () => {
    expect(feedLinks('<html><head><link rel="alternate" href="/fr/"></head></html>', 'https://e.example.com/')).toEqual(
      [],
    )
    expect(feedLinks('', 'https://e.example.com/')).toEqual([])
  })

  it('matches the type without regard to case or parameters', () => {
    const html =
      '<link rel="Alternate" type="Application/RSS+XML; charset=utf-8" href="/a.xml"><link rel="alternate" type="application/json" href="/b.json">'
    expect(feedLinks(html, 'https://e.example.com/')).toEqual(['https://e.example.com/a.xml'])
  })
})
