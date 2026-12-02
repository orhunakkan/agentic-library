/**
 * How the app orders names and titles for a reader: case and accents aside, and numbers by their value, so "Book 2"
 * comes before "Book 10". `naturalOrder.compare` can be handed to a sort as it is.
 */
export const naturalOrder = new Intl.Collator('en', { sensitivity: 'base', numeric: true })

/**
 * Orders two strings by their UTF-16 code units, as `<` does: the same order in every locale, for keys such as
 * usernames and times, and for the ties `naturalOrder` leaves, such as "Emile" and "emile".
 */
export function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}
