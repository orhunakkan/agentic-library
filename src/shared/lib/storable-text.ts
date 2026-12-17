/** Text as the database can hold it: without NUL characters, or a half of a character that was cut in two. */
export const storableText = (text: string): string => text.replaceAll('\u0000', '').toWellFormed()
