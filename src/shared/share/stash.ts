/**
 * Where the service worker holds a book file shared to Folio until the importer takes it. `public/sw.js` copies these
 * values, as it does `src/shared/offline/repo.ts`'s, so change both together.
 */
export const SHARE_CACHE = 'folio-share-v1'

/** The shared file's name, `encodeURIComponent`-ed, on its stored response. */
export const SHARE_NAME_HEADER = 'x-folio-name'

/** When the file was shared, in milliseconds since the epoch, on its stored response. */
export const SHARE_SAVED_HEADER = 'x-folio-saved'

/** How long a shared file waits for the importer before it is swept. */
export const SHARE_MAX_AGE_MS = 60 * 60 * 1000

/** What `?shared=` says when every shared file was over the importer's size limit, so none was kept. */
export const SHARED_TOO_LARGE = 'too-large'

/** The folder of one share's files in SHARE_CACHE. */
export const sharedPrefix = (id: string) => `/shared/${id}/`

export const sharedFileUrl = (id: string, index: number) => `${sharedPrefix(id)}${index}`

/**
 * The service worker's mark that share `id` really came from the share sheet. Only Folio's own worker and pages can
 * write Cache Storage, so a link from another site can't carry one, and only a share with a mark is saved without a
 * click.
 */
export const sharedLinkUrl = (id: string) => `${sharedPrefix(id)}link`
