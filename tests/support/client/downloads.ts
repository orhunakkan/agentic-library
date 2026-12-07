import { vi } from 'vitest'

/** A file the page offered to download: the name its link gave it and what it holds. */
export interface Download {
  name: string
  blob: Blob
}

/**
 * Catches downloads made through a temporary `<a download>` link to an object URL. The link's click is stopped, so no
 * file is saved, and each one is written down with the Blob its URL was made from. The browser config's `restoreMocks` puts the
 * spies back after each test.
 */
export function catchDownloads(): Download[] {
  const downloads: Download[] = []
  const blobs = new Map<string, Blob>()
  const createObjectURL = URL.createObjectURL.bind(URL)
  vi.spyOn(URL, 'createObjectURL').mockImplementation((object) => {
    const url = createObjectURL(object)
    if (object instanceof Blob) blobs.set(url, object)
    return url
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href)
    if (this.download && blob) downloads.push({ name: this.download, blob })
  })
  return downloads
}

/** The first bytes of a file, to check its signature. */
export async function firstBytes(blob: Blob, count: number): Promise<number[]> {
  return [...new Uint8Array(await blob.slice(0, count).arrayBuffer())]
}
