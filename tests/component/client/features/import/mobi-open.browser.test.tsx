import { describe, expect, it } from 'vitest'
import { type FoliateMobiLoader, loadFoliateMobi, openMobi } from '~/client/features/import/mobi-open'
import { openEpub } from '~/shared/import/draft'
import coverUrl from '../../../../fixtures/images/cover.jpg?url'
import pictureUrl from '../../../../fixtures/images/wide.png?url'
import azw3Url from '../../../../fixtures/imports/field-notes.azw3?url'
import epubUrl from '../../../../fixtures/imports/field-notes.epub?url'
import figuresAzw3Url from '../../../../fixtures/imports/figures.azw3?url'
import figuresEpubUrl from '../../../../fixtures/imports/figures.epub?url'
import { type MobiFile, makeMobi } from '../../../../fixtures/mobi'

/** foliate-js itself, which needs DOMParser; mobi-open.test.ts covers the rest under Node. */
const bytesAt = async (url: string) => new Uint8Array(await (await fetch(url)).arrayBuffer())
const mobi = (given: MobiFile, name = 'tides.mobi') => new File([makeMobi(given)], name)

/** foliate itself, reading each section's text as `change` leaves it, as a file from another tool might hold it. */
const changing =
  (change: (text: string) => string): FoliateMobiLoader =>
  async () => {
    const { isMOBI, MOBI } = await loadFoliateMobi()
    class ChangedMobi extends MOBI {
      async open(file: Blob) {
        const book = await super.open(file)
        const loadText = book.loadText.bind(book)
        book.loadText = async (section) => change(await loadText(section))
        return book
      }
    }
    return { isMOBI, MOBI: ChangedMobi }
  }

describe('openMobi', () => {
  it('reads a MOBI 6 file with no headings: its details, chapters, picture and cover', async () => {
    const [picture, cover] = await Promise.all([bytesAt(pictureUrl), bytesAt(coverUrl)])
    const draft = await openMobi(
      mobi({
        title: 'Tides &amp; Storms',
        author: 'Ada Tester',
        isbn: '9780141439518',
        sections: [
          { html: '<p>A title page.</p>' },
          { html: '<p><b>Ebb — première</b></p><p>It went out.</p>', toc: 'Ebb' },
          { html: '<p><b>Flood</b></p><p><img recindex="00001" alt="A wide view"></p>', toc: 'Flood' },
          { html: '<div>It came back.</div>', toc: 'Slack' },
        ],
        picture,
        cover,
      }),
    )
    expect(draft).toMatchObject({ title: 'Tides & Storms', author: 'Ada Tester', language: 'en' })
    expect(draft.details.isbn).toBe('9780141439518')
    expect(draft.chapters).toEqual([
      {
        title: 'Ebb',
        blocks: [
          { type: 'paragraph', runs: [{ text: 'Ebb — première', style: 'strong' }] },
          { type: 'paragraph', runs: [{ text: 'It went out.' }] },
        ],
      },
      {
        title: 'Flood',
        blocks: [{ type: 'image', image: 1, alt: 'A wide view' }],
      },
      { title: 'Slack', blocks: [{ type: 'paragraph', runs: [{ text: 'It came back.' }] }] },
    ])
    expect(draft.pictures).toEqual([{ key: 'mobi/1', bytes: picture, type: 'image/png' }])
    expect(draft.cover).toMatchObject({ bytes: cover, from: 'mobi' })
  })

  it('reads an AZW3 file as it reads the EPUB it was converted from', async () => {
    const [azw3, epub] = await Promise.all([bytesAt(azw3Url), bytesAt(epubUrl)])
    const draft = await openMobi(new File([azw3], 'field-notes.azw3'))
    const { draft: original } = await openEpub(new File([epub], 'field-notes.epub'))
    expect(draft.chapters.map((c) => c.title)).toEqual([
      'Getting Started',
      'Second Thoughts',
      'A Short Interlude',
      'Final Words',
    ])
    expect(draft.chapters.map((c) => c.blocks)).toEqual(original.chapters.map((c) => c.blocks))
    expect(draft).toMatchObject({ title: 'Field Notes', author: 'Ada Tester', language: 'en' })
    expect(draft.details).toEqual(original.details)
    expect(draft.cover?.info).toEqual(original.cover?.info)
  })

  it('reads every section of an AZW3 file in which one isn’t valid XHTML', async () => {
    const azw3 = new File([await bytesAt(azw3Url)], 'field-notes.azw3')
    /** `&nbsp;` isn't XHTML. Once foliate turns to HTML, an empty `<title/>` would swallow the rest of its section. */
    const load = changing((text) =>
      text.replace('Lighthouse keepers', 'Lighthouse&nbsp;keepers').replace(/<title>.*?<\/title>/s, '<title/>'),
    )
    const draft = await openMobi(azw3, { load })
    const original = await openMobi(azw3)
    expect(draft.chapters.map((c) => [c.title, c.blocks.length])).toEqual(
      original.chapters.map((c) => [c.title, c.blocks.length]),
    )
  })

  it('reads an AZW3 file that shows an SVG picture it doesn’t have', async () => {
    const azw3 = new File([await bytesAt(azw3Url)], 'field-notes.azw3')
    const load = changing((text) => text.replace('</body>', '<img src="kindle:flow:00VV?mime=image/svg+xml"/></body>'))
    const draft = await openMobi(azw3, { load })
    expect(draft.chapters).toHaveLength(4)
    expect(draft.pictures).toContainEqual({ key: 'kindle:flow:00VV?mime=image/svg+xml', problem: 'missing' })
  })

  it('keeps an AZW3 file’s PNG, JPEG and SVG pictures where its EPUB has them', async () => {
    const [azw3, epub] = await Promise.all([bytesAt(figuresAzw3Url), bytesAt(figuresEpubUrl)])
    const draft = await openMobi(new File([azw3], 'figures.azw3'))
    const { draft: original } = await openEpub(new File([epub], 'figures.epub'))
    expect(draft.chapters.map((c) => [c.title, c.blocks])).toEqual(original.chapters.map((c) => [c.title, c.blocks]))
    /** Calibre drops the EPUB's last picture, which is broken. */
    const kinds = (pictures: typeof draft.pictures) =>
      pictures.slice(0, -1).map((picture) => ('problem' in picture ? picture.problem : picture.type))
    expect(kinds(draft.pictures)).toEqual(['image/png', 'image/svg+xml', 'image/jpeg', 'image/png', 'remote'])
    expect(kinds(draft.pictures)).toEqual(kinds(original.pictures))
  })

  it('refuses a file locked with DRM, and one that isn’t a Kindle book', async () => {
    const locked = mobi({ sections: [{ html: '<p>Locked.</p>' }], encrypted: true }, 'locked.azw')
    await expect(openMobi(locked)).rejects.toMatchObject({ problem: { code: 'drm' } })
    const renamed = new File(['Only some plain text, under a Kindle book’s name. '.repeat(4)], 'notes.mobi')
    await expect(openMobi(renamed)).rejects.toMatchObject({ problem: { code: 'unreadable' } })
  })
})
