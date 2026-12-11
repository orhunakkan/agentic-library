import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { OtherAudio } from '~/shared/audiobooks/sniff'
import { SERVER_UNREADABLE } from '~/shared/audiobooks/unreadable'
import { bookQuotaText } from '../import/import-problems'

/** The problems that carry nothing but their code, as `problem` makes them. */
type PlainCode =
  | 'mixed'
  | 'drm'
  | 'aax'
  | 'files'
  | 'chapters'
  | 'long'
  | 'off'
  | 'server-full'
  | 'rate'
  | 'signed-out'
  | 'interrupted'
  | 'invalid'
  | 'stopped'
  | 'failed'

/**
 * `unreadable` is the browser's reading of the files, `server-unreadable` the server's: each reason is one of the
 * fixed English ones in READ_REASONS or SERVER_UNREADABLE, said in the reader's language, or the reading library's or
 * ffprobe's own words, which aren't.
 */
export type AudiobookProblem =
  | { code: PlainCode }
  | { code: 'books' | 'large' | 'room'; max: number }
  | { code: 'type'; type: OtherAudio | null }
  | { code: 'unreadable'; reason: string }
  | { code: 'server-unreadable'; reason: string }

/** The reasons the browser gives for audio it couldn't read, besides the reading library's own. */
export const READ_REASONS = {
  notAac: 'its sound isn’t AAC',
  noSound: 'it has no sound track',
  noLength: 'its length couldn’t be read',
  unknown: 'unknown error',
} as const

const sentence = (reason: string) => `${reason.trim().replace(/[.\s]+$/, '')}.`

function unreadableText(reason: string): MessageDescriptor {
  switch (reason) {
    case READ_REASONS.notAac:
      return msg`This file couldn’t be read: its sound isn’t AAC.`
    case READ_REASONS.noSound:
      return msg`This file couldn’t be read: it has no sound track.`
    case READ_REASONS.noLength:
      return msg`This file couldn’t be read: its length couldn’t be read.`
    case READ_REASONS.unknown:
      return msg`This file couldn’t be read: unknown error.`
  }
  /** The reading library's own words, in English. */
  const said = sentence(reason)
  return msg`This file couldn’t be read: ${said}`
}

function serverUnreadableText(reason: string): MessageDescriptor {
  switch (reason) {
    case SERVER_UNREADABLE.notM4b:
      return msg`Folio couldn’t read this audiobook on the server: it isn’t an M4B file.`
    case SERVER_UNREADABLE.notMp3File:
      return msg`Folio couldn’t read this audiobook on the server: it isn’t an MP3 file.`
    case SERVER_UNREADABLE.notAac:
      return msg`Folio couldn’t read this audiobook on the server: its sound isn’t AAC.`
    case SERVER_UNREADABLE.notMp3:
      return msg`Folio couldn’t read this audiobook on the server: its sound isn’t MP3.`
    case SERVER_UNREADABLE.noSound:
      return msg`Folio couldn’t read this audiobook on the server: it has no sound track.`
    case SERVER_UNREADABLE.short:
      return msg`Folio couldn’t read this audiobook on the server: it’s shorter than a second.`
    case SERVER_UNREADABLE.long:
      return msg`Folio couldn’t read this audiobook on the server: it’s longer than 48 hours.`
    case SERVER_UNREADABLE.chapters:
      return msg`Folio couldn’t read this audiobook on the server: its chapters don’t fit its length.`
    case SERVER_UNREADABLE.unread:
      return msg`Folio couldn’t read this audiobook on the server: it couldn’t be read.`
  }
  /** ffprobe's own words, in English. */
  const said = sentence(reason)
  return msg`Folio couldn’t read this audiobook on the server: ${said}`
}

/** Writes a number of bytes as the page does, such as 1.5 GB: `byteSize`. */
export type SizeText = (bytes: number) => string

/** What went wrong, in the reader's language; `size` writes the limits that are sizes, and `locale` the counts. */
export function problemText(problem: AudiobookProblem, size: SizeText, locale: string): MessageDescriptor {
  switch (problem.code) {
    case 'mixed':
      return msg`Pick one M4B file, or the MP3 files of one audiobook.`
    case 'drm':
      return msg`This audiobook is copy-protected (DRM), so Folio can’t play it. Folio imports M4B and MP3 files without DRM.`
    case 'aax':
      return msg`Audible’s AAX files are copy-protected (DRM), so Folio can’t play them.`
    case 'type': {
      if (problem.type === null)
        return msg`Folio imports audiobooks as M4B or MP3 files. This one is not an audio file.`
      /** A format's name, such as FLAC, which is the same in every language. */
      const format = problem.type
      return msg`Folio imports audiobooks as M4B or MP3 files. This one is ${format}.`
    }
    case 'large': {
      const most = size(problem.max)
      return msg`This audiobook is larger than ${most}.`
    }
    case 'files':
      return msg`An audiobook can have at most 500 MP3 files.`
    case 'chapters':
      return msg`This audiobook has more than 1,000 chapters.`
    case 'long':
      return msg`One of this audiobook’s chapters is longer than 24 hours.`
    case 'room': {
      const most = size(problem.max)
      return msg`Your audiobooks would go over ${most}. Delete one to make room.`
    }
    case 'unreadable':
      return unreadableText(problem.reason)
    case 'off':
      return msg`Audiobook imports aren’t turned on for this server yet.`
    case 'server-full':
      return msg`The server is short of space for audiobooks right now. Try again later.`
    case 'books':
      return bookQuotaText(problem.max, locale)
    case 'rate':
      return msg`You’ve imported 10 books in the last hour. Try again later.`
    case 'server-unreadable':
      return serverUnreadableText(problem.reason)
    case 'signed-out':
      return msg`You’ve been signed out. Sign in again, then import the audiobook again.`
    case 'interrupted':
      return msg`The import was interrupted. Try again.`
    case 'invalid':
      return msg`The audiobook couldn’t be saved as it is. Check the title, author and language, then try again.`
    case 'stopped':
      return msg`The upload stopped. Check your connection, then press Resume.`
    case 'failed':
      return msg`Something went wrong while saving. Try again in a few minutes.`
  }
}

export const problem = (code: PlainCode): AudiobookProblem => ({ code })

export const isResumable = (p: AudiobookProblem) => p.code === 'stopped'
