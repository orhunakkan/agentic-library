/** A spreadsheet runs a cell that starts with one of these as a formula (OWASP's CSV injection list). */
const FORMULA_START = /^[=+\-@\t\r]/

/** One field, quoted with its quotes doubled, and an apostrophe first if a spreadsheet would run it. */
function field(value: string): string {
  const safe = FORMULA_START.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

/** One RFC 4180 row: every field quoted, a CRLF line end. */
export const csvRow = (values: readonly string[]) => `${values.map(field).join(',')}\r\n`

/** A CSV file of `lines`, with a byte order mark first so Excel reads accents. */
export const csvFile = (lines: readonly string[]) => `﻿${lines.join('')}`
