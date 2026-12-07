import '~/client/styles/app.css'
import { describe, expect, it } from 'vitest'
import { mount } from '../../../support/client/mount'

/**
 * A page of a book's text in each direction, with the parts whose sides depend on it, inside the tone the reader
 * always sets, which gives the quote rule its colour.
 */
function Prose({ dir }: { dir: 'ltr' | 'rtl' }) {
  return (
    <div data-tone="default">
      <div className="prose-reader" dir={dir} data-testid={`prose-${dir}`}>
        <blockquote>
          <p>quote</p>
        </blockquote>
        <ul>
          <li>item</li>
        </ul>
        <table>
          <tbody>
            <tr>
              <td>cell</td>
            </tr>
          </tbody>
        </table>
        <pre>
          <code>let x = 1</code>
        </pre>
        <p>
          <code>inline</code>
        </p>
        <p data-formula />
        <aside className="notes">
          <ol>
            <li data-mark="1">
              <p>note</p>
            </li>
          </ol>
        </aside>
      </div>
    </div>
  )
}

function part(dir: 'ltr' | 'rtl', selector: string): Element {
  const element = document.querySelector(`[data-testid="prose-${dir}"] ${selector}`)
  if (!element) throw new Error(`no ${selector}`)
  return element
}

const px = (value: string) => Number.parseFloat(value)

describe('the reader’s prose in each direction', () => {
  it('rules and indents a quote on the side its lines start, left or right', () => {
    mount(
      <>
        <Prose dir="ltr" />
        <Prose dir="rtl" />
      </>,
    )
    const ltr = getComputedStyle(part('ltr', 'blockquote'))
    expect(px(ltr.borderLeftWidth)).toBe(2)
    expect(px(ltr.borderRightWidth)).toBe(0)
    expect(px(ltr.paddingLeft)).toBeGreaterThan(0)

    const rtl = getComputedStyle(part('rtl', 'blockquote'))
    expect(px(rtl.borderRightWidth)).toBe(2)
    expect(px(rtl.borderLeftWidth)).toBe(0)
    expect(px(rtl.paddingRight)).toBeGreaterThan(0)
    expect(px(rtl.paddingLeft)).toBe(0)
  })

  it('indents a list from the right in a right-to-left book', () => {
    mount(
      <>
        <Prose dir="ltr" />
        <Prose dir="rtl" />
      </>,
    )
    expect(px(getComputedStyle(part('ltr', 'ul')).marginLeft)).toBeGreaterThan(0)
    expect(px(getComputedStyle(part('rtl', 'ul')).marginRight)).toBeGreaterThan(0)
    expect(px(getComputedStyle(part('rtl', 'ul')).marginLeft)).toBe(0)
  })

  it('starts table cells and note text at the line’s start, and puts note marks at its end', () => {
    mount(<Prose dir="rtl" />)
    expect(getComputedStyle(part('rtl', 'td')).textAlign).toBe('start')
    expect(getComputedStyle(part('rtl', 'aside.notes p')).textAlign).toBe('start')
    expect(getComputedStyle(part('rtl', 'aside.notes li'), '::before').textAlign).toBe('end')
  })

  it('keeps a formula left to right in a right-to-left book, so x + 1 isn’t drawn as 1 + x', () => {
    mount(<Prose dir="rtl" />)
    /** React's JSX has no MathML elements, so the formula goes in as the import renders it, as markup. */
    part('rtl', '[data-formula]').innerHTML = '<math><mi>x</mi><mo>+</mo><mn>1</mn></math>'
    const formula = part('rtl', 'math')
    expect(getComputedStyle(formula).direction).toBe('ltr')
    const [x, , one] = [...formula.children].map((child) => child.getBoundingClientRect().left)
    expect(x).toBeLessThan(one ?? 0)
  })

  it('keeps code reading left to right in a right-to-left book, set apart from the text around it', () => {
    mount(<Prose dir="rtl" />)
    for (const selector of ['pre', 'p > code']) {
      const style = getComputedStyle(part('rtl', selector))
      expect(style.direction, selector).toBe('ltr')
      expect(style.unicodeBidi, selector).toBe('isolate')
    }
  })
})
