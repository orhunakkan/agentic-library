import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  agoMessage,
  agoText,
  bytesMessage,
  canRetry,
  countMessage,
  DOWNLOAD_FAILED_TEXT,
  downloadedMessage,
  downloadingLabel,
  externalImagesMessage,
  GONE_TEXT,
  linesMessage,
  noRoomMessage,
  noticeMessage,
  OFFLINE_LIST_TEXT,
  olderDownloadMessage,
  picturesSkippedMessage,
  REPO_MESSAGES,
  type RepoProblem,
  refLabel,
  refName,
  refreshedMessage,
  removeQuestion,
  repoProblemMessage,
  shortSha,
  sizeMessage,
  tooLargeMessage,
} from '~/client/features/github-repos/repo-messages'
import type { RepoFileNotice } from '~/shared/github-repos/contract'
import type { RepoTooLarge } from '~/shared/github-repos/offline'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')
const say = (message: MessageDescriptor) => english._(message)

const repoProblemText = (problem: RepoProblem, retryAt?: string | null, timeZone?: string) =>
  say(repoProblemMessage(problem, retryAt, { timeZone }))
const countText = (count: number) => say(countMessage(count))
const refreshedText = (changed: boolean, commit: string) => say(refreshedMessage(changed, commit))
const sizeText = (bytes: number) => say(sizeMessage(bytes))
const linesText = (lines: number) => say(linesMessage(lines))
const noticeText = (notice: RepoFileNotice) => say(noticeMessage(notice, english))
const externalImagesText = (count: number) => say(externalImagesMessage(count))
const tooLargeText = (tooLarge: RepoTooLarge) => say(tooLargeMessage(tooLarge, english))
const noRoomText = (bytes: number) => say(noRoomMessage(bytes, english))
const downloadedText = (bytes: number) => say(downloadedMessage(bytes, english))
const olderDownloadText = (commit: string) => say(olderDownloadMessage(commit))

describe('repoProblemText', () => {
  it.each<[RepoProblem, string]>([
    ['empty', 'Paste a repository’s address.'],
    ['too_long', 'That address is too long.'],
    ['not_url', 'That isn’t a web address. Paste one like https://github.com/addyosmani/agent-skills.'],
    ['not_github', 'Only github.com repositories can be added.'],
    [
      'not_repository',
      'That’s not a repository’s address. Paste the repository’s own address, like https://github.com/addyosmani/agent-skills.',
    ],
    ['not_found', 'GitHub has no public repository at that address. It may be private, renamed or deleted.'],
    ['ref_not_found', 'That repository has no branch or tag by that name.'],
    ['exists', 'You already have this repository.'],
    ['quota', 'You have 25 repositories, the most an account can keep. Remove one to add another.'],
    ['limited', 'You’ve done that a lot in the last hour. Try again later.'],
    ['busy', 'GitHub is busy or Folio’s share of it is used up. Try again in a minute.'],
    ['unavailable', 'Couldn’t reach GitHub. Try again.'],
    ['failed', 'Something went wrong. Try again.'],
    ['signed_out', 'Your session has ended. Sign in again.'],
  ])('%s', (problem, text) => {
    expect(repoProblemText(problem)).toBe(text)
  })

  it('says when to try again after GitHub’s reset', () => {
    expect(repoProblemText('busy', '2026-11-21T14:05:30Z', 'UTC')).toBe(
      'GitHub is busy or Folio’s share of it is used up. Try again after 14:05.',
    )
  })

  it('has a sentence for every problem', () => {
    for (const message of Object.values(REPO_MESSAGES)) expect(say(message)).toMatch(/\.$/)
  })

  it('offers Retry only where a second try can help', () => {
    expect(canRetry('unavailable')).toBe(true)
    expect(canRetry('failed')).toBe(true)
    expect(canRetry('not_found')).toBe(false)
    expect(canRetry('busy')).toBe(false)
  })
})

