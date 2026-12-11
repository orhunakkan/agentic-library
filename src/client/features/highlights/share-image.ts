import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { ShareNavigator } from '~/client/lib/share-file'

export const IMAGE_SAVED = msg`Image saved`
export const IMAGE_LIMITED = msg`You’ve made a lot of images. Try again in a few minutes.`
export const IMAGE_FAILED = msg`Couldn’t make the image. Try again.`

/** How long a downloaded image's object URL is kept, so the browser has read it before it is let go. */
const REVOKE_AFTER_MS = 60_000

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

/** The file name the server gave the card, or "quote.png". */
function fileNameOf(response: Response): string {
  return /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'quote.png'
}

const isDomError = (error: unknown, name: string) => error instanceof DOMException && error.name === name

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
  try {
    const response = await fetch(highlightImageHref(highlight.id))
    if (response.status === 429) return toast(IMAGE_LIMITED)
    /** A session that has ended sends the fetch on to the sign-in page, which isn't the image. */
    if (!response.ok || response.redirected || response.headers.get('content-type') !== 'image/png')
      return toast(IMAGE_FAILED)
    const file = new File([await response.blob()], fileNameOf(response), { type: 'image/png' })
    if (navigator?.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: highlight.title })
        return
      } catch (error) {
        if (isDomError(error, 'AbortError')) return
        if (!isDomError(error, 'NotAllowedError')) throw error
      }
    }
    download(file)
    toast(IMAGE_SAVED)
  } catch {
    toast(IMAGE_FAILED)
  }
}

/** Downloads a file through a temporary link to an object URL. */
export function downloadFile(file: File): void {
  const href = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = href
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(href), REVOKE_AFTER_MS)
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
