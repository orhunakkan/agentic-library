import { afterAll, describe, expect } from 'vitest'
import { readAccount } from '~/server/account-data/store'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { addRepo, markChecked, removeRepo } from '~/server/github-repos/store'
import {
  handleRepoHighlightChange,
  handleRepoHighlightCreate,
  repoHighlightsState,
} from '~/server/repo-highlights/actions'
import { createRepoHighlight } from '~/server/repo-highlights/store'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import type { RepoHighlightView } from '~/shared/github-repos/highlights'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const COMMIT = '1'.repeat(40)
const NEWER = '2'.repeat(40)

let users = 0
async function reader() {
  const user = await testUser(db(), `repo-hl-${++users}`, '$argon2id$v=19$m=1024,t=1,p=1$c2FsdA$aGFzaA', 'member')
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  const repo = await addRepo(db(), user.id, {
    githubId: 1001,
    owner: 'folio-test',
    name: 'sample',
    defaultBranch: 'main',
    description: null,
    commitSha: COMMIT,
    ref: null,
    refKind: null,
  })
  if (typeof repo !== 'object' || 'exists' in repo) throw new Error('could not save the repository')
  return { user, cookie: `${cookieName}=${token}`, repo: repo.id }
}

const post = (path: string, cookie: string | null, body: unknown) =>
  new Request(`${origin}${path}`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  })

const passage = (over: Record<string, unknown> = {}) => ({
  path: 'docs/guide.md',
  commit: COMMIT,
  start: 6,
  end: 13,
  text: 'Install',
  prefix: 'Guide\n',
  suffix: '\nRun pnpm',
  color: 'yellow',
  ...over,
})

const create = (repo: string, cookie: string | null, body: unknown = passage()) =>
  handleRepoHighlightCreate(post(`/account/repos/${repo}/highlights`, cookie, body), repo)
const change = (repo: string, id: string, cookie: string | null, body: unknown) =>
  handleRepoHighlightChange(post(`/account/repos/${repo}/highlights/${id}`, cookie, body), repo, id)
const list = (repo: string, cookie: string | null) =>
  repoHighlightsState(new Request(`${origin}/account/repos/${repo}`, { headers: cookie ? { cookie } : {} }), repo)

async function created(repo: string, cookie: string, body: unknown = passage()) {
  const response = await create(repo, cookie, body)
  expect(response.status).toBe(201)
  return ((await response.json()) as { highlight: RepoHighlightView }).highlight
}

const refusal = async (response: Response) => [response.status, ((await response.json()) as { error: string }).error]

describe('creating', () => {
  it('stores the passage at the commit the page shows, and answers the view', async () => {
    const { user, cookie, repo } = await reader()
    const highlight = await created(repo, cookie, passage({ note: 'Read first.' }))
    expect(highlight).toEqual({
      id: expect.any(String),
      path: 'docs/guide.md',
      commit: COMMIT,
      start: 6,
      end: 13,
      text: 'Install',
      prefix: 'Guide\n',
      suffix: '\nRun pnpm',
      color: 'yellow',
      note: 'Read first.',
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    })
    const [row] = await raw`select user_id, repo_id, exact from repo_highlights where id = ${highlight.id}`
    expect(row).toEqual({ user_id: String(user.id), repo_id: repo, exact: 'Install' })
  })

  it('answers the highlight already made when the same id is sent again', async () => {
    const { cookie, repo } = await reader()
    const id = '6f1c0000-0000-4000-8000-0000000000a1'
    await created(repo, cookie, passage({ id }))
    const again = await create(repo, cookie, passage({ id }))
    expect(again.status).toBe(200)
    expect(((await again.json()) as { highlight: RepoHighlightView }).highlight.id).toBe(id)
    const [count] = await raw`select count(*)::int as n from repo_highlights where repo_id = ${repo}`
    expect(count?.n).toBe(1)
  })

  it('refuses a commit that isn’t the one the repository is at now', async () => {
    const { cookie, repo } = await reader()
    expect(await refusal(await create(repo, cookie, passage({ commit: NEWER })))).toEqual([409, 'changed'])
  })

  it('refuses a visitor, another reader’s repository and a malformed body', async () => {
    const { repo } = await reader()
    const other = await reader()
    expect(await refusal(await create(repo, null))).toEqual([401, 'signed_out'])
    expect(await refusal(await create(repo, other.cookie))).toEqual([404, 'not_found'])
    expect(await refusal(await create('nope', other.cookie))).toEqual([404, 'not_found'])
    expect(await refusal(await create(other.repo, other.cookie, passage({ path: '../x' })))).toEqual([400, 'invalid'])
  })

  it('refuses an id another reader holds', async () => {
    const first = await reader()
    const second = await reader()
    const id = '6f1c0000-0000-4000-8000-0000000000a2'
    await created(first.repo, first.cookie, passage({ id }))
    expect(await refusal(await create(second.repo, second.cookie, passage({ id })))).toEqual([409, 'invalid'])
  })

  it('stops at the cap for one repository, then at the cap for all of a reader’s, under the reader’s lock', async () => {
    const { user, repo } = await reader()
    const second = await addRepo(db(), user.id, {
      githubId: 1002,
      owner: 'folio-test',
      name: 'moving',
      defaultBranch: 'main',
      description: null,
      commitSha: COMMIT,
      ref: null,
      refKind: null,
    })
    if (typeof second !== 'object' || 'exists' in second) throw new Error('could not save the repository')
    const limits = { perRepo: 2, perUser: 3 }
    const row = {
      path: 'a.md',
      commit: COMMIT,
      start: 0,
      end: 1,
      exact: 'a',
      prefix: '',
      suffix: '',
      color: 'yellow',
      note: null,
    }
    const results = await Promise.all([1, 2, 3].map(() => createRepoHighlight(db(), user.id, repo, row, limits)))
    expect(results.filter((r) => r === 'limit-repo')).toHaveLength(1)
    expect(await createRepoHighlight(db(), user.id, second.id, row, limits)).toMatchObject({ created: true })
    expect(await createRepoHighlight(db(), user.id, second.id, row, limits)).toBe('limit-user')
  })

  it('answers quota at the real cap', async () => {
    const { user, cookie, repo } = await reader()
    await raw`
      insert into repo_highlights (user_id, repo_id, path, commit_sha, start_offset, end_offset, exact, color)
      select ${user.id}, ${repo}, 'a.md', ${COMMIT}, 0, 1, 'a', 'yellow' from generate_series(1, 1000)`
    const response = await create(repo, cookie)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'quota', scope: 'repo', max: 1000 })
  })
})

