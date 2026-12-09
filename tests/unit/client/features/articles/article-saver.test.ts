import { describe, expect, it } from 'vitest'
import { saveArticle } from '~/client/features/articles/article-save'
import { loadSaver } from '~/client/features/articles/article-saver'
import { fetchArticle, fetchArticlePicture, startArticle } from '~/client/features/articles/articles-client'
import { discardUpload, finishBook, uploadChapter, uploadPicture } from '~/client/features/import/import-client'
import { drawPicture } from '~/client/features/import/picture-draw'

describe('loadSaver', () => {
  it('loads the article saver with the steps a web article is saved through', async () => {
    const saver = await loadSaver()
    expect(saver.saveArticle).toBe(saveArticle)
    expect(saver.steps).toMatchObject({
      fetchArticle,
      fetchPicture: fetchArticlePicture,
      drawPicture,
      startArticle,
      upload: { uploadPicture, uploadChapter, finish: finishBook, discard: discardUpload },
    })
  })

  it('drafts through Readability’s result, as the article draft reads it', async () => {
    const { steps } = await loadSaver()
    const drafted = await steps.draft({ content: '<p>Short.</p>', title: 'A note' }, 'mid:note@example.org')
    expect(drafted).toMatchObject({ ok: true, draft: { book: { title: 'A note' } } })
  })
})
