export function neighbours<T extends { id: string }>(episodes: readonly T[], currentId: string) {
  const index = episodes.findIndex((e) => e.id === currentId)
  return { prev: index > 0 ? episodes[index - 1] : undefined, next: index >= 0 ? episodes[index + 1] : undefined }
}
