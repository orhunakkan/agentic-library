import { describe, expect, it } from 'vitest'
import { problemsWith } from '../../../../scripts/i18n/check-message'

describe('problemsWith', () => {
  it('accepts a good translation, with its arguments, tags and plural forms', () => {
    expect(
      problemsWith('Hello {name}, welcome to Folio.', 'Hola {name}, te damos la bienvenida a Folio.', 'es'),
    ).toEqual([])
    expect(
      problemsWith(
        '{count, plural, one {# book in <0>{shelf}</0>} other {# books in <0>{shelf}</0>}}',
        '{count, plural, one {# Buch in <0>{shelf}</0>} other {# Bücher in <0>{shelf}</0>}}',
        'de',
      ),
    ).toEqual([])
    expect(problemsWith('Read <0/> now', '<0/> jetzt lesen', 'de')).toEqual([])
  })

  it('names ICU that doesn’t parse', () => {
    expect(problemsWith('Hello {name}', 'Hallo {name', 'de')).toEqual([expect.stringMatching(/^The ICU doesn’t parse/)])
  })

  it('names an argument missing, added, or of another type', () => {
    expect(problemsWith('{a} and {b}', '{a} y', 'es')).toEqual(['The argument {b} is missing.'])
    expect(problemsWith('{a}', '{a} {c}', 'es')).toEqual(['The argument {c} isn’t in the English.'])
    expect(problemsWith('{n, plural, one {#} other {#}}', '{n}', 'es')).toEqual([
      'The argument {n} is a plural in the English, and plain here.',
    ])
  })

  it('finds arguments inside plural branches too', () => {
    expect(
      problemsWith('{n, plural, one {# in {shelf}} other {# in {shelf}}}', '{n, plural, one {#} other {#}}', 'es'),
    ).toEqual(['The argument {shelf} is missing.'])
  })

  it('names a tag missing, added or not closed within its own branch', () => {
    expect(problemsWith('Open <0>the page</0>', 'Abre la página', 'es')).toEqual(['The tag <0> is missing.'])
    expect(problemsWith('Open the page', 'Abre <0>la página</0>', 'es')).toEqual(['The tag <0> isn’t in the English.'])
    expect(problemsWith('Line<0/>break', 'Línea break', 'es')).toEqual(['The tag <0/> is missing.'])
    expect(
      problemsWith(
        '{n, plural, one {<0>#</0> book} other {<0>#</0> books}}',
        '{n, plural, one {<0># libro} other {</0># libros}}',
        'es',
      ),
    ).toEqual(['The tag <0> isn’t closed in the branch “one”.', 'The tag <0> isn’t closed in the branch “other”.'])
  })

  it('wants every plural category the language uses for 0 to 999, and no other', () => {
    expect(problemsWith('{n, plural, one {# day} other {# days}}', '{n, plural, other {# días}}', 'es')).toEqual([
      'The plural {n} lacks the “one” form, which es uses.',
    ])
    expect(
      problemsWith('{n, plural, one {# day} other {# days}}', '{n, plural, one {# Tag} few {#} other {# Tage}}', 'de'),
    ).toEqual(['The plural {n} has a “few” form, which de doesn’t use.'])
  })

  it('allows Spanish “many”, used from a million, without needing it', () => {
    expect(
      problemsWith(
        '{n, plural, one {# day} other {# days}}',
        '{n, plural, one {# día} many {# de días} other {# días}}',
        'es',
      ),
    ).toEqual([])
  })

  it('allows =0 and the like only where the English has them', () => {
    expect(
      problemsWith('{n, plural, =0 {none} one {#} other {#}}', '{n, plural, =0 {ninguno} one {#} other {#}}', 'es'),
    ).toEqual([])
    expect(problemsWith('{n, plural, one {#} other {#}}', '{n, plural, =0 {ninguno} one {#} other {#}}', 'es')).toEqual(
      ['The plural {n} has an exact form “=0” that the English doesn’t.'],
    )
  })

  it('names space added or lost at either end', () => {
    expect(problemsWith('Hello ', 'Hola', 'es')).toEqual(['The space at the end is lost.'])
    expect(problemsWith('Hello', ' Hola', 'es')).toEqual(['A space is added at the start.'])
  })

  it('names Folio lost', () => {
    expect(problemsWith('Sign in to Folio', 'Inicia sesión', 'es')).toEqual(['“Folio” is lost.'])
  })

  it('wants German quotation marks in German', () => {
    expect(problemsWith('Delete “{name}”?', '„{name}“ löschen?', 'de')).toEqual([])
    expect(problemsWith('Delete “{name}”?', '“{name}” löschen?', 'de')).toEqual([
      'German closes a quotation with “, not ”.',
      'The „ and “ don’t pair up.',
    ])
    expect(problemsWith('Delete “{name}”?', '„{name}„ löschen?', 'de')).toEqual(['The „ and “ don’t pair up.'])
  })

  it('names a select’s form missing or added', () => {
    const source = '{kind, select, book {A book} article {An article} other {Something}}'
    expect(problemsWith(source, '{kind, select, book {Un libro} article {Un artículo} other {Algo}}', 'es')).toEqual([])
    expect(problemsWith(source, '{kind, select, book {Un libro} other {Algo}}', 'es')).toEqual([
      'The select {kind} lacks the “article” form.',
    ])
    expect(
      problemsWith(source, '{kind, select, book {Un libro} article {Un artículo} note {Una nota} other {Algo}}', 'es'),
    ).toEqual(['The select {kind} has a “note” form the English doesn’t.'])
  })

  it('names a tag used more often than in the English', () => {
    expect(problemsWith('Open <0>the page</0>', 'Abre <0>la</0> <0>página</0>', 'es')).toEqual([
      'The tag <0> appears 2 times, and once in the English.',
    ])
    expect(
      problemsWith(
        '{n, plural, one {<0>#</0> book} other {<0>#</0> books}}',
        '{n, plural, one {<0>#</0> libro} other {<0>#</0> libros}}',
        'es',
      ),
    ).toEqual([])
  })
})
