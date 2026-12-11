import { getRouter } from '../router.tsx'
import { measureRequest, type RouteMatcher, routeIdOf } from './metrics.ts'

/**
 * A router made for matching alone, once a process: its route ids label the metrics, so a book's id never does.
 * Two processes: safe, as it is built from the code.
 */
let matcher: RouteMatcher | undefined

/**
 * Serves a request through `next`, counting and timing it (`metrics.ts`) under its method, the id of the route
 * `pathname` matches, and its status. `src/start.ts` calls it for every request the app answers.
 */
export function measureAppRequest<R extends { response: Response }>(
  method: string,
  pathname: string,
  next: () => Promise<R>,
): Promise<R> {
  matcher ??= getRouter()
  return measureRequest(method, routeIdOf(matcher, pathname), next)
}
