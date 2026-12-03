/** The most entries one chapter's answer may keep; the rest are dropped. */
export const ENTRIES_PER_CHAPTER_MAX = 80
/** The most aliases one chapter's entry may keep. */
export const ALIASES_MAX = 5
/** The longest name or alias, in characters; a longer one isn't a name. */
export const NAME_MAX = 60
/** The longest note, in characters; a longer one is cut. */
export const NOTE_MAX = 300

/** The most names and aliases sent with a chapter, so the model reuses them. */
export const KNOWN_NAMES_MAX = 600
/** The most characters of a chapter sent in one call; a longer chapter goes in parts, split at pages. */
export const PART_CHARS_MAX = 100_000

/** The most chapters one build request indexes before it answers, so each request stays short. */
export const BUILD_CHAPTERS_PER_REQUEST = 3
/** The most pages listed as an entry's mentions. */
export const MENTIONS_MAX = 50
