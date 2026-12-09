import { describe, expect, it } from 'vitest'
import { parseClock, readSmil } from '~/shared/import/smil'

describe('parseClock', () => {
  it('reads full and partial clock values', () => {
    expect(parseClock('1:02:03.5')).toBe(3_723_500)
    expect(parseClock('0:00:01.234')).toBe(1234)
    expect(parseClock('02:03.5')).toBe(123_500)
    expect(parseClock('00:00')).toBe(0)
    expect(parseClock('124:00:00')).toBe(124 * 3_600_000)
  })

  it('reads timecounts in hours, minutes, seconds and milliseconds, seconds when no unit is given', () => {
    expect(parseClock('3.5s')).toBe(3500)
    expect(parseClock('1500ms')).toBe(1500)
    expect(parseClock('2min')).toBe(120_000)
    expect(parseClock('0.5h')).toBe(1_800_000)
    expect(parseClock('12.3')).toBe(12_300)
    expect(parseClock('7')).toBe(7000)
  })

  it('allows spaces around the value and rounds to the millisecond', () => {
    expect(parseClock('  4.25s ')).toBe(4250)
    expect(parseClock('0.0006s')).toBe(1)
    expect(parseClock('1.2344')).toBe(1234)
  })

  it('answers null for anything else', () => {
    for (const bad of ['', ' ', 'abc', '-1s', '1:60', '1:00:60', '1:2:3:4', '3 s', '1.5.2', '5sec', '1:', ':30', '1e3'])
      expect(parseClock(bad), bad).toBeNull()
  })
})

const smil = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><smil xmlns="http://www.w3.org/ns/SMIL" xmlns:epub="http://www.idpf.org/2007/ops" version="3.0"><body>${body}</body></smil>`

describe('readSmil', () => {
  it('reads each par in document order, nested seqs included, with paths resolved against the SMIL file', () => {
    const xml = smil(
      `<seq epub:textref="../text/one.xhtml"><par id="a"><text src="../text/one.xhtml#s1"/><audio src="../audio/one.mp3" clipBegin="0s" clipEnd="2.5s"/></par>` +
        `<seq epub:type="aside"><par id="b"><text src="../text/one.xhtml#s2"/><audio src="../audio/one.mp3" clipBegin="2.5s" clipEnd="0:00:04.000"/></par></seq>` +
        `<par id="c"><text src="two.xhtml#s3"/><audio src="sound%20file.mp3" clipBegin="4s" clipEnd="5s"/></par></seq>`,
    )
    expect(readSmil(xml, 'OEBPS/smil/one.smil')).toEqual([
      { textSrc: 'OEBPS/text/one.xhtml#s1', audioSrc: 'OEBPS/audio/one.mp3', beginMs: 0, endMs: 2500 },
      { textSrc: 'OEBPS/text/one.xhtml#s2', audioSrc: 'OEBPS/audio/one.mp3', beginMs: 2500, endMs: 4000 },
      { textSrc: 'OEBPS/smil/two.xhtml#s3', audioSrc: 'OEBPS/smil/sound file.mp3', beginMs: 4000, endMs: 5000 },
    ])
  })

  it('reads attributes in any case, and decodes entities in paths', () => {
    const xml = smil(
      '<par><TEXT SRC="one.xhtml#a&amp;b"/><Audio Src="one.mp3" CLIPBEGIN="1s" clipend="2s"/></par>' +
        '<par><text src="one.xhtml#c"/><audio src="one.mp3" clipbegin="2s" clipEnd="3s"/></par>',
    )
    expect(readSmil(xml, 'one.smil')).toEqual([
      { textSrc: 'one.xhtml#a&b', audioSrc: 'one.mp3', beginMs: 1000, endMs: 2000 },
      { textSrc: 'one.xhtml#c', audioSrc: 'one.mp3', beginMs: 2000, endMs: 3000 },
    ])
  })

  it('takes a missing clipBegin as the start of the file, as SMIL does', () => {
    const xml = smil('<par><text src="one.xhtml#a"/><audio src="one.mp3" clipEnd="1.5s"/></par>')
    expect(readSmil(xml, 'one.smil')).toEqual([
      { textSrc: 'one.xhtml#a', audioSrc: 'one.mp3', beginMs: 0, endMs: 1500 },
    ])
  })

  it('skips a par with no text, no audio, no end, a bad time or an end not after its begin', () => {
    const xml = smil(
      [
        '<par><audio src="one.mp3" clipBegin="0s" clipEnd="1s"/></par>',
        '<par><text src="one.xhtml#a"/></par>',
        '<par><text src="one.xhtml#a"/><audio src="one.mp3" clipBegin="0s"/></par>',
        '<par><text src="one.xhtml#a"/><audio src="one.mp3" clipBegin="soon" clipEnd="1s"/></par>',
        '<par><text src="one.xhtml#a"/><audio src="one.mp3" clipBegin="2s" clipEnd="2s"/></par>',
        '<par><text src="one.xhtml#a"/><audio src="one.mp3" clipBegin="3s" clipEnd="2s"/></par>',
        '<par><text src=""/><audio src="one.mp3" clipBegin="0s" clipEnd="1s"/></par>',
        '<par><text src="one.xhtml#a"/><audio src="" clipBegin="0s" clipEnd="1s"/></par>',
        '<par><text src="one.xhtml#kept"/><audio src="one.mp3" clipBegin="5s" clipEnd="6s"/></par>',
      ].join(''),
    )
    expect(readSmil(xml, 'one.smil')).toEqual([
      { textSrc: 'one.xhtml#kept', audioSrc: 'one.mp3', beginMs: 5000, endMs: 6000 },
    ])
  })

  it('answers nothing for a SMIL file with no pars, or one that is not SMIL', () => {
    expect(readSmil(smil('<seq></seq>'), 'one.smil')).toEqual([])
    expect(readSmil('not xml at all', 'one.smil')).toEqual([])
  })
})