describe('changing', () => {
  it('recolours, adds a note, clears it, and deletes', async () => {
    const { cookie, repo } = await reader()
    const { id } = await created(repo, cookie)
    const recoloured = await change(repo, id, cookie, { intent: 'update', color: 'blue', note: 'Mine.' })
    expect(recoloured.status).toBe(200)
    expect(((await recoloured.json()) as { highlight: RepoHighlightView }).highlight).toMatchObject({
      color: 'blue',
      note: 'Mine.',
    })
    const cleared = await change(repo, id, cookie, { intent: 'update', note: null })
    expect(((await cleared.json()) as { highlight: RepoHighlightView }).highlight).toMatchObject({
      color: 'blue',
      note: null,
    })
    expect((await change(repo, id, cookie, { intent: 'delete' })).status).toBe(200)
    expect(await refusal(await change(repo, id, cookie, { intent: 'delete' }))).toEqual([404, 'not_found'])
  })

  it('refuses another reader’s highlight, one in another repository, and a malformed change', async () => {
    const { cookie, repo, user } = await reader()
    const other = await reader()
    const { id } = await created(repo, cookie)
    expect(await refusal(await change(repo, id, other.cookie, { intent: 'delete' }))).toEqual([404, 'not_found'])
    expect(await refusal(await change(other.repo, id, cookie, { intent: 'delete' }))).toEqual([404, 'not_found'])
    expect(await refusal(await change(repo, 'nope', cookie, { intent: 'delete' }))).toEqual([404, 'not_found'])
    expect(await refusal(await change(repo, id, cookie, { intent: 'update' }))).toEqual([400, 'invalid'])
    const [row] = await raw`select count(*)::int as n from repo_highlights where user_id = ${user.id}`
    expect(row?.n).toBe(1)
  })
})

describe('listing', () => {
  it('answers the repository’s highlights by path, then place, whatever commit they were made at', async () => {
    const { user, cookie, repo } = await reader()
    await created(repo, cookie, passage({ path: 'z.md', start: 0, end: 1, text: 'z', prefix: '', suffix: '' }))
    await created(repo, cookie, passage({ start: 20, end: 27, text: 'Install' }))
    await created(repo, cookie)
    await markChecked(db(), user.id, repo, {
      owner: 'folio-test',
      name: 'sample',
      defaultBranch: 'main',
      description: null,
      commitSha: NEWER,
    })
    await created(
      repo,
      cookie,
      passage({ path: 'a.md', commit: NEWER, start: 0, end: 1, text: 'a', prefix: '', suffix: '' }),
    )
    const state = await list(repo, cookie)
    if (state.state !== 'ready') throw new Error(state.state)
    expect(state.highlights.map((h) => [h.path, h.start, h.commit])).toEqual([
      ['a.md', 0, NEWER],
      ['docs/guide.md', 6, COMMIT],
      ['docs/guide.md', 20, COMMIT],
      ['z.md', 0, COMMIT],
    ])
  })

  it('answers signed out and not found', async () => {
    const { repo } = await reader()
    const other = await reader()
    expect(await list(repo, null)).toEqual({ state: 'signed_out' })
    expect(await list(repo, other.cookie)).toEqual({ state: 'not_found' })
    expect(await list('nope', other.cookie)).toEqual({ state: 'not_found' })
  })
})

describe('removing the repository', () => {
  it('deletes its highlights', async () => {
    const { user, cookie, repo } = await reader()
    await created(repo, cookie)
    expect(await removeRepo(db(), user.id, repo)).toBe(true)
    const [row] = await raw`select count(*)::int as n from repo_highlights where user_id = ${user.id}`
    expect(row?.n).toBe(0)
  })
})

describe('the account data download', () => {
  it('includes them, by repository, path and place', async () => {
    const { user, cookie, repo } = await reader()
    await created(repo, cookie, passage({ color: 'green', note: 'Start here.' }))
    const rows = await readAccount(db(), user.id)
    expect(rows?.repoHighlights).toEqual([
      {
        owner: 'folio-test',
        name: 'sample',
        path: 'docs/guide.md',
        commit: COMMIT,
        text: 'Install',
        color: 'green',
        note: 'Start here.',
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
      },
    ])
  })
})
