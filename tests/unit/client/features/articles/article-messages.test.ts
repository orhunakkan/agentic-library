import { describe, expect, it } from 'vitest'
import {
  type ArticleProblem,
  articleProblemText,
  canRetry,
  cardLine,
  countText,
  DONE_TEXT,
  EMPTY_ARCHIVE,
  EMPTY_INBOX,
  INTRO,
  progressText,
  READ_STATE_TEXT,
  savedText,
  viewLabel,
} from '~/client/features/articles/article-messages'

describe('articleProblemText', () => {
  const sentences: Record<Exclude<ArticleProblem, 'quota' | 'limited' | 'article_too_large'>, string> = {
    empty: 'Paste an article’s address.',
    too_long: 'That address is too long.',
    not_url: 'That isn’t a web address. Paste one like https://example.com/a-long-read.',
    scheme: 'Only http and https addresses can be saved.',
    port: 'Folio only opens addresses on the usual web ports.',
    credentials: 'Remove the name and password from the address, then try again.',
    private_host: 'Folio can’t open addresses on a private network.',
    blocked: 'Folio can’t open addresses on a private network.',
    own_site: 'That’s a Folio address. Open it in Folio instead.',
    page_not_found: 'That site has no page at that address.',
    refused: 'That site didn’t let Folio in. It may need a sign-in, or block apps like Folio.',
    not_html: 'That address isn’t a web page. To read a PDF or EPUB, import it on My books.',
    too_large: 'That page is too large to save (over 5 MB).',
    too_many_redirects: 'That address redirects too many times.',
    no_article: 'Folio couldn’t find an article on that page. It may need a sign-in, or be mostly pictures or video.',
    exists: 'You’ve already saved this article.',
    expired: 'That took too long. Save it again.',
    busy: 'Folio is fetching a lot of pages right now. Try again in a minute.',
    unavailable: 'Couldn’t reach that site. Check the address and try again.',
    signed_out: 'You’re signed out. Sign in again to save articles.',
    failed: 'Something went wrong. Try again.',
  }
  it.each(Object.entries(sentences))('%s', (code, sentence) =>
    expect(articleProblemText(code as ArticleProblem)).toBe(sentence),
  )
  it('says the limit it is given', () => {
    expect(articleProblemText('quota', { max: 500 })).toBe(
      'You have 500 saved articles, the most an account can keep. Delete one to save another.',
    )
    expect(articleProblemText('quota', { max: 3 })).toBe(
      'You have 3 saved articles, the most an account can keep. Delete one to save another.',
    )
    expect(articleProblemText('quota')).toBe(
      'You have as many saved articles as an account can keep. Delete one to save another.',
    )
  })
  it('names the article text cap the server refused at', () => {
    expect(articleProblemText('article_too_large', { max: 1024 ** 2 })).toBe(
      'This article is over 1 MB of text, the most an article can hold.',
    )
    expect(articleProblemText('article_too_large', { max: 512 * 1024 })).toBe(
      'This article is over 512 KB of text, the most an article can hold.',
    )
    expect(articleProblemText('article_too_large')).toBe('This article has more text than an article can hold.')
  })
  it('says when to try again', () => {
    expect(articleProblemText('limited', { retryAt: '2026-11-21T14:05:00Z', timeZone: 'UTC' })).toBe(
      'You’ve saved a lot in the last hour. Try again after 14:05.',
    )
    expect(articleProblemText('limited')).toBe('You’ve saved a lot in the last hour. Try again later.')
  })
})

describe('the page’s lines', () => {
  it('says archiving keeps an article’s highlights and notes', () => {
    expect(INTRO).toContain(' Archive an article when you’re done with it; it keeps its highlights and notes. ')
  })
  it('tells an Android reader about the share menu', () => {
    expect(INTRO).toMatch(
      / On Android, you can also share a page to Folio from the share menu once Folio is installed\. /,
    )
  })
  it('says newsletters can be emailed to the reader’s Folio address', () => {
    expect(INTRO).toMatch(
      / Newsletters emailed to your Folio address, where this server offers one, are saved here too\. /,
    )
  })
  it('points to the Feed page for following a site', () => {
    expect(INTRO).toMatch(/ Or follow a site’s feed on the Feed page\.$/)
  })
  it('offers Retry only where it may work', () => {
    expect(canRetry('unavailable')).toBe(true)
    expect(canRetry('failed')).toBe(true)
    expect(canRetry('blocked')).toBe(false)
  })
  it('counts', () => {
    expect(countText(4, 20)).toBe('4 of 20 articles')
    expect(countText(0, 1)).toBe('0 of 1 article')
  })
  it('steps through the save', () => {
    expect(progressText({ stage: 'fetching' })).toBe('Fetching the page…')
    expect(progressText({ stage: 'reading' })).toBe('Finding the article…')
    expect(progressText({ stage: 'pictures', done: 3, total: 12 })).toBe('Saving pictures… 3 of 12')
    expect(progressText({ stage: 'saving' })).toBe('Saving…')
  })
  it('says what was left out', () => {
    expect(savedText(0, 0)).toBe('Saved.')
    expect(savedText(2, 0)).toBe('Saved, without 2 pictures that couldn’t be fetched.')
    expect(savedText(1, 0)).toBe('Saved, without 1 picture that couldn’t be fetched.')
    expect(savedText(0, 3)).toBe('Saved, without 3 pictures past the 40 an article keeps.')
    expect(savedText(2, 3)).toBe(
      'Saved, without 5 pictures: 2 couldn’t be fetched, and 3 were past the 40 an article keeps.',
    )
  })
  it('describes a card', () => expect(cardLine('example.com', 1840)).toBe('From example.com · 8 min read'))
})

describe('the inbox and the archive', () => {
  it('labels each tab with its count', () => {
    expect(viewLabel('inbox', 12)).toBe('Inbox (12)')
    expect(viewLabel('archive', 40)).toBe('Archive (40)')
    expect(viewLabel('archive', 0)).toBe('Archive (0)')
  })
  it('says what an empty tab holds', () => {
    expect(EMPTY_INBOX).toBe('Nothing in your inbox. Articles you save land here.')
    expect(EMPTY_ARCHIVE).toBe('Nothing archived yet. Archive an article when you’re done with it.')
  })
  it('names each read state', () => {
    expect(READ_STATE_TEXT).toEqual({ unread: 'Unread', started: 'Started', read: 'Read' })
  })
  it('says what each button did', () => {
    expect(DONE_TEXT).toEqual({
      deleted: 'Article deleted.',
      archived: 'Archived.',
      unarchived: 'Moved to your inbox.',
      read: 'Marked as read.',
      unread: 'Marked as unread.',
      'mail-on': 'Your Folio email address is ready.',
      'mail-new': 'Your new address is ready. The old one no longer works.',
      'mail-off': 'Your Folio email address is off. Mail already waiting stays until you save or discard it.',
    })
  })
})
