import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  type ArticleProblem,
  agoText,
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
import { byteSize } from '~/client/lib/byte-size'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')
/** A message as an English page shows it. */
const say = (message: MessageDescriptor) => english._(message)
/** Each value of a table of messages, as an English page shows it. */
const sayAll = (messages: Record<string, MessageDescriptor>) =>
  Object.fromEntries(Object.entries(messages).map(([key, message]) => [key, say(message)]))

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
    expect(say(articleProblemText(code as ArticleProblem))).toBe(sentence),
  )
  it('says the limit it is given', () => {
    expect(say(articleProblemText('quota', { max: 500, size: String }))).toBe(
      'You have 500 saved articles, the most an account can keep. Delete one to save another.',
    )
    expect(say(articleProblemText('quota', { max: 3, size: String }))).toBe(
      'You have 3 saved articles, the most an account can keep. Delete one to save another.',
    )
    expect(say(articleProblemText('quota'))).toBe(
      'You have as many saved articles as an account can keep. Delete one to save another.',
    )
  })
  it('names the article text cap the server refused at', () => {
    expect(
      say(articleProblemText('article_too_large', { max: 1024 ** 2, size: (bytes) => byteSize(english, bytes) })),
    ).toBe('This article is over 1 MB of text, the most an article can hold.')
    expect(
      say(articleProblemText('article_too_large', { max: 512 * 1024, size: (bytes) => byteSize(english, bytes) })),
    ).toBe('This article is over 512 KB of text, the most an article can hold.')
    expect(say(articleProblemText('article_too_large'))).toBe('This article has more text than an article can hold.')
  })
  it('says when to try again, at a time in the page’s locale', () => {
    expect(say(articleProblemText('limited', { retryAt: '2026-11-21T14:05:00Z', timeZone: 'UTC', size: String }))).toBe(
      'You’ve saved a lot in the last hour. Try again after 14:05.',
    )
    expect(say(articleProblemText('limited'))).toBe('You’ve saved a lot in the last hour. Try again later.')
  })
})

describe('the page’s lines', () => {
  it('says archiving keeps an article’s highlights and notes', () => {
    expect(say(INTRO)).toContain(' Archive an article when you’re done with it; it keeps its highlights and notes. ')
  })
  it('tells an Android reader about the share menu', () => {
    expect(say(INTRO)).toMatch(
      / On Android, you can also share a page to Folio from the share menu once Folio is installed\. /,
    )
  })
  it('says newsletters can be emailed to the reader’s Folio address', () => {
    expect(say(INTRO)).toMatch(
      / Newsletters emailed to your Folio address, where this server offers one, are saved here too\. /,
    )
  })
  it('points to the Feed page for following a site', () => {
    expect(say(INTRO)).toMatch(/ Or follow a site’s feed on the Feed page\.$/)
  })
  it('offers Retry only where it may work', () => {
    expect(canRetry('unavailable')).toBe(true)
    expect(canRetry('failed')).toBe(true)
    expect(canRetry('blocked')).toBe(false)
  })
  it('counts', () => {
    expect(say(countText(4, 20, 'en'))).toBe('4 of 20 articles')
    expect(say(countText(0, 1, 'en'))).toBe('0 of 1 article')
    expect(say(countText(1200, 2000, 'en'))).toBe('1200 of 2000 articles')
  })
  it('steps through the save', () => {
    expect(say(progressText({ stage: 'fetching' }))).toBe('Fetching the page…')
    expect(say(progressText({ stage: 'reading' }))).toBe('Finding the article…')
    expect(say(progressText({ stage: 'pictures', done: 3, total: 12 }))).toBe('Saving pictures… 3 of 12')
    expect(say(progressText({ stage: 'saving' }))).toBe('Saving…')
  })
  it('says what was left out', () => {
    expect(say(savedText(0, 0, 'en'))).toBe('Saved.')
    expect(say(savedText(2, 0, 'en'))).toBe('Saved, without 2 pictures that couldn’t be fetched.')
    expect(say(savedText(1, 0, 'en'))).toBe('Saved, without 1 picture that couldn’t be fetched.')
    expect(say(savedText(0, 3, 'en'))).toBe('Saved, without 3 pictures past the 40 an article keeps.')
    expect(say(savedText(2, 3, 'en'))).toBe(
      'Saved, without 5 pictures: 2 couldn’t be fetched, and 3 were past the 40 an article keeps.',
    )
    expect(say(savedText(1200, 0, 'en'))).toBe('Saved, without 1200 pictures that couldn’t be fetched.')
    expect(say(savedText(0, 1200, 'en'))).toBe('Saved, without 1200 pictures past the 40 an article keeps.')
    expect(say(savedText(1000, 1200, 'en'))).toBe(
      'Saved, without 2200 pictures: 1000 couldn’t be fetched, and 1200 were past the 40 an article keeps.',
    )
  })
  it('describes a card', () => expect(say(cardLine('example.com', 1840))).toBe('From example.com · 8 min read'))
})

