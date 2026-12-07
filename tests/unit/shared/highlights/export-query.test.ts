import { describe, expect, it } from 'vitest'
import { parseExportQuery } from '~/shared/highlights/export-query.ts'

const parse = (query: string) => parseExportQuery(new URLSearchParams(query))

describe('parseExportQuery', () => {
  it('is Markdown with no citation when nothing is asked for, as old links and bookmarks are', () => {
    expect(parse('')).toEqual({ format: 'markdown', cite: null })
  })

  it('reads each format and each citation style', () => {
    expect(parse('format=markdown')).toEqual({ format: 'markdown', cite: null })
    expect(parse('format=csv&cite=apa')).toEqual({ format: 'csv', cite: 'apa' })
    expect(parse('format=json&cite=mla')).toEqual({ format: 'json', cite: 'mla' })
    expect(parse('cite=chicago')).toEqual({ format: 'markdown', cite: 'chicago' })
  })

  it('reads an empty cite, as the form’s "None" sends it, as no citation', () => {
    expect(parse('format=csv&cite=')).toEqual({ format: 'csv', cite: null })
  })

  it('falls back to the default for an unknown, differently cased or inherited value', () => {
    expect(parse('format=pdf&cite=harvard')).toEqual({ format: 'markdown', cite: null })
    expect(parse('format=CSV&cite=APA')).toEqual({ format: 'markdown', cite: null })
    expect(parse('format=toString&cite=constructor')).toEqual({ format: 'markdown', cite: null })
  })

  it('takes the first of a repeated value', () => {
    expect(parse('format=json&format=csv&cite=mla&cite=apa')).toEqual({ format: 'json', cite: 'mla' })
  })
})
