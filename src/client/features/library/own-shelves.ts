import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { MY_ARTICLES, MY_SHELF } from '~/shared/content/private-book'

/**
 * The title and description of one of the reader's own shelves, My shelf or Articles, which the server names in
 * English; null for any other shelf, whose names are data.
 */
export function ownShelfText(slug: string): { title: MessageDescriptor; description: MessageDescriptor } | null {
  if (slug === MY_SHELF.slug)
    return { title: msg`My shelf`, description: msg`Books you imported. Only you can see them.` }
  if (slug === MY_ARTICLES.slug)
    return { title: msg`Articles`, description: msg`Web articles you saved. Only you can see them.` }
  return null
}
