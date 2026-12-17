import { parse } from 'node-html-parser'
import { describe, expect, it } from 'vitest'
import { scrollsFirst, uprightNumbers } from '~/client/features/reader/vertical'

const up = (text: string) => `<span class="tcy">${text}</span>`

describe('uprightNumbers', () => {
  it('stands one or two digits upright, and leaves three or more as they are', () => {
    expect(uprightNumbers('<p>第3章、12月25日、2026年</p>')).toBe(
      `<p>第${up('3')}章、${up('12')}月${up('25')}日、2026年</p>`,
    )
  })

  it('leaves digits that touch a Latin letter, also across an inline tag', () => {
    for (const html of ['<p>A4の紙</p>', '<p>3Dの絵</p>', '<p>H<sub>2</sub>O</p>', '<p>1<em>2</em>3</p>', '<p>é5</p>'])
      expect(uprightNumbers(html), html).toBe(html)
  })

  it('leaves the parts of a longer number', () => {
    expect(uprightNumbers('<p>1,000円と3.14</p>')).toBe('<p>1,000円と3.14</p>')
    expect(uprightNumbers('<p>答えは3.次に12,</p>')).toBe(`<p>答えは${up('3')}.次に${up('12')},</p>`)
  })

  it('takes the end of a block as the end of its text', () => {
    expect(uprightNumbers('<p>その1</p><p>2つ目</p><p>Aへ</p>')).toBe(
      `<p>その${up('1')}</p><p>${up('2')}つ目</p><p>Aへ</p>`,
    )
  })

  it('stands a pair of exclamation and question marks upright, and not three', () => {
    expect(uprightNumbers('<p>何!?え??まさか!!だめ?!</p>')).toBe(
      `<p>何${up('!?')}え${up('??')}まさか${up('!!')}だめ${up('?!')}</p>`,
    )
    expect(uprightNumbers('<p>何!!!え!</p>')).toBe('<p>何!!!え!</p>')
  })

  it('leaves tags, entities, code, listings, formulas and readings alone', () => {
    const html =
      '<p data-n="12">&#12;&amp;<code>x 1</code><math><mn>2</mn></math><ruby>十<rt data-highlight-skip>1 0</rt></ruby></p><pre data-lang="python">a = 1\nb ?? c</pre>'
    expect(uprightNumbers(html)).toBe(html)
  })

  it('works in a note’s marker, a ruby’s base and a link', () => {
    expect(uprightNumbers('<a data-chapter="2"><ruby>10<rt data-highlight-skip>じゅう</rt></ruby></a>')).toBe(
      `<a data-chapter="2"><ruby>${up('10')}<rt data-highlight-skip>じゅう</rt></ruby></a>`,
    )
    expect(uprightNumbers('<sup class="note-ref"><button type="button" data-note="1">1</button></sup>')).toBe(
      `<sup class="note-ref"><button type="button" data-note="1">${up('1')}</button></sup>`,
    )
  })

  it('takes a note’s marker apart from the number before it', () => {
    const marker = (text: string) => `<sup class="note-ref"><button type="button" data-note="1">${text}</button></sup>`
    expect(uprightNumbers(`<p>昭和20${marker('3')}年</p>`)).toBe(`<p>昭和${up('20')}${marker(up('3'))}年</p>`)
  })

  it('never changes the text', () => {
    const html = '<h3>第1部</h3><p>A &lt; 12 &amp; 7!? <em>3</em>つ、<a data-chapter="1">4</a>5</p>'
    expect(parse(uprightNumbers(html)).text).toBe(parse(html).text)
  })
})

describe('scrollsFirst', () => {
  /** A block 100 px square holding 300 px each way, scrolled to `left` and `top`. */
  const inBlock = (left: number, top: number) => {
    const block = {
      scrollLeft: left,
      scrollTop: top,
      scrollWidth: 300,
      scrollHeight: 300,
      clientWidth: 100,
      clientHeight: 100,
    }
    return { closest: () => block } as unknown as HTMLElement
  }
  const press = (key: string, target: HTMLElement | null, shiftKey = false) => scrollsFirst({ key, shiftKey, target })

  it('leaves a key to a focused block while it can scroll that way', () => {
    expect(press('ArrowRight', inBlock(0, 0))).toBe(true)
    expect(press('ArrowLeft', inBlock(50, 0))).toBe(true)
    expect(press('PageDown', inBlock(0, 0))).toBe(true)
    expect(press(' ', inBlock(0, 0))).toBe(true)
    expect(press('PageUp', inBlock(0, 50))).toBe(true)
    expect(press(' ', inBlock(0, 50), true)).toBe(true)
  })

  it('gives the key back to the page at the block’s end', () => {
    expect(press('ArrowLeft', inBlock(0, 0))).toBe(false)
    expect(press('ArrowRight', inBlock(200, 0))).toBe(false)
    expect(press('PageDown', inBlock(0, 200))).toBe(false)
    expect(press('PageUp', inBlock(0, 0))).toBe(false)
    expect(press(' ', inBlock(0, 0), true)).toBe(false)
  })

  it('takes no key outside such a block, and no other key', () => {
    expect(press('ArrowRight', { closest: () => null } as unknown as HTMLElement)).toBe(false)
    expect(press('ArrowRight', null)).toBe(false)
    expect(press('a', inBlock(0, 0))).toBe(false)
  })
})
