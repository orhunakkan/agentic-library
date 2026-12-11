import { describe, expect, it } from 'vitest'
import { csvFile, csvRow } from '~/shared/lib/csv'

describe('csvRow', () => {
  it('quotes every field, doubles its quotes and ends with CRLF', () => {
    expect(csvRow(['plain', 'say "hi"', 'a,b', 'two\nlines'])).toBe('"plain","say ""hi""","a,b","two\nlines"\r\n')
  })

  it.each(['=SUM(A1)', '+1', '-1', '@cmd', '\tx', '\rx'])(
    'keeps a spreadsheet from running %j as a formula',
    (value) => {
      expect(csvRow([value])).toBe(`"'${value}"\r\n`)
    },
  )
})

describe('csvFile', () => {
  it('puts a byte order mark before the rows', () => {
    expect(csvFile([csvRow(['a']), csvRow(['b'])])).toBe('﻿"a"\r\n"b"\r\n')
  })
})
