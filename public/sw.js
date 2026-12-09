const CACHE = 'folio-offline-v3'
const BOOKS = 'folio-books-v1'
const REPOS = 'folio-repos-v1'
/** AUDIO_CACHE in src/shared/offline/audio.ts: each downloaded audiobook's page data and cover; its audio is in OPFS. */
const AUDIO = 'folio-audio-v1'
const OFFLINE_URL = '/offline.html'
const SHELL_URL = '/_shell.html'

/** SHARE_CACHE and the headers in src/shared/share/stash.ts, which the importer reads a shared file back by. */
const SHARE = 'folio-share-v1'
/** MAX_SOURCE_BYTES in src/shared/import/limits.ts: the largest book file the importer reads. */
const MAX_SHARED_BYTES = 100 * 1024 * 1024
/** MAX_SHARED_FIELD in src/shared/share/shared-link.ts: the longest share field the share page looks at. */
const MAX_SHARED_FIELD = 2000

const BOOK_FILE = /^\/(images\/|covers\/|offline\/|account\/books\/[0-9a-f-]{36}\/(images\/\d+|cover)$)/

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: 'reload' })))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k.startsWith('folio-offline-') && k !== CACHE).map((k) => caches.delete(k)))
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable()
      await self.clients.claim()
    })(),
  )
})

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const REPO_PAGE = new RegExp(`^/account/repos/(${UUID})/?$`)
const REPO_PICTURE = new RegExp(`^/account/repos/(${UUID})/raw$`)
const REPO_LIST = /^\/account\/repos\/?$/
const REPO_COPY = new RegExp(`^/offline-repos/${UUID}\\.json$`)
const AUDIOBOOK_PAGE = new RegExp(`^/account/books/(${UUID})/?$`)

/**
 * A picture of a downloaded repository, from the commit its copy is at: each commit's pictures sit under a prefix of
 * their own, as `repoPictureUrl` in src/shared/offline/repo.ts names them, so the copy's entry says which to use.
 */
async function keptPicture(url) {
  const id = REPO_PICTURE.exec(url.pathname)?.[1]
  const path = url.searchParams.get('path')
  if (!id || !path || !(await caches.has(REPOS))) return null
  const repos = await caches.open(REPOS)
  const entry = await repos.match(`/offline-repos/${id}.json`)
  let commit = null
  try {
    commit = JSON.parse(decodeURIComponent(entry?.headers.get('x-folio-repo') ?? '')).commit
  } catch {
    return null
  }
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) return null
  return (await repos.match(`/offline-repos/${id}/${commit}/raw/${encodeURIComponent(path)}`)) || null
}

/**
 * The key of the download a page opens from: a book's copy, a repository's or an audiobook's, or null for any other
 * page. The list of repositories opens from any repository's copy, so its key is null.
 */
function downloadFor(url) {
  const slug = /^\/read\/([^/]+)\//.exec(url.pathname)?.[1]
  if (slug) return { cache: BOOKS, key: `/offline/${slug}.json` }
  const repo = REPO_PAGE.exec(url.pathname)?.[1]
  if (repo) return { cache: REPOS, key: `/offline-repos/${repo}.json` }
  if (REPO_LIST.test(url.pathname)) return { cache: REPOS, key: null }
  const audiobook = AUDIOBOOK_PAGE.exec(url.pathname)?.[1]
  if (audiobook) return { cache: AUDIO, key: `/offline-audio/${audiobook}.json` }
  return null
}

/** A book file kept with a download: a book's picture or cover, or a downloaded audiobook's cover. */
async function keptBookFile(request) {
  for (const name of [BOOKS, AUDIO]) {
    const kept = (await caches.has(name)) && (await (await caches.open(name)).match(request))
    if (kept) return kept
  }
  return null
}

