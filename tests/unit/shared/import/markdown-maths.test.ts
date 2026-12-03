import { Marked } from 'marked'
import { describe, expect, it } from 'vitest'
import { mathsExtension, needsMaths, type ToMathml } from '~/shared/import/markdown-maths'

/** Renders Markdown with the maths extension, through a stand-in for Temml that records what it was given. */
function render(markdown: string, toMathml?: ToMathml) {
  const calls: [string, boolean][] = []
  const convert: ToMathml =
    toMathml ??
    ((tex, display) => {
      calls.push([tex, display])
      return `<math${display ? ' display="block"' : ''}>[${tex}]</math>`
    })
  const html = (new Marked({ gfm: true, async: false }, mathsExtension(convert)).parse(markdown) as string).trim()
  return { html, calls }
}

describe('mathsExtension', () => {
  it('turns $…$ into inline maths', () => {
    expect(render('Let $x^2$ grow.')).toEqual({ html: '<p>Let <math>[x^2]</math> grow.</p>', calls: [['x^2', false]] })
  })

  it('turns $$…$$ into display maths, on its own or inside a paragraph', () => {
    expect(render('$$\n\\frac{a}{b}\n$$')).toEqual({
      html: '<math display="block">[\\frac{a}{b}]</math>',
      calls: [['\\frac{a}{b}', true]],
    })
    expect(render('So $$a+b$$ holds.').calls).toEqual([['a+b', true]])
  })

  it('turns a fenced block in the language math into display maths', () => {
    expect(render('```math\na^2 + b^2\n```')).toEqual({
      html: '<math display="block">[a^2 + b^2]</math>',
      calls: [['a^2 + b^2', true]],
    })
  })

  it('keeps \\$ as a dollar sign', () => {
    expect(render('It costs \\$5, or \\$6.')).toEqual({ html: '<p>It costs $5, or $6.</p>', calls: [] })
  })

  it('follows pandoc: no space inside the dollars, and no digit after the closing one', () => {
    expect(render('Pay $5 and $10 today.')).toEqual({ html: '<p>Pay $5 and $10 today.</p>', calls: [] })
    expect(render('A $ x$ and $y $ and $z$5.').calls).toEqual([])
  })

  it('leaves code spans and code blocks alone', () => {
    expect(render('Use `$x$` here.\n\n```\n$y$\n```')).toEqual({
      html: '<p>Use <code>$x$</code> here.</p>\n<pre><code>$y$\n</code></pre>',
      calls: [],
    })
  })

  it('keeps TeX that can’t be converted as code', () => {
    expect(render('Bad $x^$ and\n\n$$\\frac{1$$', () => null).html).toBe(
      '<p>Bad <code>x^</code> and</p>\n<p><code>\\frac{1</code></p>',
    )
  })

  it('hands TeX over before Markdown escapes reach it', () => {
    expect(render('Set $\\{x\\} \\\\ y_1 * z_2 *w*$ here.').calls).toEqual([['\\{x\\} \\\\ y_1 * z_2 *w*', false]])
  })

  it('escapes TeX shown as code', () => {
    expect(render('$<b>&$', () => null).html).toBe('<p><code>&lt;b&gt;&amp;</code></p>')
  })
})

describe('needsMaths', () => {
  it('needs Temml only for a dollar sign or a math fence', () => {
    expect(needsMaths('Plain text, no money.')).toBe(false)
    expect(needsMaths('```js\nx\n```')).toBe(false)
    expect(needsMaths('Costs $5.')).toBe(true)
    expect(needsMaths('```math\nx\n```')).toBe(true)
    expect(needsMaths('~~~ math\nx\n~~~')).toBe(true)
  })
})
