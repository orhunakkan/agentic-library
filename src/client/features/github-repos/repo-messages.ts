import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { GB } from '~/shared/audiobooks/limits'
import type { RepoErrorCode, RepoFileNotice, RepoUrlProblem, RepoView } from '~/shared/github-repos/contract'
import { MAX_REPOS } from '~/shared/github-repos/contract'
import type { RepoTooLarge } from '~/shared/github-repos/offline'
import { MAX_OFFLINE_PICTURE_BYTES, MAX_OFFLINE_PICTURES } from '~/shared/github-repos/pictures'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { SOURCE_LOCALE } from '~/shared/i18n/locales'
import { KB, MB } from '~/shared/import/limits'

export type RepoProblem = RepoUrlProblem | Exclude<RepoErrorCode, 'invalid'>

const EXAMPLE = 'https://github.com/addyosmani/agent-skills'

/** Why GitHub or Folio refused, as the repository pages say it; translated where it's shown. */
export const REPO_MESSAGES: Record<RepoProblem, MessageDescriptor> = {
  empty: msg`Paste a repository’s address.`,
  too_long: msg`That address is too long.`,
  not_url: msg`That isn’t a web address. Paste one like ${EXAMPLE}.`,
  not_github: msg`Only github.com repositories can be added.`,
  not_repository: msg`That’s not a repository’s address. Paste the repository’s own address, like ${EXAMPLE}.`,
  not_found: msg`GitHub has no public repository at that address. It may be private, renamed or deleted.`,
  ref_not_found: msg`That repository has no branch or tag by that name.`,
  exists: msg`You already have this repository.`,
  quota: msg`${plural(MAX_REPOS, {
    one: 'You have # repository, the most an account can keep. Remove it to add another.',
    other: 'You have # repositories, the most an account can keep. Remove one to add another.',
  })}`,
  limited: msg`You’ve done that a lot in the last hour. Try again later.`,
  busy: msg`GitHub is busy or Folio’s share of it is used up. Try again in a minute.`,
  unavailable: msg`Couldn’t reach GitHub. Try again.`,
  failed: msg`Something went wrong. Try again.`,
  signed_out: msg`Your session has ended. Sign in again.`,
}

const RETRYABLE: readonly RepoProblem[] = ['unavailable', 'failed']

export const canRetry = (problem: RepoProblem) => RETRYABLE.includes(problem)

/**
 * Why GitHub or Folio refused, with when to try again once GitHub is less busy: a time written as `locale` writes one
 * (14:05 in English), in `timeZone` or else the device's own.
 */
export function repoProblemMessage(
  problem: RepoProblem,
  retryAt?: string | null,
  { locale = SOURCE_LOCALE, timeZone }: { locale?: string; timeZone?: string } = {},
): MessageDescriptor {
  if (problem !== 'busy' || !retryAt) return REPO_MESSAGES[problem]
  const time = new Date(retryAt).toLocaleTimeString(intlLocale(locale), {
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  })
  return msg`GitHub is busy or Folio’s share of it is used up. Try again after ${time}.`
}

export const shortSha = (sha: string) => sha.slice(0, 7)

/** What kind of version a repository is read at, as the line before its name says it. */
export function refLabel(repo: Pick<RepoView, 'refKind'>): MessageDescriptor {
  if (repo.refKind === 'default') return msg`Default branch`
  if (repo.refKind === 'branch') return msg`Branch`
  if (repo.refKind === 'tag') return msg`Tag`
  return msg`Commit`
}

export const refName = (repo: Pick<RepoView, 'ref' | 'defaultBranch'>) => repo.ref ?? repo.defaultBranch

/** How many repositories the reader keeps, of the most an account may. */
export function countMessage(count: number): MessageDescriptor {
  const most = MAX_REPOS
  return msg`${count} of ${most} repositories`
}

/** The line after a refresh: the version it moved to, or that it was already the latest. */
export function refreshedMessage(changed: boolean, commit: string): MessageDescriptor {
  const sha = shortSha(commit)
  return changed ? msg`Updated to ${sha}.` : msg`Already up to date.`
}

/** The question before a repository is removed. */
export function removeQuestion(repo: Pick<RepoView, 'owner' | 'name'>): MessageDescriptor {
  const { owner, name } = repo
  return msg`Remove ${owner}/${name} from your repositories? Your highlights in it are deleted too. Nothing changes on GitHub.`
}

export const GONE_TEXT = msg`GitHub no longer shows this repository. It may have been deleted or made private.`
export const EMPTY_LIST_TEXT = msg`You haven’t added a repository yet.`
export const EMPTY_REPO_TEXT = msg`This repository is empty.`
export const MISSING_FILE_TEXT = msg`This file isn’t in the latest version.`
export const CAPPED_TEXT = msg`Highlighting is off for files this large.`

const oneDecimal = (value: number) => Math.round(value * 10) / 10

/** A file's size: bytes under a kilobyte, whole KB under a megabyte, then MB with one decimal. */
export function sizeMessage(bytes: number): MessageDescriptor {
  if (bytes < KB) return msg`${plural(bytes, { one: '# byte', other: '# bytes' })}`
  if (bytes < MB) {
    const kilobytes = Math.round(bytes / KB)
    return msg`${plural(kilobytes, { other: '# KB' })}`
  }
  const megabytes = oneDecimal(bytes / MB)
  return msg`${plural(megabytes, { other: '# MB' })}`
}

/**
 * A download's size as `formatBytes` (`~/shared/lib/format-bytes`) writes it, translated: whole KB, or MB and GB with
 * one decimal.
 */
