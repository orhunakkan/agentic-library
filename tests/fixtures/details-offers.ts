import type { DetailsOffer } from '~/shared/content/details-offer'
import { BOOK_ID } from './private-books'

/** A match offered for a book: every detail it can have, each of which the book lacks, unless told otherwise. */
export const detailsOffer = (more: Partial<DetailsOffer> = {}): DetailsOffer => ({
  book: { id: BOOK_ID, title: 'The Voyage Out', author: 'Virginia Woolf' },
  source: 'open-library',
  url: 'https://openlibrary.org/works/OL39360W',
  title: 'The Voyage Out: A Novel',
  author: 'Virginia Woolf',
  year: 1915,
  description: 'Rachel sails for South America.',
  series: { name: 'Early Novels', number: 1.5 },
  cover: { src: `/account/books/${BOOK_ID}/offer-cover?v=0a1b2c3d`, width: 400, height: 600 },
  adds: ['cover', 'description', 'year', 'series'],
  ...more,
})
