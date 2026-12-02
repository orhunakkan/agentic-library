/** Where a share lands when no service worker answered it: the share page, which says to open Folio first. */
export const NO_WORKER_PATH = '/share?problem=no-worker'

/**
 * Answers a POST share that reached the server. The service worker normally answers it in the browser, so this
 * happens only when Folio was installed without one, as from a development build. A shared book file is never
 * uploaded on purpose, so the body is cancelled unread: the browser may have started sending it, but Folio never
 * reads, stores or logs it.
 */
export async function handleSharePost(request: Request): Promise<Response> {
  await request.body?.cancel().catch(() => {})
  return new Response(null, { status: 303, headers: { location: NO_WORKER_PATH, 'cache-control': 'no-store' } })
}
