import { describe, expect, it, vi } from 'vitest'
import {
  createRepoHighlight,
  deleteRepoHighlight,
  updateRepoHighlight,
} from '~/client/features/github-repos/repo-highlights-client'
import type { RepoHighlightView } from '~/shared/github-repos/highlights'

const REPO = '7d4c1e2a-3b5f-4a6d-8e9f-0a1b2c3d4e5f'
const ID = '6f1c0000-0000-4000-8000-000000000001'
const request = {
  path: 'docs/guide.md',
  commit: '1'.repeat(40),
  start: 6,
  end: 13,
  text: 'Install',
  prefix: 'Guide\n',
  suffix: '',
  color: 'yellow' as const,
}
const HIGHLIGHT: RepoHighlightView = {
  ...request,
  id: ID,
  note: null,
  createdAt: '2026-12-03T10:00:00.000Z',
  updatedAt: '2026-12-03T10:00:00.000Z',
}

function answer(status: number, body: unknown) {
  const fetch = vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const posted = (path: string, body: unknown) => [
  path,
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
]

describe('createRepoHighlight', () => {
  it('posts the passage to the repository’s highlights and answers the highlight', async () => {
    const fetch = answer(201, { highlight: HIGHLIGHT })
    expect(await createRepoHighlight(REPO, request)).toEqual({ ok: true, value: HIGHLIGHT })
    expect(fetch).toHaveBeenCalledWith(...posted(`/account/repos/${REPO}/highlights`, request))
  })

  it('maps each refusal, a quota by its scope, and a network failure', async () => {
    answer(409, { error: 'quota', scope: 'repo', max: 1000 })
    expect(await createRepoHighlight(REPO, request)).toEqual({ ok: false, problem: 'quota-repo' })
    answer(409, { error: 'quota', scope: 'user', max: 10000 })
    expect(await createRepoHighlight(REPO, request)).toEqual({ ok: false, problem: 'quota-user' })
    answer(409, { error: 'changed' })
    expect(await createRepoHighlight(REPO, request)).toEqual({ ok: false, problem: 'changed' })
    answer(401, { error: 'signed_out' })
    expect(await createRepoHighlight(REPO, request)).toEqual({ ok: false, problem: 'signed_out' })
    answer(500, 'not json')
    expect(await createRepoHighlight(REPO, request)).toEqual({ ok: false, problem: 'failed' })
    answer(200, { nothing: true })
    expect(await createRepoHighlight(REPO, request)).toEqual({ ok: false, problem: 'failed' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    expect(await createRepoHighlight(REPO, request)).toEqual({ ok: false, problem: 'failed' })
  })
})

describe('updateRepoHighlight and deleteRepoHighlight', () => {
  it('post the change to the highlight', async () => {
    const fetch = answer(200, { highlight: { ...HIGHLIGHT, color: 'blue' } })
    expect(await updateRepoHighlight(REPO, ID, { color: 'blue' })).toEqual({
      ok: true,
      value: { ...HIGHLIGHT, color: 'blue' },
    })
    expect(fetch).toHaveBeenCalledWith(
      ...posted(`/account/repos/${REPO}/highlights/${ID}`, { intent: 'update', color: 'blue' }),
    )
    const deleting = answer(200, { ok: true })
    expect(await deleteRepoHighlight(REPO, ID)).toEqual({ ok: true, value: true })
    expect(deleting).toHaveBeenCalledWith(...posted(`/account/repos/${REPO}/highlights/${ID}`, { intent: 'delete' }))
    answer(404, { error: 'not_found' })
    expect(await deleteRepoHighlight(REPO, ID)).toEqual({ ok: false, problem: 'not_found' })
  })
})
