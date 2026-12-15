/**
 * The parts of foliate-js's MOBI reader that mobi-open.ts relies on. The package has no types, and its README says the
 * API isn't stable, so package.json pins a commit: check these again before moving it.
 */
declare module 'foliate-js/mobi.js' {
  /** A parsed section: of a DOM `Document`, what the importer reads. */
  export interface MobiDocument {
    /** Null in a document that isn't XHTML, though `createDocument` parses KF8 as if it were. */
    readonly body: { readonly innerHTML: string } | null
    querySelector(selectors: string): unknown
  }

  /** A section of the text. KF8 marks one to skip `linear: 'no'`, and gives it no methods. */
  export interface MobiSection {
    createDocument?: () => Promise<MobiDocument>
    /** Renders the section to a `blob:` URL, reading it as HTML from then on when it isn't valid XHTML. */
    load?: () => Promise<string>
  }

  export interface MobiBook {
    sections: readonly MobiSection[]
    toc?: readonly { label?: string; href: string }[]
    landmarks?: readonly { type?: readonly string[]; href: string }[]
    /** Text already has its entities decoded. A field the file leaves out is empty or undefined. */
    metadata: {
      title?: string
      author?: readonly string[]
      publisher?: string
      language?: string | readonly string[]
      published?: string
      description?: string
    }
    getCover(): Promise<Blob | undefined>
    /** A MOBI 6 book answers at once, with index -1 for a place past the end; a KF8 one later, or with nothing. */
    resolveHref(href: string): { index: number } | Promise<{ index: number } | undefined>
    /** Makes a `blob:` URL of a resource a section shows. */
    loadResource(resource: unknown): Promise<string>
    /** A section's markup, which its `createDocument` and `load` parse. */
    loadText(section: unknown): Promise<string>
    /**
     * KF8 only: a part of the text kept apart from the sections, such as an SVG picture or a stylesheet, by its number.
     * It throws at once, not through the promise, for a number the file doesn't have.
     */
    loadFlow?: (index: number) => Promise<Uint8Array> | undefined
    /** Frees the `blob:` URLs. */
    destroy(): void
  }

  export class MOBI {
    constructor(options: { unzlib: (data: Uint8Array) => Promise<Uint8Array> })
    /** Set by `open`, before it reads any text. */
    headers?: {
      palmdoc: { encryption: number }
      exth: { isbn?: string; pageProgressionDirection?: string } | null
    }
    open(file: Blob): Promise<MobiBook>
    /** A resource's own bytes, by its index from 0. */
    loadResource(index: number): Promise<ArrayBuffer | Uint8Array>
  }

  /** Whether the file is a MOBI or a KF8 one, by its first bytes. */
  export function isMOBI(file: Blob): Promise<boolean>
}
