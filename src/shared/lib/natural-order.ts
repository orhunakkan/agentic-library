/**
 * How the app orders names and titles for a reader: case and accents aside, and numbers by their value, so "Book 2"
 * comes before "Book 10". `naturalOrder.compare` can be handed to a sort as it is.
 */
export const naturalOrder = new Intl.Collator('en', { sensitivity: 'base', numeric: true })