describe('the small lines', () => {
  it('names the ref', () => {
    expect(say(refLabel({ refKind: 'default' }))).toBe('Default branch')
    expect(say(refLabel({ refKind: 'branch' }))).toBe('Branch')
    expect(say(refLabel({ refKind: 'tag' }))).toBe('Tag')
    expect(say(refLabel({ refKind: 'commit' }))).toBe('Commit')
    expect(refName({ ref: null, defaultBranch: 'main' })).toBe('main')
    expect(refName({ ref: 'v1.2.0', defaultBranch: 'main' })).toBe('v1.2.0')
  })

  it('counts, refreshes and asks before removing', () => {
    expect(countText(3)).toBe('3 of 25 repositories')
    expect(shortSha('abc1234def')).toBe('abc1234')
    expect(refreshedText(true, 'def5678aaaa')).toBe('Updated to def5678.')
    expect(refreshedText(false, 'def5678aaaa')).toBe('Already up to date.')
    expect(say(removeQuestion({ owner: 'o', name: 'r' }))).toBe(
      'Remove o/r from your repositories? Your highlights in it are deleted too. Nothing changes on GitHub.',
    )
  })

  it('sizes and lines', () => {
    expect(sizeText(1)).toBe('1 byte')
    expect(sizeText(512)).toBe('512 bytes')
    expect(sizeText(88 * 1024)).toBe('88 KB')
    expect(sizeText(2.4 * 1024 * 1024)).toBe('2.4 MB')
    expect(linesText(1)).toBe('1 line')
    expect(linesText(12_412)).toBe('12,412 lines')
  })

  it('the notices', () => {
    expect(noticeText({ notice: 'too-large', size: 2.4 * 1024 * 1024 })).toBe(
      'This file is too large to show here (2.4 MB). Open it on GitHub.',
    )
    expect(noticeText({ notice: 'binary', size: 88 * 1024 })).toBe('This is a binary file (88 KB).')
    expect(noticeText({ notice: 'lfs' })).toBe('This file is stored with Git LFS, which Folio can’t show.')
    expect(noticeText({ notice: 'submodule' })).toBe(
      'This is a submodule: another repository, which Folio doesn’t open.',
    )
    expect(noticeText({ notice: 'link', target: 'x', targetPath: null })).toBe('Link to')
  })

  it('the pictures from other sites', () => {
    expect(externalImagesText(3)).toBe(
      'This file shows 3 pictures from other sites. Showing them lets those sites see your visit.',
    )
    expect(externalImagesText(1)).toBe(
      'This file shows 1 picture from other sites. Showing them lets those sites see your visit.',
    )
  })
})

describe('agoMessage', () => {
  const now = Date.parse('2026-11-21T12:00:00Z')
  const ago = (ms: number) => say(agoMessage(new Date(now - ms).toISOString(), now))

  it('says just now, minutes, hours and days, as agoText does', () => {
    for (const ms of [
      30_000,
      -5000,
      60_000,
      5 * 60_000,
      60 * 60_000,
      3 * 60 * 60_000,
      24 * 60 * 60_000,
      3 * 86_400_000,
    ])
      expect(ago(ms)).toBe(agoText(new Date(now - ms).toISOString(), now))
  })
})

describe('agoText', () => {
  const now = Date.parse('2026-11-21T12:00:00Z')
  const ago = (ms: number) => agoText(new Date(now - ms).toISOString(), now)

  it('says just now, minutes, hours and days', () => {
    expect(ago(30_000)).toBe('just now')
    expect(ago(-5000)).toBe('just now')
    expect(ago(60_000)).toBe('1 minute ago')
    expect(ago(5 * 60_000)).toBe('5 minutes ago')
    expect(ago(60 * 60_000)).toBe('1 hour ago')
    expect(ago(3 * 60 * 60_000)).toBe('3 hours ago')
    expect(ago(24 * 60 * 60_000)).toBe('1 day ago')
    expect(ago(3 * 24 * 60 * 60_000)).toBe('3 days ago')
  })
})