export function bytesMessage(bytes: number): MessageDescriptor {
  const kilobytes = bytes <= 0 ? 0 : Math.max(1, Math.round(bytes / KB))
  if (kilobytes < 1024) return msg`${plural(kilobytes, { other: '# KB' })}`
  const megabytes = oneDecimal(bytes / MB)
  if (megabytes < 1024) return msg`${plural(megabytes, { other: '# MB' })}`
  const gigabytes = oneDecimal(bytes / GB)
  return msg`${plural(gigabytes, { other: '# GB' })}`
}

export const linesMessage = (lines: number): MessageDescriptor =>
  msg`${plural(lines, { one: '# line', other: '# lines' })}`

/** What a file that can't be shown says instead, its size written in `i18n`'s language. */
export function noticeMessage(notice: RepoFileNotice, i18n: I18n): MessageDescriptor {
  switch (notice.notice) {
    case 'too-large': {
      const size = i18n._(sizeMessage(notice.size))
      return msg`This file is too large to show here (${size}). Open it on GitHub.`
    }
    case 'binary': {
      const size = i18n._(sizeMessage(notice.size))
      return msg`This is a binary file (${size}).`
    }
    case 'lfs':
      return msg`This file is stored with Git LFS, which Folio can’t show.`
    case 'submodule':
      return msg`This is a submodule: another repository, which Folio doesn’t open.`
    case 'link':
      return msg`Link to`
  }
}

export const externalImagesMessage = (count: number): MessageDescriptor =>
  msg`${plural(count, {
    one: 'This file shows # picture from other sites. Showing them lets those sites see your visit.',
    other: 'This file shows # pictures from other sites. Showing them lets those sites see your visit.',
  })}`

/** How long ago `iso` was, in English, for the articles and feeds, which aren't translated yet; see `agoMessage`. */
export function agoText(iso: string, now = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 day ago' : `${days} days ago`
}

/** How long ago `iso` was: just now, or how many minutes, hours or days ago. */
export function agoMessage(iso: string, now = Date.now()): MessageDescriptor {
  const minutes = Math.floor(Math.max(0, now - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return msg`just now`
  if (minutes < 60) return msg`${plural(minutes, { one: '# minute ago', other: '# minutes ago' })}`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return msg`${plural(hours, { one: '# hour ago', other: '# hours ago' })}`
  const days = Math.floor(hours / 24)
  return msg`${plural(days, { one: '# day ago', other: '# days ago' })}`
}

export const DOWNLOAD_TEXT = msg`Download for offline`
export const DOWNLOADED_TOAST = msg`Downloaded for offline reading.`
export const DOWNLOAD_REMOVED_TOAST = msg`Download removed.`
export const DOWNLOAD_SIGN_OUT_NOTE = msg`Removed when you sign out.`
export const DOWNLOAD_FAILED_TEXT = msg`Couldn’t download this repository. Check your connection and try again.`

/** The line once a repository is downloaded, with how much room it takes. */
export function downloadedMessage(bytes: number, i18n: I18n): MessageDescriptor {
  const size = i18n._(bytesMessage(bytes))
  return msg`Downloaded · ${size}`
}

/** The name of a download's progress bar. */
export function downloadingLabel(repo: Pick<RepoView, 'owner' | 'name'>): MessageDescriptor {
  const { owner, name } = repo
  return msg`Downloading ${owner}/${name}`
}

/** That the device has no room for a download of about `bytes`. */
export function noRoomMessage(bytes: number, i18n: I18n): MessageDescriptor {
  const size = i18n._(bytesMessage(bytes))
  return msg`There isn’t room on this device for this repository (about ${size}).`
}

/** Why a repository is too big to download, with its numbers when GitHub listed them all, and a download's limits. */
export function tooLargeMessage({ files, bytes, maxFiles, maxBytes }: RepoTooLarge, i18n: I18n): MessageDescriptor {
  const mostFiles = i18n._(msg`${plural(maxFiles, { one: '# file', other: '# files' })}`)
  const mostSize = i18n._(bytesMessage(maxBytes))
  if (files === null || bytes === null)
    return msg`This repository is too big to download: GitHub lists only part of its files. Downloads hold up to ${mostFiles} and ${mostSize} of source.`
  const fileCount = i18n._(msg`${plural(files, { one: '# file', other: '# files' })}`)
  const size = i18n._(bytesMessage(bytes))
  return msg`This repository is too big to download: ${fileCount}, ${size} of source. Downloads hold up to ${mostFiles} and ${mostSize} of source.`
}

export const OFFLINE_CHIP_TEXT = msg`Offline`
export const PICTURES_OFFLINE_TEXT = msg`Pictures show when you’re back online`
export const OFFLINE_TITLE = msg`You’re offline`
export const OFFLINE_MISSING_TEXT = msg`This repository isn’t downloaded on this device.`
export const OFFLINE_LIST_TEXT = msg`You’re offline. These repositories are downloaded on this device.`
export const OFFLINE_EMPTY_LIST_TEXT = msg`No repository is downloaded on this device.`

/** That a download kept no pictures, past the most it keeps. */
export function picturesSkippedMessage(i18n: I18n): MessageDescriptor {
  const most = MAX_OFFLINE_PICTURES
  const size = i18n._(bytesMessage(MAX_OFFLINE_PICTURE_BYTES))
  return msg`This download has no pictures: the repository has more than ${most} of them, or more than ${size}. They show when you’re online.`
}

export const UPDATE_DOWNLOAD_TEXT = msg`Update download`
export const DOWNLOAD_UPDATED_TOAST = msg`Download updated.`

/** That the download kept is of an older version, which still opens offline. */
export function olderDownloadMessage(commit: string): MessageDescriptor {
  const sha = shortSha(commit)
  return msg`The download is of an older version (${sha}). It still opens offline until you update it.`
}
