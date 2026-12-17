import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { MdView } from '~/client/features/github-repos/MdView'
import { readPage } from '~/client/features/highlights/dom-text'
import { RunCodeContext } from '~/client/features/run-code/RunButtons'
import type { RunTarget } from '~/client/features/run-code/RunDialog'
import type { MdNode, RenderedMarkdown } from '~/shared/github-repos/md-node'
import { mdText } from '~/shared/github-repos/md-text'
import RENDERED from '../../../../fixtures/github/__snapshots__/rendered-markdown.json'
import { mountAt } from '../../../../support/client/router'

/**
 * Every Markdown file the GitHub stub serves, and the renderer test's README, which has front matter, an alert, task
 * boxes, a table, a fence and a details element, as the server renders them.
 */
const FILES = Object.entries(RENDERED as Record<string, RenderedMarkdown>)

const RUN = { open: () => {} }

async function drawn(markdown: RenderedMarkdown, showExternal: boolean, pictureShows: boolean) {
  await mountAt(
    '/account/repos/r',
    <RunCodeContext.Provider value={RUN}>
      <div data-testid="md-root">
        <MdView
          repoId="r"
          nodes={markdown.nodes}
          frontMatter={markdown.frontMatter}
          showExternal={showExternal}
          pictureShows={() => pictureShows}
        />
      </div>
    </RunCodeContext.Provider>,
  )
  return page.getByTestId('md-root').element() as HTMLElement
}

describe('MdView and mdText', () => {
  it.each(
    FILES.flatMap(([name, markdown]) => [
      [`${name}, pictures hidden`, markdown, false] as const,
      [`${name}, pictures shown`, markdown, true] as const,
    ]),
  )('read the same text for %s', async (_, markdown, pictures) => {
    const root = await drawn(markdown, pictures, pictures)
    expect(readPage(root).text).toBe(mdText(markdown).text)
  })

  it('draws the parts that aren’t the file’s text, and leaves them out of the text', async () => {
    const markdown = (RENDERED as Record<string, RenderedMarkdown>)['renderer README'] as RenderedMarkdown
    const root = await drawn(markdown, false, false)
    const text = readPage(root).text
    await expect.element(page.getByTestId('repo-front-matter')).toBeVisible()
    await expect.element(page.getByText('Note', { exact: true })).toBeVisible()
    await expect.element(page.getByTestId('run-open')).toBeVisible()
    await expect.element(page.getByTestId('repo-external-image')).toBeVisible()
    expect(text).not.toContain('A repository Folio renders.')
    expect(text).not.toMatch(/^Note|Run|badge/)
    expect(text).toContain('Useful information.')
  })
})

describe('the Run buttons of a Markdown file', () => {
  const fence = (lang: string | null, code: string): MdNode => ({
    t: 'code',
    lang,
    code: { palette: [['', '']], lines: code.split('\n').map((line) => [[line, 0, 0]]), highlighted: false },
  })

  it('give the examples above in the same language, numbered in the file, and none to the first', async () => {
    const opened: RunTarget[] = []
    await mountAt(
      '/account/repos/r',
      <RunCodeContext.Provider value={{ open: (target) => opened.push(target) }}>
        <MdView
          repoId="r"
          nodes={[
            fence('python', 'a = 1\nb = 2'),
            fence('ruby', 'puts 1'),
            fence('sql', 'select 1'),
            { t: 'alert', kind: 'note', c: [fence('python', 'print(a)')] },
            fence('python', 'print(b)'),
          ]}
          frontMatter={[]}
          showExternal={false}
          pictureShows={() => false}
        />
      </RunCodeContext.Provider>,
    )
    const buttons = page.getByTestId('run-open')
    for (const i of [0, 1, 3]) await buttons.nth(i).click()
    const [first, sql, last] = opened
    expect(first).toMatchObject({ key: 'fence-1', code: 'a = 1\nb = 2' })
    expect(first?.above).toBeUndefined()
    expect(await sql?.above?.()).toEqual([])
    expect(last).toMatchObject({ key: 'fence-4', code: 'print(b)' })
    expect(await last?.above?.()).toEqual([
      { key: 'fence-1', page: null, number: 1, lang: 'python', code: 'a = 1\nb = 2' },
      { key: 'fence-3', page: null, number: 3, lang: 'python', code: 'print(a)' },
    ])
  })
})
