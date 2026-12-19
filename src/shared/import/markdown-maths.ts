import type { MarkedExtension, Tokens } from 'marked'
import { escapeHtml } from './render.ts'

/** Turns TeX into a MathML string, or gives null when the TeX can't be read. */
export type ToMathml = (tex: string, display: boolean) => string | null

/** Loads the TeX converter, which only a book with maths needs. */
export type MathsLoader = () => Promise<ToMathml>

/** Whether Markdown could hold maths: a dollar sign, or a fenced block in the language `math`. */
export function needsMaths(markdown: string): boolean {
  return markdown.includes('$') || /^ {0,3}(?:`{3,}|~{3,})[ \t]*math\b/m.test(markdown)
}

interface MathsToken extends Tokens.Generic {
  tex: string
  display: boolean
}

const DISPLAY_BLOCK = /^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/
const DISPLAY_INLINE = /^\$\$((?:\\[\s\S]|[^\\$])+?)\$\$/
/**
 * Pandoc's rule for inline maths: the opening `$` has no space after it, the closing one no space before it and no
 * digit after it, so `$5 and $10` stays text. A backslash keeps the next character in the TeX, `\$` included.
 */
const INLINE = /^\$(?=\S)((?:\\[\s\S]|[^\\$])+?)(?<=\S)\$(?!\d)/
const UNESCAPED_DOLLAR = /(?<!\\)\$/

/**
 * A marked extension for maths in Markdown: `$$…$$` and a fenced `math` block are display maths, `$…$` inline
 * maths. Its tokenizers run before marked's own, escapes included, so `\{` and `\\` reach `toMathml` as written.
 * Code spans and code blocks are left alone. TeX that `toMathml` can't read is kept as code.
 */
export function mathsExtension(toMathml: ToMathml): MarkedExtension {
  const formula = (tex: string, { display, block }: { display: boolean; block: boolean }) => {
    const mathml = toMathml(tex, display)
    if (mathml !== null) return mathml
    const code = `<code>${escapeHtml(tex)}</code>`
    return block ? `<p>${code}</p>\n` : code
  }
  return {
    extensions: [
      {
        name: 'mathsBlock',
        level: 'block',
        start: (src) => /^ {0,3}\$\$/m.exec(src)?.index,
        tokenizer(src): MathsToken | undefined {
          const match = DISPLAY_BLOCK.exec(src)
          if (!match) return undefined
          return { type: 'mathsBlock', raw: match[0], tex: (match[1] ?? '').trim(), display: true }
        },
        renderer: (token) => formula((token as MathsToken).tex, { display: true, block: true }),
      },
      {
        name: 'mathsInline',
        level: 'inline',
        start: (src) => UNESCAPED_DOLLAR.exec(src)?.index,
        tokenizer(src): MathsToken | undefined {
          const display = DISPLAY_INLINE.exec(src)
          if (display) return { type: 'mathsInline', raw: display[0], tex: (display[1] ?? '').trim(), display: true }
          const inline = INLINE.exec(src)
          if (!inline) return undefined
          return { type: 'mathsInline', raw: inline[0], tex: inline[1] ?? '', display: false }
        },
        renderer: (token) =>
          formula((token as MathsToken).tex, { display: (token as MathsToken).display, block: false }),
      },
      {
        name: 'code',
        renderer: (token) =>
          token.lang === 'math' ? formula(String(token.text ?? '').trim(), { display: true, block: true }) : false,
      },
    ],
  }
}

let temml: Promise<ToMathml> | null = null

/**
 * Temml, loaded once and only when a book has maths. It writes MathML Core with the TeX as an annotation, which the
 * walker keeps as the formula's TeX. TeX it can't parse gives null rather than a red error.
 * Options: https://temml.org/docs/en/administration.html#options
 */
export const loadTemml: MathsLoader = () => {
  temml ??= import('temml').then(({ default: converter }) => (tex: string, display: boolean) => {
    try {
      return converter.renderToString(tex, { displayMode: display, annotate: true, throwOnError: true })
    } catch {
      return null
    }
  })
  return temml
}
