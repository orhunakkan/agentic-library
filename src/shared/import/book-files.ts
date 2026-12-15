/**
 * The kinds of book file the importer reads, each with its MIME type and file extensions. The file picker and the
 * manifest's share target are both built from this list, so a phone offers Folio for the same files the picker does.
 */
export const BOOK_FILE_TYPES = [
  { type: 'application/epub+zip', extensions: ['.epub'] },
  { type: 'application/pdf', extensions: ['.pdf'] },
  { type: 'text/markdown', extensions: ['.md', '.markdown'] },
  { type: 'application/zip', extensions: ['.zip'] },
  { type: 'text/plain', extensions: ['.txt'] },
  { type: 'text/html', extensions: ['.html', '.htm', '.xhtml'] },
  { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', extensions: ['.docx'] },
  { type: 'application/x-fictionbook+xml', extensions: ['.fb2', '.fb2.zip'] },
  { type: 'application/x-mobipocket-ebook', extensions: ['.mobi', '.azw'] },
  { type: 'application/vnd.amazon.ebook', extensions: ['.azw3'] },
] as const

export const BOOK_FILE_EXTENSIONS: readonly string[] = BOOK_FILE_TYPES.flatMap((kind) => kind.extensions)

/** Each kind's MIME type and then its extensions, as a share target's `accept` takes them. */
export const BOOK_FILE_ACCEPT: readonly string[] = BOOK_FILE_TYPES.flatMap((kind) => [kind.type, ...kind.extensions])
