/** How many notes one account may keep. */
export const MAX_NOTES_PER_USER = 1_000

/** How many pages one note may hold. */
export const MAX_PAGES_PER_NOTE = 50

/** How many pages one account may keep, across all its notes. */
export const MAX_NOTE_PAGES_PER_USER = 2_000

/** How many strokes one page may hold. */
export const MAX_STROKES_PER_PAGE = 10_000

/** How many points one stroke may hold. A longer stroke is split into several as it is drawn. */
export const MAX_POINTS_PER_STROKE = 2_000

/** How many points one page may hold, across all its strokes. */
export const MAX_POINTS_PER_PAGE = 200_000

/** The longest title a note may have, in characters. */
export const NOTE_TITLE_MAX = 100

/** The most characters a page's text keeps, read or typed, as the table allows: code points, as Postgres counts them. */
export const PAGE_TEXT_MAX = 5_000

/** The longest question a reader may ask about a note, in characters. */
export const NOTE_QUESTION_MAX = 1_000

/** The longest answer about a note, in characters: what is longer is cut, so any answer can go back as a turn. */
export const NOTE_ANSWER_MAX = 8_000

/** How many earlier questions and answers go with a new one. */
export const NOTE_TURNS_MAX = 6

/**
 * The largest request body a note's AI endpoint reads: the longest question and turns fit at four bytes a character, as
 * does a correction, which carries a page's text twice.
 */
export const NOTE_AI_MAX_BYTES = 256 * 1024

/** The largest request body a notes endpoint reads: a full page of points fits well inside it. */
export const NOTE_REQUEST_MAX_BYTES = 4 * 1024 * 1024

/** The highest stored pressure. A point's pressure is an integer from 0 to this. */
export const MAX_PRESSURE = 100
