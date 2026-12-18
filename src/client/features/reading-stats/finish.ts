import type { I18n } from '@lingui/core'
import { isEmbedded } from '~/client/lib/embed'
import { setFinished } from './stats-client'
import { finishedToast } from './stats-copy'

const noted = new Set<string>()

export async function noteFinished(
  book: string,
  title: string,
  { signedIn, toast, i18n }: { signedIn: boolean; toast: (message: string) => void; i18n: I18n },
): Promise<void> {
  if (!signedIn || noted.has(book)) return
  if (isEmbedded() || !navigator.onLine) return
  noted.add(book)
  const result = await setFinished(book, true)
  if (!result.ok) {
    noted.delete(book)
    return
  }
  if (result.value.added) toast(i18n._(finishedToast(title)))
}

export const forgetFinished = (book: string) => void noted.delete(book)
