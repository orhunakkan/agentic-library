import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readFeed } from '~/server/feeds/parse'

const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/feeds/${name}`, import.meta.url)))
const bytes = (text: string) => new TextEncoder().encode(text)

const rss = (items: string, channel = '<title>Feed</title><link>https://site.example.com/</link>') =>
  bytes(`<?xml version="1.0"?><rss version="2.0"><channel>${channel}${items}</channel></rss>`)

describe('readFeed', () => {
  it('reads an RSS 2.0 feed, with CDATA, entities and relative links', () => {
    const feed = readFeed(fixture('rss2.xml'), 'application/rss+xml', 'https://notes.example.com/feed.xml')
    expect(feed?.title).toBe('Notes & Letters')
    expect(feed?.siteUrl).toBe('https://notes.example.com/')
    expect(feed?.items[0]).toEqual({
      guid: 'post-1',
      url: 'https://notes.example.com/posts/tea',
      title: 'Tea & toast',
      author: 'Ann Lee',
      summary: 'On the making of tea & toast.',
      publishedAt: new Date('2026-12-07T10:00:00Z'),
    })
  })

  it('falls back to the link for a missing guid, the full text for a summary, and null for a bad date', () => {
    const second = readFeed(fixture('rss2.xml'), null, 'https://notes.example.com/feed.xml')?.items[1]
    expect(second).toMatchObject({
      guid: 'https://notes.example.com/posts/second',
      summary: 'Only the full text.',
      author: '',
      publishedAt: null,
    })
  })

  it('titles a post without one from its summary, and hashes title and date for a missing guid and link', () => {
    const third = readFeed(fixture('rss2.xml'), null, 'https://notes.example.com/feed.xml')?.items[2]
    const summary =
      'A post with no title and no link, whose summary is long enough that its first eighty characters make the title.'
    expect(third?.url).toBeNull()
    expect(third?.title).toBe(summary.slice(0, 80))
    expect(third?.guid).toBe(
      createHash('sha256')
        .update(`${summary.slice(0, 80)}\n2026-12-06T09:00:00.000Z`)
        .digest('hex'),
    )
  })

  it('drops a javascript: link and keeps the post', () => {
    const sneaky = readFeed(fixture('rss2.xml'), null, 'https://notes.example.com/feed.xml')?.items[3]
    expect(sneaky).toMatchObject({ guid: 'sneaky-1', title: 'Sneaky', url: null })
  })

  it('drops links to private addresses and to Folio itself', () => {
    const feed = readFeed(
      rss(
        '<item><title>a</title><link>http://127.0.0.1/x</link></item>' +
          '<item><title>b</title><link>http://localhost:8080/x</link></item>' +
          '<item><title>c</title><link>https://agenticlibrary.app/books</link></item>',
      ),
      null,
      'https://site.example.com/feed',
    )
    expect(feed?.items.map((item) => item.url)).toEqual([null, null, null])
  })

  it('reads an RSS 1.0 (RDF) feed', () => {
    const feed = readFeed(fixture('rss1.rdf'), 'application/rdf+xml', 'https://rdf.example.org/index.rdf')
    expect(feed).toEqual({
      title: 'RDF Weekly',
      siteUrl: 'https://rdf.example.org/',
      items: [
        {
          guid: 'https://rdf.example.org/1',
          url: 'https://rdf.example.org/1',
          title: 'Issue one',
          author: 'Cy Park',
          summary: 'The first issue.',
          publishedAt: new Date('2026-12-01T08:00:00Z'),
        },
      ],
    })
  })

  it('reads an Atom feed, choosing the alternate link and the published date', () => {
    const feed = readFeed(fixture('atom.xml'), 'application/atom+xml', 'https://atom.example.net/feed.xml')
    expect(feed?.title).toBe('Atom & Eve')
    expect(feed?.siteUrl).toBe('https://atom.example.net/')
    expect(feed?.items).toEqual([
      {
        guid: 'urn:uuid:entry-1',
        url: 'https://atom.example.net/entries/1',
        title: 'An entry',
        author: 'Bo Ray',
        summary: 'Short entry.',
        publishedAt: new Date('2026-11-30T12:00:00Z'),
      },
      {
        guid: 'urn:uuid:entry-2',
        url: 'https://atom.example.net/entries/2',
        title: 'Updated only',
        author: '',
        summary: '',
        publishedAt: new Date('2026-12-02T00:00:00Z'),
      },
    ])
  })

  it('reads a JSON Feed', () => {
    const feed = readFeed(fixture('feed.json'), 'application/feed+json', 'https://json.example.io/feed.json')
    expect(feed?.title).toBe("Jay's JSON")
    expect(feed?.siteUrl).toBe('https://json.example.io/')
    expect(feed?.items).toEqual([
      {
        guid: '1',
        url: 'https://json.example.io/1',
        title: 'First JSON item',
        author: 'Di Wu',
        summary: 'A summary.',
        publishedAt: new Date('2026-12-01T00:00:00Z'),
      },
      {
        guid: '2',
        url: 'https://json.example.io/2',
        title: 'Text only, no title.',
        author: '',
        summary: 'Text only, no title.',
        publishedAt: new Date('2026-12-03T00:00:00Z'),
      },
    ])
  })

  it('decodes a feed in the charset its XML declaration names', () => {
    const feed = readFeed(fixture('latin1.xml'), 'text/xml', 'https://latin.example.com/feed')
    expect(feed?.title).toBe('Café crème')
    expect(feed?.items[0]?.title).toBe('Naïve résumé')
  })

  it('prefers the charset in the content type', () => {
    const latin = new Uint8Array([
      ...bytes('<rss version="2.0"><channel><title>Caf'),
      0xe9,
      ...bytes('</title></channel></rss>'),
    ])
    expect(readFeed(latin, 'application/rss+xml; charset=iso-8859-1', 'https://e.example.com/f')?.title).toBe('Café')
  })

  it('names a feed without a title after its site, or its own address', () => {
    expect(
      readFeed(rss('', '<link>https://www.site.example.com/</link>'), null, 'https://x.example.com/f')?.title,
    ).toBe('www.site.example.com')
    expect(readFeed(rss('<item><title>a</title></item>', ''), null, 'https://x.example.com/f')).toMatchObject({
      title: 'x.example.com',
      siteUrl: null,
    })
  })

  it('cuts long titles, summaries and authors', () => {
    const long = 'word '.repeat(400)
    const feed = readFeed(
      rss(
        `<item><title>${long}</title><guid>${'g'.repeat(3000)}</guid><description>${long}</description><author>${'a'.repeat(300)}</author></item>`,
        `<title>${long}</title>`,
      ),
      null,
      'https://site.example.com/feed',
    )
    const item = feed?.items[0]
    expect([...(feed?.title ?? '')].length).toBeLessThanOrEqual(300)
    expect([...(item?.title ?? '')].length).toBeLessThanOrEqual(500)
    expect([...(item?.summary ?? '')].length).toBeLessThanOrEqual(600)
    expect(item?.author.length).toBeLessThanOrEqual(200)
    expect(item?.guid).toBe(createHash('sha256').update('g'.repeat(3000)).digest('hex'))
  })

  it('keeps a guid of up to 2,000 bytes, and keys a longer one by its SHA-256, so it fits the table’s index', () => {
    const guidOf = (guid: string) =>
      readFeed(rss(`<item><title>t</title><guid>${guid}</guid></item>`), null, 'https://e.example.com/f')?.items[0]
        ?.guid
    expect(guidOf('g'.repeat(2000))).toBe('g'.repeat(2000))
    expect(guidOf('é'.repeat(1001))).toBe(createHash('sha256').update('é'.repeat(1001)).digest('hex'))
  })

  it('reads at most the first 200 items', () => {
    const items = Array.from({ length: 250 }, (_, i) => `<item><title>t${i}</title><guid>g${i}</guid></item>`).join('')
    const feed = readFeed(rss(items), null, 'https://site.example.com/feed')
    expect(feed?.items).toHaveLength(200)
    expect(feed?.items[199]?.guid).toBe('g199')
  })

  it('drops NUL characters, which Postgres can’t store in text', () => {
    const json = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'Nu\u0000ll',
      items: [
        {
          id: 'a\u0000b',
          title: 'Ti\u0000tle',
          summary: 'Su\u0000m',
          url: 'https://e.example.com/1',
          authors: [{ name: 'A\u0000n' }],
        },
      ],
    })
    const feed = readFeed(bytes(json), 'application/feed+json', 'https://e.example.com/feed.json')
    expect(feed?.title).toBe('Null')
    expect(feed?.items[0]).toMatchObject({ guid: 'ab', title: 'Title', summary: 'Sum', author: 'An' })
    expect(JSON.stringify(feed)).not.toContain('\\u0000')
  })

  it('answers null for what is not a feed', () => {
    expect(
      readFeed(bytes('<!doctype html><html><body>Hi</body></html>'), 'text/html', 'https://e.example.com/'),
    ).toBeNull()
    expect(readFeed(bytes('not xml at all'), null, 'https://e.example.com/')).toBeNull()
    expect(readFeed(bytes('{"hello": "world"}'), 'application/json', 'https://e.example.com/')).toBeNull()
    expect(readFeed(new Uint8Array(), null, 'https://e.example.com/')).toBeNull()
  })

  it('keeps entities declared in a DOCTYPE unexpanded', () => {
    const feed = readFeed(
      bytes(
        '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]>' +
          '<rss version="2.0"><channel><title>&b;</title><item><title>x</title><guid>1</guid></item></channel></rss>',
      ),
      null,
      'https://e.example.com/',
    )
    expect(feed?.title.length ?? 0).toBeLessThan(20)
  })
})
