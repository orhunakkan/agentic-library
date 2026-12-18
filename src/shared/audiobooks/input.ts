import { AUTHOR_MAX, CHAPTER_TITLE_MAX, checkDetails, cleanText, LANGUAGE_TAG, TITLE_MAX } from '../import/blocks.ts'
import type { BookDetails } from '../import/details.ts'
import { isInt, isObject, only } from '../lib/json-shape.ts'
import { type AudioChapter, chaptersTile, cleanTitle } from './chapters.ts'
import {
  type AudioFileType,
  MAX_AUDIO_CHAPTERS,
  MAX_AUDIO_FILES,
  MAX_CHAPTER_MS,
  MAX_FILE_MS,
  NARRATOR_MAX,
} from './limits.ts'

export interface AudiobookStart {
  title: string
  author: string
  narrator: string | null
  language: string
  details: BookDetails
  type: AudioFileType
  files: number[]
  chapters: AudioChapter[]
  cover: boolean
}

function line(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = cleanText(value).replace(/\s+/g, ' ').trim()
  return text && text.length <= max ? text : null
}

function parseChapter(value: unknown, fileCount: number): AudioChapter | null {
  if (!isObject(value) || !only(value, ['title', 'fileN', 'startMs', 'durationMs'])) return null
  if (typeof value.title !== 'string' || value.title.length > CHAPTER_TITLE_MAX * 2) return null
  const title = cleanTitle(value.title)
  const { fileN, startMs, durationMs } = value
  if (!title || !isInt(fileN, 1, fileCount) || !isInt(startMs, 0, MAX_FILE_MS)) return null
  if (!isInt(durationMs, 1, MAX_CHAPTER_MS)) return null
  return { title, fileN, startMs, durationMs }
}

/** Absent or blank narrator is valid (`null`); malformed or overlong narrator is `undefined`. */
function parseNarrator(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') return undefined
  if (!value.trim()) return null
  return line(value, NARRATOR_MAX) ?? undefined
}

function parseBookDetails(value: unknown, now: Date): BookDetails | null {
  if (!isObject(value) || !only(value, ['description', 'isbn', 'publisher', 'publishedYear', 'series', 'seriesNumber']))
    return null
  try {
    return checkDetails(value, now)
  } catch {
    return null
  }
}

function parseAudioFiles(value: unknown, maxBytes: number): { type: AudioFileType; files: number[] } | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_AUDIO_FILES) return null
  const files: number[] = []
  let type: AudioFileType | null = null
  for (const file of value) {
    if (!isObject(file) || !only(file, ['type', 'bytes'])) return null
    if ((file.type !== 'mp4' && file.type !== 'mp3') || (type && file.type !== type)) return null
    if (!isInt(file.bytes, 1, maxBytes)) return null
    type = file.type
    files.push(file.bytes)
  }
  /** Several MP4 files are a narrated EPUB's audio; the picker still takes one M4B file for an audiobook. */
  if (!type || files.reduce((n, b) => n + b, 0) > maxBytes) return null
  return { type, files }
}

function parseAudioChapters(value: unknown, fileCount: number): AudioChapter[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_AUDIO_CHAPTERS) return null
  const chapters: AudioChapter[] = []
  for (const item of value) {
    const chapter = parseChapter(item, fileCount)
    if (!chapter) return null
    chapters.push(chapter)
  }
  return chaptersTile(chapters, fileCount) ? chapters : null
}

/** A start the browser sent, checked: `maxBytes` caps each file and the audiobook as a whole. */
export function parseAudiobookStart(value: unknown, maxBytes: number, now = new Date()): AudiobookStart | null {
  if (!isObject(value)) return null
  if (!only(value, ['title', 'author', 'narrator', 'language', 'details', 'files', 'chapters', 'cover'])) return null
  const title = line(value.title, TITLE_MAX)
  const author = line(value.author, AUTHOR_MAX)
  const language = typeof value.language === 'string' ? value.language.trim() : ''
  const narrator = parseNarrator(value.narrator)
  if (!title || !author || narrator === undefined || !LANGUAGE_TAG.test(language) || typeof value.cover !== 'boolean')
    return null
  const details = parseBookDetails(value.details, now)
  if (!details) return null
  const audio = parseAudioFiles(value.files, maxBytes)
  if (!audio) return null
  const chapters = parseAudioChapters(value.chapters, audio.files.length)
  if (!chapters) return null
  return {
    title,
    author,
    narrator,
    language,
    details,
    type: audio.type,
    files: audio.files,
    chapters,
    cover: value.cover,
  }
}
