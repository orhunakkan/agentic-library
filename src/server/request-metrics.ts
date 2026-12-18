import { getRouter } from '../router.tsx'
import { measureRequest, type RouteMatcher, routeIdOf } from './metrics.ts'
import { countRequest } from './system/request-hours.ts'

/** Docker and uptime monitors ask for it all day, so the System page's request totals leave it out. */
const HEALTH_CHECK = '/healthz'

/**
 * A router made for matching alone, once a process: its route ids label the metrics, so a book's id never does.
 * Two processes: safe, as it is built from the code.
 */
let matcher: RouteMatcher | undefined

/**
 * Serves a request through `next`, counting and timing it (`metrics.ts`) under its method, the id of the route
 * `pathname` matches, and its status, and adding it to the System page's hourly totals (`system/request-hours.ts`),
 * the health check aside. A handler that throws counts as a 500. `src/start.ts` calls it for every request the app
 * answers.
 */
export async function measureAppRequest<R extends { response: Response }>(
  method: string,
  pathname: string,
  next: () => Promise<R>,
): Promise<R> {
  matcher ??= getRouter()
  const started = performance.now()
  let status = 500
  try {
    const result = await measureRequest(method, routeIdOf(matcher, pathname), next)
    status = result.response.status
    return result
  } finally {
    if (pathname !== HEALTH_CHECK) countRequest(status, performance.now() - started)
  }
}
