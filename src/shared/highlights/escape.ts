/** `text` with a backslash before each character Markdown or Obsidian could read as markup, the backslash first. */
export function escapeInline(text: string): string {
  return text.replace(/[\\`*_[\]<>&#$%=~|^]/g, '\\$&')
}
