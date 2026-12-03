import { describe, expect, it } from 'vitest'
import type { CodeTokens, MdNode, RenderedMarkdown } from '~/shared/github-repos/md-node'
import { codeText, mdText } from '~/shared/github-repos/md-text'
import type { SpeechPageText } from '~/shared/read-aloud/speech-text'

const text = (v: string): MdNode => ({ t: 'text', v })
const el = (tag: Extract<MdNode, { t: 'el' }>['tag'], ...c: MdNode[]): MdNode => ({ t: 'el', tag, c })
const tokens = (...lines: string[]): CodeTokens => ({
  palette: [['#000', '#fff']],
  lines: lines.map((line) => (line ? [[line, 0, 0]] : [])),
  highlighted: true,
})
const markdown = (nodes: MdNode[], patch: Partial<RenderedMarkdown> = {}): RenderedMarkdown => ({
  frontMatter: [],
  nodes,
  externalImages: 0,
  ...patch,
})

const spans = (page: SpeechPageText) => page.blocks.map((b) => [page.text.slice(b.start, b.end), b.kind])

describe('codeText', () => {
  it('joins each line’s runs, and the lines with line breaks', () => {
    const code: CodeTokens = {
      palette: [],
      lines: [
        [
          ['const ', 0, 0],
          ['a', 1, 0],
        ],
        [],
        [['}', 0, 0]],
      ],
      highlighted: true,
    }
    expect(codeText(code)).toBe('const a\n\n}')
  })
})

describe('mdText', () => {
  it('reads text, headings and paragraphs in order, with the line breaks between them', () => {
    const page = mdText(markdown([el('h1', text('Title')), text('\n'), el('p', text('One. '), text('Two.'))]))
    expect(page.text).toBe('Title\nOne. Two.')
    expect(spans(page)).toEqual([
      ['Title', 'heading'],
      ['\n', 'text'],
      ['One. Two.', 'text'],
    ])
  })

  it('keeps inline elements and links inside their block', () => {
    const page = mdText(
      markdown([
        el(
          'p',
          text('Read '),
          {
            t: 'link',
            to: { kind: 'repo', path: 'docs/guide.md', anchor: null },
            c: [el('strong', text('the guide'))],
          },
          text(' and '),
          el('code', text('pnpm i')),
          text('.'),
        ),
      ]),
    )
    expect(spans(page)).toEqual([['Read the guide and pnpm i.', 'text']])
  })

  it('makes each list item, table cell and quote a block of its own', () => {
    const page = mdText(
      markdown([
        el('ul', el('li', text('First')), el('li', text('Second'))),
        el('table', el('tbody', el('tr', el('th', text('Name')), el('td', text('guide'))))),
        el('blockquote', text('Quoted')),
        el('dl', el('dt', text('Term')), el('dd', text('Meaning'))),
      ]),
    )
    expect(spans(page)).toEqual([
      ['First', 'text'],
      ['Second', 'text'],
      ['Name', 'text'],
      ['guide', 'text'],
      ['Quoted', 'text'],
      ['Term', 'text'],
      ['Meaning', 'text'],
    ])
  })

  it('gives a nested block its own span, and starts a new one for its parent’s text after it', () => {
    const page = mdText(markdown([el('li', text('Outer'), el('ul', el('li', text('Inner'))), text('after'))]))
    expect(spans(page)).toEqual([
      ['Outer', 'text'],
      ['Inner', 'text'],
      ['after', 'text'],
    ])
  })

  it('reads a code fence as its lines, in a code block', () => {
    const page = mdText(
      markdown([el('p', text('Run:')), text('\n'), { t: 'code', lang: 'ts', code: tokens('const a = 1', '', 'a') }]),
    )
    expect(page.text).toBe('Run:\nconst a = 1\n\na')
    expect(spans(page).at(-1)).toEqual(['const a = 1\n\na', 'code'])
  })

  it('reads a pre written as HTML as code', () => {
    const page = mdText(markdown([el('pre', text('raw '), el('span', text('text')))]))
    expect(spans(page)).toEqual([['raw text', 'code']])
  })

  it('reads an alert’s body without its title', () => {
    const page = mdText(markdown([{ t: 'alert', kind: 'note', c: [el('p', text('Useful.'))] }]))
    expect(page.text).toBe('Useful.')
    expect(spans(page)).toEqual([['Useful.', 'text']])
  })

  it('leaves out pictures, task boxes and line breaks, and breaks the block at a line break', () => {
    const page = mdText(
      markdown([
        el(
          'p',
          { t: 'img', source: { kind: 'external', src: 'https://x.test/a.png', host: 'x.test' }, alt: 'Badge' },
          { t: 'img', source: { kind: 'repo', path: 'logo.png' }, alt: 'Logo' },
          text('Line one'),
          el('br'),
          text('line two'),
        ),
        el('li', { t: 'task', checked: true }, text(' done')),
        el('hr'),
      ]),
    )
    expect(page.text).toBe('Line oneline two done')
    expect(spans(page)).toEqual([
      ['Line one', 'text'],
      ['line two', 'text'],
      [' done', 'text'],
    ])
  })

  it('leaves out the front matter table', () => {
    const page = mdText(
      markdown([el('p', text('Body'))], { frontMatter: [{ key: 'title', value: 'Sample', yaml: false }] }),
    )
    expect(page.text).toBe('Body')
  })

  it('reads a summary and the hidden part of a details element', () => {
    const page = mdText(markdown([el('details', el('summary', text('More')), text('Hidden text.'))]))
    expect(spans(page)).toEqual([
      ['More', 'text'],
      ['Hidden text.', 'text'],
    ])
  })

  it('makes no block for an empty text node', () => {
    expect(mdText(markdown([el('p', text('')), el('p', text('a'))])).blocks).toEqual([
      { start: 0, end: 1, kind: 'text' },
    ])
  })
})
