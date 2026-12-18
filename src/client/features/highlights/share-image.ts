import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { downloadFile, fetchFile, openShareSheet, type ShareNavigator } from '~/client/lib/share-file'

export const IMAGE_SAVED = msg`Image saved`
export const IMAGE_LIMITED = msg`You’ve made a lot of images. Try again in a few minutes.`
export const IMAGE_FAILED = msg`Couldn’t make the image. Try again.`

/** A highlight's quote card, drawn by the server; `download` asks for it as a download. */
export const highlightImageHref = (id: string, { download = false } = {}) =>
  `/account/highlights/image/${id}${download ? '?download=1' : ''}`

/** What sharing a highlight's image needs of the browser, passed in so it can be tested without one. */
export interface ShareImageDeps {
  fetch: (url: string) => Promise<Response>
  navigator: ShareNavigator | undefined
  download: (file: File) => void
  /** Says what happened, in a message the page translates. */
  toast: (message: MessageDescriptor) => void
}

/**
 * Shares a highlight's quote card: fetches it, and hands it to the device's share sheet titled for the book, or
 * downloads it where the browser can't share files. Anything but the PNG, such as the sign-in page once the session
 * has ended, is a failure. A sheet the reader closes is no error. A share the browser refuses because the tap is too
 * long past, as Safari may once the image has loaded, downloads it instead.
 */
export async function shareHighlightImage(
  highlight: { id: string; title: string },
  { fetch, navigator, download, toast }: ShareImageDeps,
): Promise<void> {
  const fetched = await fetchFile(highlightImageHref(highlight.id), 'image/png', 'quote.png', fetch)
  if (!fetched.ok) return toast(fetched.problem === 'limited' ? IMAGE_LIMITED : IMAGE_FAILED)
  const { file } = fetched
  try {
    if (navigator?.canShare?.({ files: [file] })) {
      const result = await openShareSheet(file, navigator, highlight.title)
      if (result === 'shared' || result === 'cancelled') return
      if (result === 'failed') return toast(IMAGE_FAILED)
    }
    download(file)
    toast(IMAGE_SAVED)
  } catch {
    toast(IMAGE_FAILED)
  }
}

/** The browser's own fetch, navigator and download, with the page's toast saying `translate`'s words. */
export const browserShareDeps = (
  toast: (message: string) => void,
  translate: (message: MessageDescriptor) => string,
): ShareImageDeps => ({
  fetch: (url) => fetch(url),
  navigator: typeof navigator === 'undefined' ? undefined : navigator,
  download: downloadFile,
  toast: (message) => toast(translate(message)),
})
