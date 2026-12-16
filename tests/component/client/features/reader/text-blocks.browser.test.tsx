import { describe, expect, it, onTestFinished } from 'vitest'
import { readPage } from '~/client/features/highlights/dom-text'
import { blockAt, placeStrip, textBlocks, textHeight } from '~/client/features/reader/text-blocks'

/** A page's text root holding `html`, on the page until the test ends. */
function rootOf(html: string): HTMLElement {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.append(root)
  onTestFinished(() => root.remove())
  return root
}

const strip = (name: string) => {
  const element = document.createElement('div')
  element.dataset.highlightSkip = ''
  element.dataset.inkStrip = ''
  element.textContent = `[${name}]`
  return element
}

/** Each block as its tag and where it starts, with the text there, so a wrong offset shows. */
const blocksIn = (root: HTMLElement) => {
  const { text } = readPage(root)
  return textBlocks(root).map(({ element, start }) => [element.tagName.toLowerCase(), text.slice(start, start + 4)])
}

/** Puts `element` after the block the page's text holds `words` in. */
function place(root: HTMLElement, words: string, element: HTMLElement) {
  const block = blockAt(root, readPage(root).text.indexOf(words))
  if (!block) throw new Error('no block')
  placeStrip(block.element, element)
}

describe('textBlocks', () => {
  it('lists paragraphs and headings in order, each from its first character that isn’t a space', () => {
    const root = rootOf('\n  <h2> Head</h2>\n  <p>\n One and <em>more</em> of it</p>\n\n<p>Two.</p>\n')
    expect(blocksIn(root)).toEqual([
      ['h2', 'Head'],
      ['p', 'One '],
      ['p', 'Two.'],
    ])
  })

  it('takes the innermost paragraph or item of a list in a list, and of a quote', () => {
    const root = rootOf(
      '<ul><li>Alfa<ul><li>Beta</li></ul></li><li><p>Gama</p></li></ul>' +
        '<blockquote><p>Delt</p></blockquote><blockquote>Epsi</blockquote><dl><dt>Zeta</dt><dd>Etaa</dd></dl>',
    )
    expect(blocksIn(root)).toEqual([
      ['li', 'Alfa'],
      ['li', 'Beta'],
      ['p', 'Gama'],
      ['p', 'Delt'],
      ['blockquote', 'Epsi'],
      ['dt', 'Zeta'],
      ['dd', 'Etaa'],
    ])
  })

  it('takes a table, a figure, a listing or an aside whole, however deep its text', () => {
    const root = rootOf(
      '<table><tr><td><p>Cell</p></td><td>Next</td></tr></table>' +
        '<figure><pre><code>code</code></pre><figcaption>Capt</figcaption></figure>' +
        '<pre>line</pre><aside><ol><li><p>Note</p></li></ol></aside>',
    )
    expect(blocksIn(root)).toEqual([
      ['table', 'Cell'],
      ['figure', 'code'],
      ['pre', 'line'],
      ['aside', 'Note'],
    ])
  })

  it('leaves out text loose in the root, empty blocks, and what isn’t the page’s text', () => {
    const root = rootOf('Loose <p> </p><p>Text<button data-highlight-skip>7</button></p><div>Boxx</div>')
    const skipped = strip('not text')
    skipped.innerHTML = '<p>Open the note</p>'
    root.append(skipped)
    expect(blocksIn(root)).toEqual([
      ['p', 'Text'],
      ['div', 'Boxx'],
    ])
    expect(textBlocks(root)[0]?.start).toBe(7)
  })

  it('counts a glossed word’s button as part of its paragraph, as a printed page has them', () => {
    const root = rootOf('<p><button data-gloss>kalam</button> first</p><p>Then <button data-gloss>fiqh</button></p>')
    expect(textBlocks(root).map(({ start }) => start)).toEqual([0, 11])
  })
})

describe('blockAt', () => {
  it('answers the last block starting at or before an offset, else the first, and none on a page without', () => {
    const root = rootOf('<p>Alfa</p><p>Beta</p>')
    const at = (offset: number) => blockAt(root, offset)?.element.textContent
    expect([at(0), at(3), at(4), at(99)]).toEqual(['Alfa', 'Alfa', 'Beta', 'Beta'])
    const late = rootOf('Loose text, then <p>Alfa</p>')
    expect(blockAt(late, 0)?.element.textContent).toBe('Alfa')
    expect(blockAt(rootOf('Only loose text'), 0)).toBeNull()
  })
})

describe('textHeight', () => {
  it('is the page’s height without the strips in it, so auto-scroll keeps its pace', () => {
    const root = rootOf('<p style="margin: 0; height: 100px">Alfa</p><p style="margin: 0; height: 50px">Beta</p>')
    const tall = strip('1')
    tall.style.cssText = 'box-sizing: border-box; height: 80px; padding-block: 12px'
    place(root, 'Alfa', tall)
    expect(root.offsetHeight).toBe(230)
    expect(textHeight(root)).toBe(150)
  })
})

describe('placeStrip', () => {
  it('puts strips after their block in the order they come, and leaves one already there where it is', () => {
    const root = rootOf('<p>Alfa</p><p>Beta</p>')
    const [first, second] = [strip('1'), strip('2')]
    place(root, 'Alfa', first)
    place(root, 'Alfa', second)
    expect(root.textContent).toBe('Alfa[1][2]Beta')
    const moves = new MutationObserver(() => {})
    moves.observe(root, { childList: true, subtree: true })
    place(root, 'Alfa', first)
    place(root, 'Alfa', second)
    expect(moves.takeRecords()).toEqual([])
    moves.disconnect()
    place(root, 'Beta', first)
    expect(root.textContent).toBe('Alfa[2]Beta[1]')
  })

  it('keeps a list valid: inside an item, before the list nested in it or at its end', () => {
    const root = rootOf('<ul><li>Alfa<ul><li>Beta</li></ul></li><li>Gama</li></ul><dl><dt>Delt</dt><dd>Epsi</dd></dl>')
    const first = strip('1')
    const strips = [first, ...['2', '3', '4', '5'].map(strip)]
    for (const [i, words] of ['Alfa', 'Alfa', 'Beta', 'Delt', 'Epsi'].entries()) place(root, words, strips[i] ?? first)
    expect(root.textContent).toBe('Alfa[1][2]Beta[3]GamaDelt[4]Epsi[5]')
    expect(strips.map((element) => element.parentElement?.tagName)).toEqual(['LI', 'LI', 'LI', 'DT', 'DD'])
    place(root, 'Alfa', first)
    expect(root.textContent).toBe('Alfa[1][2]Beta[3]GamaDelt[4]Epsi[5]')
  })

  it('moves no text: the page reads the same with strips in it', () => {
    const root = rootOf('<p>Alfa</p><ul><li>Beta</li></ul><table><tr><td>Gama</td></tr></table>')
    const { text } = readPage(root)
    for (const words of ['Alfa', 'Beta', 'Gama']) place(root, words, strip(words))
    expect(readPage(root).text).toBe(text)
    expect(root.querySelector('table')?.nextElementSibling?.textContent).toBe('[Gama]')
  })
})
