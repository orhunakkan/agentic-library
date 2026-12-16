import { discardUpload, finishBook, uploadChapter, uploadPicture } from '~/client/features/import/import-client'
import { drawPicture } from '~/client/features/import/picture-draw'
import type { SaveSteps } from './article-save'
import { fetchArticle, fetchArticlePicture, startArticle } from './articles-client'

/**
 * Loads the article saver and the steps a web article is saved through, when one is first saved: Readability and the
 * draft are large, so they stay out of the page until then. The save form and emailed newsletters share it.
 */
export async function loadSaver() {
  const [{ saveArticle }, { readArticle }, { draftArticle }] = await Promise.all([
    import('./article-save'),
    import('./readability'),
    import('~/shared/articles/article-draft'),
  ])
  const steps: SaveSteps = {
    fetchArticle,
    read: async (html, finalUrl) => readArticle(html, finalUrl),
    draft: async (result, finalUrl) => draftArticle(result, finalUrl),
    fetchPicture: fetchArticlePicture,
    drawPicture,
    startArticle,
    upload: { uploadPicture, uploadChapter, finish: finishBook, discard: discardUpload },
  }
  return { saveArticle, steps }
}

export type ArticleSaver = Awaited<ReturnType<typeof loadSaver>>
