/** What sharing a file needs of the browser's navigator. */
export interface ShareNavigator {
  canShare?: (data: ShareData) => boolean
  share: (data: ShareData) => Promise<void>
}

export type ShareResult = 'shared' | 'cancelled' | 'unsupported' | 'failed'

const pngFile = (parts: BlobPart[], fileName: string) => new File(parts, fileName, { type: 'image/png' })

const browserNavigator = (): ShareNavigator | undefined => (typeof navigator === 'undefined' ? undefined : navigator)

/** Whether the device can share a PNG file at all, asked with an empty one before the image is fetched. */
export function canShareImage(fileName: string, nav: ShareNavigator | undefined = browserNavigator()): boolean {
  try {
    return nav?.canShare?.({ files: [pngFile([], fileName)] }) === true
  } catch {
    return false
  }
}

/**
 * Fetches a PNG and opens the device's share sheet with it as a file. A share sheet the reader closes answers
 * `cancelled`, which isn't an error to show.
 */
export async function shareImage(
  url: string,
  fileName: string,
  title: string,
  nav: ShareNavigator | undefined = browserNavigator(),
  load: (url: string) => Promise<Response> = (href) => fetch(href),
): Promise<ShareResult> {
  try {
    const response = await load(url)
    if (!response.ok) return 'failed'
    const file = pngFile([await response.blob()], fileName)
    if (!nav?.canShare?.({ files: [file] })) return 'unsupported'
    await nav.share({ files: [file], title })
    return 'shared'
  } catch (error) {
    return error instanceof DOMException && error.name === 'AbortError' ? 'cancelled' : 'failed'
  }
}
