/**
 * The reasons the server gives, in English, for audio it couldn't read, besides ffprobe's own words. The browser knows
 * each one and says it in the reader's language.
 */
export const SERVER_UNREADABLE = {
  notM4b: 'it isn’t an M4B file',
  notMp3File: 'it isn’t an MP3 file',
  notAac: 'its sound isn’t AAC',
  notMp3: 'its sound isn’t MP3',
  noSound: 'it has no sound track',
  short: 'it’s shorter than a second',
  long: 'it’s longer than 48 hours',
  chapters: 'its chapters don’t fit its length',
  unread: 'it couldn’t be read',
} as const
