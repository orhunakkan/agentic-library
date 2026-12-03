/** How well the reader knew a card, in Anki's words. The server schedules the card from it with FSRS. */
export const REVIEW_RESULTS = ['again', 'hard', 'good', 'easy'] as const
export type ReviewResult = (typeof REVIEW_RESULTS)[number]