describe('the inbox and the archive', () => {
  it('labels each tab with its count', () => {
    expect(say(viewLabel('inbox', 12))).toBe('Inbox (12)')
    expect(say(viewLabel('archive', 40))).toBe('Archive (40)')
    expect(say(viewLabel('archive', 0))).toBe('Archive (0)')
  })
  it('says what an empty tab holds', () => {
    expect(say(EMPTY_INBOX)).toBe('Nothing in your inbox. Articles you save land here.')
    expect(say(EMPTY_ARCHIVE)).toBe('Nothing archived yet. Archive an article when you’re done with it.')
  })
  it('names each read state', () => {
    expect(sayAll(READ_STATE_TEXT)).toEqual({ unread: 'Unread', started: 'Started', read: 'Read' })
  })
  it('says what each button did', () => {
    expect(sayAll(DONE_TEXT)).toEqual({
      deleted: 'Article deleted.',
      archived: 'Archived.',
      unarchived: 'Moved to your inbox.',
      read: 'Marked as read.',
      unread: 'Marked as unread.',
      'mail-on': 'Your Folio email address is ready.',
      'mail-new': 'Your new address is ready. The old one no longer works.',
      'mail-off': 'Your Folio email address is off. Mail already waiting stays until you save or discard it.',
      'summary-on': 'New articles you save will be summarised.',
      'summary-off': 'New articles are no longer summarised or put on your shelves. What you have stays as it is.',
      summarising: 'Your model is summarising the article. Open this page again in a moment to read it.',
      summarised: 'This article has its summary already.',
      shelved: 'Added to the shelf.',
      'shelves-dismissed': 'Suggestions dismissed.',
      'file-on':
        'Articles summarised from now on will go on the suggested shelves you already have. Earlier suggestions still wait for you.',
      'file-off': 'New articles are no longer put on your shelves. Those filed already stay there.',
      unshelved: 'Taken off the shelf.',
    })
  })
})

describe('agoText', () => {
  const now = Date.parse('2026-12-09T12:00:00Z')
  const ago = (minutes: number) => say(agoText('en', new Date(now - minutes * 60_000).toISOString(), now))

  it('says how long ago, in the largest unit that fits', () => {
    expect([ago(0), ago(1), ago(5), ago(60), ago(180), ago(60 * 24), ago(60 * 72)]).toEqual([
      'just now',
      '1 minute ago',
      '5 minutes ago',
      '1 hour ago',
      '3 hours ago',
      '1 day ago',
      '3 days ago',
    ])
  })

  it('writes a thousand days or more without grouping, as it did before translation', () => {
    expect(ago(60 * 24 * 1200)).toBe('1200 days ago')
  })

  it('takes now as now when it isn’t given', () => {
    expect(say(agoText('en', new Date().toISOString()))).toBe('just now')
  })
})

describe('the messages in the pseudo-locale', () => {
  const problems: ArticleProblem[] = [
    'empty',
    'too_long',
    'not_url',
    'scheme',
    'port',
    'credentials',
    'private_host',
    'blocked',
    'own_site',
    'page_not_found',
    'refused',
    'not_html',
    'too_large',
    'too_many_redirects',
    'no_article',
    'exists',
    'expired',
    'busy',
    'unavailable',
    'signed_out',
    'failed',
    'quota',
    'limited',
    'article_too_large',
  ]
  const messages: MessageDescriptor[] = [
    ...problems.map((problem) => articleProblemText(problem)),
    articleProblemText('quota', { max: 500, size: String }),
    articleProblemText('article_too_large', { max: 2048, size: (bytes) => byteSize(pseudo, bytes) }),
    articleProblemText('limited', { retryAt: '2026-11-21T14:05:00Z', locale: 'en-XA', size: String }),
    INTRO,
    EMPTY_INBOX,
    EMPTY_ARCHIVE,
    countText(1, 1, 'en-XA'),
    countText(3, 20, 'en-XA'),
    ...(['fetching', 'reading', 'saving'] as const).map((stage) => progressText({ stage })),
    progressText({ stage: 'pictures', done: 1, total: 2 }),
    savedText(0, 0, 'en-XA'),
    savedText(1, 0, 'en-XA'),
    savedText(0, 2, 'en-XA'),
    savedText(1, 2, 'en-XA'),
    cardLine('ñéŵŝ.éxàmṕłé', 900),
    viewLabel('inbox', 2),
    viewLabel('archive', 1),
    ...[0, 1, 5, 60, 180, 1440, 4320].map((minutes) =>
      agoText('en-XA', '2026-12-09T12:00:00Z', Date.parse('2026-12-09T12:00:00Z') + minutes * 60_000),
    ),
    ...Object.values(READ_STATE_TEXT),
    ...Object.values(DONE_TEXT),
  ]

  it('leaves no English', () => {
    expect(
      untranslatedWords(
        messages.map((message) => pseudo._(message)),
        ['Folio'],
      ),
    ).toEqual([])
  })
})
