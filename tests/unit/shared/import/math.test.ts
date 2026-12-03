import type { HTMLElement } from 'node-html-parser'
import { describe, expect, it } from 'vitest'
import { UploadError } from '~/shared/import/blocks'
import { parseHtml } from '~/shared/import/html'
import {
  checkMath,
  MATH_DEPTH_MAX,
  MATH_NODES_MAX,
  MATH_TAGS,
  MATH_TEXT_MAX,
  type MathChild,
  mathFromHtml,
  renderMath,
} from '~/shared/import/math'

const code = (fn: () => unknown) => {
  try {
    fn()
  } catch (error) {
    return error instanceof UploadError ? error.code : `not an UploadError: ${error}`
  }
  return 'accepted'
}

const fraction: MathChild[] = [
  {
    tag: 'mfrac',
    attrs: { linethickness: '0.1em' },
    children: [
      { tag: 'mi', children: ['a'] },
      { tag: 'mn', children: ['2'] },
    ],
  },
]

describe('checkMath', () => {
  it('takes MathML Core elements with the attributes each allows, cleaned', () => {
    expect(checkMath(fraction)).toEqual(fraction)
    expect(
      checkMath([
        {
          tag: 'mo',
          attrs: { stretchy: 'false', mathvariant: 'normal', class: 'tml-prime tml-x' },
          children: ['\u0007+'],
        },
        'x',
      ]),
    ).toEqual([
      { tag: 'mo', attrs: { stretchy: 'false', mathvariant: 'normal', class: 'tml-prime tml-x' }, children: ['+'] },
      'x',
    ])
    for (const tag of MATH_TAGS) expect(code(() => checkMath([{ tag, children: [] }]))).toBe('accepted')
  })

  it('rejects an element outside the allowlist', () => {
    for (const tag of ['script', 'a', 'math', 'semantics', 'annotation', 'foreignObject', 'maction', 'svg'])
      expect(
        code(() => checkMath([{ tag, children: [] }])),
        tag,
      ).toBe('invalid')
  })

  it('rejects an attribute outside the allowlist, or on the wrong element', () => {
    for (const attrs of [
      { href: 'javascript:alert(1)' },
      { style: 'color:red' },
      { id: 'x' },
      { onclick: 'x' },
      { mathcolor: 'red' },
      { mathbackground: 'red' },
      { stretchy: 'true' },
      JSON.parse('{"__proto__": "x"}'),
      { constructor: 'x' },
    ])
      expect(
        code(() => checkMath([{ tag: 'mi', attrs, children: [] }])),
        JSON.stringify(attrs),
      ).toBe('invalid')
    expect(code(() => checkMath([{ tag: 'mfrac', attrs: { accent: 'true' }, children: [] }]))).toBe('invalid')
    expect(code(() => checkMath([{ tag: 'mover', attrs: { accent: 'true' }, children: [] }]))).toBe('accepted')
  })

  it('rejects a value that could leave its quotes or reach CSS or a URL', () => {
    for (const value of ['"x', "'x", '<x>', 'url(x)', 'a:b', 'a;b', '(1)', 'x'.repeat(101), 1])
      expect(
        code(() => checkMath([{ tag: 'mi', attrs: { mathvariant: value }, children: [] }])),
        String(value),
      ).toBe('invalid')
    expect(code(() => checkMath([{ tag: 'mi', attrs: { class: 'tml-a evil' }, children: [] }]))).toBe('invalid')
    expect(code(() => checkMath([{ tag: 'mspace', attrs: { width: '-0.5em' }, children: [] }]))).toBe('accepted')
  })

  it('rejects a shape that is not a tree of elements and text', () => {
    for (const value of [
      null,
      'x',
      {},
      [1],
      [{ tag: 'mi' }],
      [{ tag: 'mi', children: 'x' }],
      [{ tag: 'mi', children: [], x: 1 }],
    ])
      expect(
        code(() => checkMath(value)),
        JSON.stringify(value),
      ).toBe('invalid')
  })

  it('caps a formula’s depth, nodes and text', () => {
    const deep = (depth: number): MathChild => (depth === 1 ? 'x' : { tag: 'mrow', children: [deep(depth - 1)] })
    expect(code(() => checkMath([deep(MATH_DEPTH_MAX)]))).toBe('accepted')
    expect(code(() => checkMath([deep(MATH_DEPTH_MAX + 1)]))).toBe('too-long')
    expect(code(() => checkMath(Array.from({ length: MATH_NODES_MAX }, () => 'x')))).toBe('accepted')
    expect(code(() => checkMath(Array.from({ length: MATH_NODES_MAX + 1 }, () => 'x')))).toBe('too-long')
    expect(code(() => checkMath(['x'.repeat(MATH_TEXT_MAX)]))).toBe('accepted')
    expect(code(() => checkMath(['x'.repeat(MATH_TEXT_MAX / 2), 'x'.repeat(MATH_TEXT_MAX / 2 + 1)]))).toBe('too-long')
  })
})