async function shellFor(url) {
  const download = downloadFor(url)
  if (!download || !(await caches.has(download.cache))) return null
  const kept = await caches.open(download.cache)
  const found = download.key
    ? await kept.match(download.key)
    : (await kept.keys()).some((request) => REPO_COPY.test(new URL(request.url).pathname))
  if (!found) return null
  return (await caches.match(SHELL_URL)) || null
}

async function signInPrompt(response) {
  if (!(await self.registration.unregister())) return response
  return new Response('<!doctype html><meta http-equiv="refresh" content="0"><title>Folio</title>', {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  })
}

const sitePage = (path) => Response.redirect(new URL(path, self.location.origin).href, 303)

/** Deletes the shares older than an hour, SHARE_MAX_AGE_MS in src/shared/share/stash.ts, that nobody opened. */
async function sweepShares(cache, now) {
  for (const request of await cache.keys()) {
    const savedAt = Number((await cache.match(request))?.headers.get('x-folio-saved'))
    if (!(savedAt > 0 && now - savedAt <= 60 * 60 * 1000)) await cache.delete(request)
  }
}

/** Opens the share cache with the old shares swept, and keeps `response` at `path` in it. */
async function keepShare(path, response) {
  const cache = await caches.open(SHARE)
  await sweepShares(cache, Date.now())
  await cache.put(path, response)
}

/**
 * Answers a share to the installed Folio, as the manifest's share_target sends it: a multipart POST to /share. A book
 * file is kept in the share cache, under a new id, for the importer to take, and never goes to the server. A share
 * with no file goes on to the share page as a GET, which finds its link, with a mark in the share cache that it came
 * from the share sheet: only a marked link is saved without a click, so a link from another site can't save one.
 */
async function takeShare(request) {
  try {
    const form = await request.formData()
    const files = form.getAll('files').filter((entry) => typeof entry !== 'string')
    const id = crypto.randomUUID()
    const saved = { 'x-folio-saved': String(Date.now()) }
    if (files.length === 0) {
      const query = new URLSearchParams()
      for (const name of ['title', 'text', 'url']) {
        const value = form.get(name)
        if (typeof value === 'string' && value) query.set(name, value.slice(0, MAX_SHARED_FIELD))
      }
      try {
        await keepShare(`/shared/${id}/link`, new Response(null, { headers: saved }))
        query.set('share', id)
      } catch {
        /** Without its mark the link still fills the Articles field, and Save takes one press. */
      }
      const search = query.toString()
      return sitePage(search ? `/share?${search}` : '/share')
    }
    /** The importer reads one book at a time, so only the first file it could read is kept. */
    const file = files.find((entry) => entry.size <= MAX_SHARED_BYTES)
    if (!file) return sitePage('/account/books?shared=too-large')
    const headers = {
      ...saved,
      'content-type': file.type || 'application/octet-stream',
      'x-folio-name': encodeURIComponent(file.name),
    }
    await keepShare(`/shared/${id}/0`, new Response(file, { headers }))
    return sitePage(`/account/books?shared=${id}`)
  } catch {
    return sitePage('/share')
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/share') {
    event.respondWith(takeShare(request))
    return
  }
  if (request.method !== 'GET') return

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = (await event.preloadResponse) || (await fetch(request))
          if (response.status === 401 && response.headers.has('www-authenticate')) return await signInPrompt(response)
          return response
        } catch {
          return (await shellFor(url)) || (await caches.match(OFFLINE_URL)) || Response.error()
        }
      })(),
    )
    return
  }

  if (url.origin !== self.location.origin || request.headers.has('range')) return

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith((async () => (await caches.match(request)) || fetch(request))())
    return
  }

  if (REPO_PICTURE.test(url.pathname)) {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request)
        } catch (error) {
          const kept = await keptPicture(url)
          if (kept) return kept
          throw error
        }
      })(),
    )
    return
  }

  if (BOOK_FILE.test(url.pathname)) {
    event.respondWith(
      (async () => {
        try {
          return await fetch(request)
        } catch (error) {
          const kept = await keptBookFile(request)
          if (kept) return kept
          throw error
        }
      })(),
    )
  }
})
