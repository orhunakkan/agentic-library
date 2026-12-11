import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'

export type EmptyState = 'no-results' | 'removed' | 'empty' | 'signed-out'

export function emptyLibrary({
  browsing,
  removedAny,
  signedIn,
}: {
  browsing: boolean
  removedAny: boolean
  signedIn: boolean
}): EmptyState {
  if (!browsing) return 'no-results'
  if (!signedIn) return 'signed-out'
  return removedAny ? 'removed' : 'empty'
}

export const SIGNED_OUT_EMPTY = {
  title: msg`Bring your own books.`,
  body: msg`Create a free account to import EPUB, PDF and Markdown books and save articles.`,
  createAccount: { label: msg`Create account`, href: '/signup' },
  signIn: { label: msg`Sign in`, href: '/login', next: '/library' },
} as const

export function libraryHeading({ stats, removed }: { stats: { books: number }; removed: readonly unknown[] }): {
  showsStats: boolean
  description: MessageDescriptor
} {
  const showsStats = stats.books + removed.length > 0
  return {
    showsStats,
    description: showsStats
      ? msg`${plural(stats.books, { one: '# book to read and listen to.', other: '# books to read and listen to.' })}`
      : msg`Your books, to read and listen to.`,
  }
}