describe('the download lines', () => {
  const caps = { maxFiles: 2000, maxBytes: 20 * 1024 * 1024 }

  it('say what’s too big, with the numbers, or that GitHub listed only part of it', () => {
    expect(tooLargeText({ files: 2500, bytes: 3 * 1024 * 1024, ...caps })).toBe(
      'This repository is too big to download: 2,500 files, 3 MB of source. Downloads hold up to 2,000 files and 20 MB of source.',
    )
    expect(tooLargeText({ files: 1, bytes: 25 * 1024 * 1024, ...caps })).toContain('1 file, 25 MB of source.')
    expect(tooLargeText({ files: null, bytes: null, ...caps })).toBe(
      'This repository is too big to download: GitHub lists only part of its files. Downloads hold up to 2,000 files and 20 MB of source.',
    )
  })

  it('say how much room a download needs, what it took, and what the progress is of', () => {
    expect(noRoomText(6 * 1024 * 1024)).toBe('There isn’t room on this device for this repository (about 6 MB).')
    expect(downloadedText(1536 * 1024)).toBe('Downloaded · 1.5 MB')
    expect(say(downloadingLabel({ owner: 'folio-test', name: 'sample' }))).toBe('Downloading folio-test/sample')
    expect(olderDownloadText('a'.repeat(40))).toBe(
      'The download is of an older version (aaaaaaa). It still opens offline until you update it.',
    )
  })
})

describe('the sizes of downloads', () => {
  it('are written as formatBytes writes them', () => {
    expect(say(bytesMessage(0))).toBe('0 KB')
    expect(say(bytesMessage(100))).toBe('1 KB')
    expect(say(bytesMessage(1536 * 1024))).toBe('1.5 MB')
    expect(say(bytesMessage(2.5 * 1024 * 1024 * 1024))).toBe('2.5 GB')
  })
})

describe('in the pseudo-locale', () => {
  it('leaves no English in any line', () => {
    const now = Date.now()
    const caps = { maxFiles: 2000, maxBytes: 20 * 1024 * 1024 }
    const messages: MessageDescriptor[] = [
      ...Object.values(REPO_MESSAGES),
      repoProblemMessage('busy', '2026-11-21T14:05:30Z', { locale: 'en-XA', timeZone: 'UTC' }),
      ...(['default', 'branch', 'tag', 'commit'] as const).map((refKind) => refLabel({ refKind })),
      countMessage(3),
      refreshedMessage(true, '1234567'),
      refreshedMessage(false, '1234567'),
      removeQuestion({ owner: 'ō', name: 'r' }),
      GONE_TEXT,
      OFFLINE_LIST_TEXT,
      DOWNLOAD_FAILED_TEXT,
      sizeMessage(1),
      sizeMessage(88 * 1024),
      sizeMessage(3 * 1024 * 1024),
      linesMessage(1),
      linesMessage(12),
      noticeMessage({ notice: 'too-large', size: 3 * 1024 * 1024 }, pseudo),
      noticeMessage({ notice: 'binary', size: 3 }, pseudo),
      noticeMessage({ notice: 'lfs' }, pseudo),
      noticeMessage({ notice: 'submodule' }, pseudo),
      noticeMessage({ notice: 'link', target: 'x', targetPath: null }, pseudo),
      externalImagesMessage(2),
      agoMessage(new Date(now).toISOString(), now),
      agoMessage(new Date(now - 3 * 86_400_000).toISOString(), now),
      tooLargeMessage({ files: 2500, bytes: 3 * 1024 * 1024, ...caps }, pseudo),
      tooLargeMessage({ files: null, bytes: null, ...caps }, pseudo),
      noRoomMessage(6 * 1024 * 1024, pseudo),
      downloadedMessage(5 * 1024 * 1024 * 1024, pseudo),
      downloadingLabel({ owner: 'ō', name: 'r' }),
      picturesSkippedMessage(pseudo),
      olderDownloadMessage('1'.repeat(40)),
    ]
    const said = messages.map((message) => pseudo._(message))
    /**
     * github.com and the example address are addresses, the same in every language. Intl writes a time in the
     * pseudo-locale as English does, with its own PM, which the catalogue doesn't accent.
     */
    expect(
      untranslatedWords(said, [
        'GitHub',
        'Folio',
        'Git',
        'LFS',
        'https',
        'github',
        'com',
        'addyosmani',
        'agent',
        'skills',
        'PM',
      ]),
    ).toEqual([])
  })
})
