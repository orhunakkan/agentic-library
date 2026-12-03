/** The address of a saved repository's page. */
export const repoPath = (id: string) => `/account/repos/${encodeURIComponent(id)}`

/** The page for a file or folder of a saved repository, in its preview or code view, at an anchor in it. */
export function repoHref(id: string, path = '', view: 'preview' | 'code' = 'preview', anchor: string | null = null) {
  const params = new URLSearchParams()
  if (path) params.set('path', path)
  if (view === 'code') params.set('view', 'code')
  const query = params.toString()
  return `${repoPath(id)}${query ? `?${query}` : ''}${anchor ? `#${encodeURIComponent(anchor)}` : ''}`
}

export const repoRawHref = (id: string, path: string) => `${repoPath(id)}/raw?${new URLSearchParams({ path })}`
