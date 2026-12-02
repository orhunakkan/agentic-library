/** How many code points `text` has: a character past U+FFFF counts once, where `length` counts two code units. */
export const codePointCount = (text: string): number => [...text].length
