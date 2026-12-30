export const KB = 1024
export const MB = 1024 * KB

export const MAX_BOOK_HTML_BYTES = 8 * MB
export const MAX_CHAPTERS = 1000
export const MAX_CHAPTER_REQUEST_BYTES = 900 * KB
export const MAX_CHAPTER_BLOCKS = 5000
export const MAX_META_REQUEST_BYTES = 16 * KB

export const MAX_SOURCE_BYTES = 100 * MB
export const MAX_ZIP_TOTAL_BYTES = 300 * MB

/** The most text one read-along clip narrates: a sentence, or a paragraph at most. */
export const MAX_CLIP_TEXT = 4000

export const STALE_UPLOAD_HOURS = 24

/** Books and audiobooks a reader can import in an hour, checked on the server and named in the importer. */
export const IMPORTS_PER_HOUR = 10

/** The most books a reader downloads as EPUB in an hour, one at a time or several in a ZIP. */
export const BOOK_DOWNLOADS_PER_HOUR = 30

export const MAX_COVER_BYTES = 512 * KB
export const MAX_SOURCE_COVER_BYTES = 10 * MB
export const COVER_MAX_WIDTH = 600
export const COVER_MAX_HEIGHT = 900
export const MAX_CATALOG_COVER_BYTES = 1 * MB
export const DESCRIPTION_MAX = 4000
export const PUBLISHER_MAX = 200

export const MAX_IMAGE_BYTES = 900 * KB
export const MAX_BOOK_IMAGES = 500
export const MAX_BOOK_IMAGE_BYTES = 30 * MB
export const IMAGE_MAX_WIDTH = 1600
export const IMAGE_MAX_HEIGHT = 4800
export const IMAGE_MIN_SIDE = 16
export const INLINE_IMAGE_MIN_WIDTH = 100
export const MAX_CATALOG_IMAGE_BYTES = 1 * MB
export const MAX_PDF_PAGES = 2000
