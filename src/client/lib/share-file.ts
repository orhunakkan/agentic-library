import { isAbort } from './abort'

/** What sharing a file needs of the browser's navigator. */
export interface ShareNavigator {
  canShare?: (data: ShareData) => boolean
  share: (data: ShareData) => Promise<void>
  /** Whether a tap is still fresh enough to open the share sheet; Safari's lasts 5 seconds, and a share uses it up. */
  userActivation?: { isActive: boolean }
  /** Chromium's client hints, which only Chromium has. */
  userAgentData?: unknown
}

export type ShareResult = 'shared' | 'cancelled' | 'unsupported' | 'failed'

/** Why a file couldn't be fetched: the hourly limit is spent, the session has ended, or anything else. */
export type FetchProblem = 'limited' | 'signed-out' | 'failed'

export type FetchedFile = { ok: true; file: File } | { ok: false; problem: FetchProblem }

/** What the share sheet did: `refused` is the browser's `NotAllowedError`, for a tap too long past or a file it won't take. */
export type SheetResult = 'shared' | 'cancelled' | 'refused' | 'failed'

/** How long a downloaded file's object URL is kept, so the browser has read it before it is let go. */
const REVOKE_AFTER_MS = 60_000

const PNG_TYPE = 'image/png'

const pngFile = (parts: BlobPart[], fileName: string) => new File(parts, fileName, { type: PNG_TYPE })

export const browserNavigator = (): ShareNavigator | undefined =>
  typeof navigator === 'undefined' ? undefined : navigator

/** The file name an answer's `content-disposition` gives, if any. */
const fileNameOf = (response: Response) =>
  /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1]

/** An answer's media type, without its parameters. */
const mediaType = (response: Response) =>
  (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase()

/**
 * Fetches a file the server builds, as a `File` of `type` named as the server names it, or `fallbackName`. A session
 * that has ended sends the fetch on to the sign-in page, which is `signed-out`, never a file; so is anything that
 * isn't `type`.
 */
export async function fetchFile(
  url: string,
  type: string,
  fallbackName: string,
  load: (href: string) => Promise<Response> = (href) => fetch(href),
): Promise<FetchedFile> {
  try {
    const response = await load(url)
    if (response.status === 429) return { ok: false, problem: 'limited' }
    if (response.redirected) return { ok: false, problem: 'signed-out' }
    if (!response.ok || mediaType(response) !== type) return { ok: false, problem: 'failed' }
    const file = new File([await response.blob()], fileNameOf(response) ?? fallbackName, { type })
    return { ok: true, file }
  } catch {
    return { ok: false, problem: 'failed' }
  }
}

/**
 * Opens the device's share sheet with a file. `share` is called before anything is awaited, so a tap that is still
 * fresh when this is called is fresh when the browser looks at it.
 */
export async function openShareSheet(file: File, nav: ShareNavigator, title?: string): Promise<SheetResult> {
  try {
    await nav.share(title === undefined ? { files: [file] } : { files: [file], title })
    return 'shared'
  } catch (error) {
    if (isAbort(error)) return 'cancelled'
    return error instanceof DOMException && error.name === 'NotAllowedError' ? 'refused' : 'failed'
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

/** Whether `nav.canShare` accepts the file; a browser without it, or one that throws, can't share it. */
function canShareFile(file: File, nav: ShareNavigator | undefined): boolean {
  try {
    return nav?.canShare?.({ files: [file] }) === true
  } catch {
    return false
  }
}

/** Whether the device can share a PNG file at all, asked with an empty one before the image is fetched. */
export function canShareImage(fileName: string, nav: ShareNavigator | undefined = browserNavigator()): boolean {
  return canShareFile(pngFile([], fileName), nav)
}

export const EPUB_TYPE = 'application/epub+zip'

/**
 * Whether the device can share an EPUB, asked with an empty one before the book is fetched. Chromium, the one browser
 * with `userAgentData`, isn't asked: its `canShare` doesn't look at a file's type, so it says yes to an EPUB that its
 * `share` then refuses, as `.epub` isn't on its list of permitted types
 * (https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/webshare/share_service_impl.cc). Drop the
 * `userAgentData` check once `.epub` is on that list.
 */
export function canShareEpub(nav: ShareNavigator | undefined = browserNavigator()): boolean {
  if (nav?.userAgentData !== undefined) return false
  return canShareFile(new File([], 'book.epub', { type: EPUB_TYPE }), nav)
}

/**
 * Fetches a PNG and opens the device's share sheet with it as a file named `fileName`. A share sheet the reader
 * closes answers `cancelled`, which isn't an error to show; anything but the PNG, such as the sign-in page, fails.
 */
export async function shareImage(
  url: string,
  fileName: string,
  title: string,
  nav: ShareNavigator | undefined = browserNavigator(),
  load: (url: string) => Promise<Response> = (href) => fetch(href),
): Promise<ShareResult> {
  const fetched = await fetchFile(url, PNG_TYPE, fileName, load)
  if (!fetched.ok) return 'failed'
  const file = pngFile([fetched.file], fileName)
  try {
    if (!nav?.canShare?.({ files: [file] })) return 'unsupported'
  } catch {
    return 'failed'
  }
  const result = await openShareSheet(file, nav, title)
  return result === 'refused' ? 'failed' : result
}