describe('renderMath', () => {
  it('writes the elements and their attributes, escaping text and values', () => {
    expect(renderMath(fraction)).toBe('<mfrac linethickness="0.1em"><mi>a</mi><mn>2</mn></mfrac>')
    expect(renderMath([{ tag: 'mo', children: ['<&>'] }])).toBe('<mo>&lt;&amp;&gt;</mo>')
  })

  it('writes only listed names, whatever it is given', () => {
    const hostile = [
      { tag: 'script', children: ['alert(1)'] },
      { tag: 'mi', attrs: { onclick: 'x', mathvariant: 'bold"onclick="x' }, children: ['y'] },
    ] as unknown as MathChild[]
    expect(renderMath(hostile)).toBe('alert(1)<mi mathvariant="bold&quot;onclick=&quot;x">y</mi>')
  })
})

describe('mathFromHtml', () => {
  const read = (html: string, dropped: string[] = []) =>
    mathFromHtml(parseHtml(html).querySelector('math, m\\:math') as HTMLElement, (el) => dropped.push(el.text))

  it('reads a formula’s elements, text and allowed attributes', () => {
    expect(read('<math><mfrac linethickness="0" style="color:red"><mi>a</mi> <mn> 2 </mn></mfrac></math>')).toEqual([
      {
        tag: 'mfrac',
        attrs: { linethickness: '0' },
        children: [
          { tag: 'mi', children: ['a'] },
          { tag: 'mn', children: ['2'] },
        ],
      },
    ])
  })

  it('strips a namespace prefix', () => {
    expect(read('<m:math><m:msup><m:mi>x</m:mi><m:mn>2</m:mn></m:msup></m:math>')).toEqual([
      {
        tag: 'msup',
        children: [
          { tag: 'mi', children: ['x'] },
          { tag: 'mn', children: ['2'] },
        ],
      },
    ])
  })

  it('keeps the first child of semantics and drops its annotations, telling the caller', () => {
    const dropped: string[] = []
    expect(
      read(
        '<math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x</annotation><annotation-xml><mi>y</mi></annotation-xml></semantics></math>',
        dropped,
      ),
    ).toEqual([{ tag: 'mrow', children: [{ tag: 'mi', children: ['x'] }] }])
    expect(dropped).toEqual(['x', 'y'])
  })

  it('unwraps an element it doesn’t know, keeping its children, and drops colours', () => {
    expect(read('<math><mfenced mathcolor="red"><mi mathbackground="#fff">x</mi></mfenced></math>')).toEqual([
      { tag: 'mi', children: ['x'] },
    ])
  })
})

describe('sizes in maths attributes', () => {
  const attr = (tag: string, attrs: Record<string, string>) => () => checkMath([{ tag, attrs, children: [] }])

  it('takes sizes a formula needs, and refuses ones big enough to draw over the page', () => {
    for (const ok of [
      attr('mspace', { width: '0.1667em' }),
      attr('mi', { mathsize: '200%' }),
      attr('mpadded', { voffset: '-0.5em' }),
    ])
      expect(code(ok)).toBe('accepted')
    for (const big of [
      attr('mspace', { width: '99999em' }),
      attr('mpadded', { voffset: '-101em' }),
      attr('mi', { mathsize: '5000%' }),
      attr('mpadded', { lspace: '1e9em' }),
    ])
      expect(code(big)).toBe('invalid')
  })

  it('drops such a size when reading a book’s MathML', () => {
    expect(
      mathFromHtml(parseHtml('<math><mspace width="99999em"/><mi>x</mi></math>').firstChild as HTMLElement),
    ).toEqual([
      { tag: 'mspace', children: [] },
      { tag: 'mi', children: ['x'] },
    ])
  })
})
