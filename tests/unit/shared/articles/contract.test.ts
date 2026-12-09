import { describe, expect, it } from 'vitest'
import { isMailArticle, MAIL_ARTICLE_PREFIX, mailArticleUrl, siteOf } from '~/shared/articles/contract'

describe('siteOf', () => {
  it('is the host without www.', () => {
    expect(siteOf('https://www.Example.com/a')).toBe('example.com')
    expect(siteOf('http://127.0.0.1:3100/x')).toBe('127.0.0.1')
  })
  it('is empty for what isn’t an address', () => expect(siteOf('not a url')).toBe(''))
  it('is Email for an emailed newsletter', () => expect(siteOf('mid:issue-42@weekly.example')).toBe('Email'))
})

describe('emailed newsletters', () => {
  it('are addressed by the RFC 2392 URL of their message', () => {
    expect(MAIL_ARTICLE_PREFIX).toBe('mid:')
    expect(mailArticleUrl('issue-42@weekly.example')).toBe('mid:issue-42@weekly.example')
  })

  it('are told from web articles by that prefix, in any case', () => {
    expect(isMailArticle('mid:issue-42@weekly.example')).toBe(true)
    expect(isMailArticle('MID:issue-42@weekly.example')).toBe(true)
    expect(isMailArticle('https://weekly.example/mid:42')).toBe(false)
  })
})
