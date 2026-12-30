import { Counter, collectDefaultMetrics, Gauge, Histogram, Registry } from 'prom-client'
import { logError } from './log.ts'

/**
 * Folio's Prometheus metrics. Their labels never carry an account, a book, a path or a key: a route is the router's
 * route id, so `/read/u-1/c1` and `/read/u-2/c1` add to one series.
 *
 * `scripts/serve.ts` serves them (`metrics-server.ts`) and the built app counts them, and each loads its own copy of
 * this module, so the registry and the metrics live on a global symbol, made once a process by whichever copy loads
 * first.
 */

export type AiProvider = 'anthropic' | 'openai' | 'gemini' | 'endpoint'
export type AiOutcome = 'ok' | 'rate_limited' | 'auth' | 'error' | 'cancelled'
export type TaskOutcome = 'succeeded' | 'failed' | 'busy'

/** A scheduled task as its metrics need it, and where its last successes are read at each scrape. */
interface WatchedTasks {
  tasks: readonly { name: string; everyMs: number }[]
  lastSuccesses: () => Promise<readonly { name: string; lastSucceededAt: Date | null }[]>
}

interface Metrics {
  registry: Registry
  httpRequests: Counter<'method' | 'route' | 'status'>
  httpDuration: Histogram<'method' | 'route'>
  aiRequests: Counter<'provider' | 'outcome'>
  taskRuns: Counter<'task' | 'outcome'>
  watched: WatchedTasks | null
}

const HOLDER = Symbol.for('folio.metrics')
/**
 * The metrics registry, on `globalThis` so the server and the app's copy of this module share it. Two processes: each
 * process counts its own requests, so each needs its own METRICS_PORT and Prometheus scrapes both.
 */
const holder = globalThis as { [HOLDER]?: Metrics }

/** Up to ten minutes: an Ask answer streams for minutes, and a page answers in milliseconds. */
const DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 300, 600]

function registerTaskGauges(metrics: Metrics, registers: Registry[]): void {
  new Gauge({
    name: 'folio_task_interval_seconds',
    help: 'How often each scheduled task runs.',
    labelNames: ['task'],
    registers,
    collect() {
      this.reset()
      for (const task of metrics.watched?.tasks ?? []) this.set({ task: task.name }, task.everyMs / 1000)
    },
  })
  new Gauge({
    name: 'folio_task_last_success_timestamp_seconds',
    help: 'When each scheduled task last succeeded, in any process, as task_runs records it; absent until it has.',
    labelNames: ['task'],
    registers,
    async collect() {
      this.reset()
      const watched = metrics.watched
      if (!watched) return
      try {
        const names = new Set(watched.tasks.map((task) => task.name))
        for (const run of await watched.lastSuccesses()) {
          if (names.has(run.name) && run.lastSucceededAt)
            this.set({ task: run.name }, Math.floor(run.lastSucceededAt.getTime() / 1000))
        }
      } catch (error) {
        logError('metrics: reading the tasks’ last successes', error)
      }
    },
  })
}

function createMetrics(): Metrics {
  const registry = new Registry()
  collectDefaultMetrics({ register: registry })
  const registers = [registry]
  const metrics: Metrics = {
    registry,
    httpRequests: new Counter({
      name: 'http_requests_total',
      help: 'Requests the app answered, by method, route id and status.',
      labelNames: ['method', 'route', 'status'],
      registers,
    }),
    httpDuration: new Histogram({
      name: 'http_request_duration_seconds',
      help: 'Time until the app answered a request, by method and route id; a streamed answer counts until it starts.',
      labelNames: ['method', 'route'],
      buckets: DURATION_BUCKETS,
      registers,
    }),
    aiRequests: new Counter({
      name: 'folio_ai_requests_total',
      help: 'Calls to an AI provider, each attempt once, by provider and outcome; cancelled includes timeouts.',
      labelNames: ['provider', 'outcome'],
      registers,
    }),
    taskRuns: new Counter({
      name: 'folio_task_runs_total',
      help: 'Runs of each scheduled task by outcome; busy means another process was running it.',
      labelNames: ['task', 'outcome'],
      registers,
    }),
    watched: null,
  }
  registerTaskGauges(metrics, registers)
  return metrics
}

const metrics = (): Metrics => (holder[HOLDER] ??= createMetrics())

/** Everything Prometheus scrapes, in its text format, and that format's content type. */
export const metricsText = (): Promise<string> => metrics().registry.metrics()
export const metricsContentType = (): string => metrics().registry.contentType

/** Sets every metric back to zero and forgets the watched tasks, for tests. */
export function resetMetrics(): void {
  metrics().registry.resetMetrics()
  metrics().watched = null
}

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])

/**
 * Serves a request through `next`, counting it under its method, `route` and status, and timing it. A handler that
 * throws counts as a 500, and the error is passed on.
 */
export async function measureRequest<R extends { response: Response }>(
  method: string,
  route: string,
  next: () => Promise<R>,
): Promise<R> {
  const { httpRequests, httpDuration } = metrics()
  const labels = { method: METHODS.has(method) ? method : 'OTHER', route }
  const stop = httpDuration.startTimer(labels)
  let status = 500
  try {
    const result = await next()
    status = result.response.status
    return result
  } finally {
    stop()
    httpRequests.inc({ ...labels, status: String(status) })
  }
}

/** What `routeIdOf` needs of the app's router: its `getMatchedRoutes`, whose third item is the route found. */
export interface RouteMatcher {
  getMatchedRoutes: (pathname: string) => readonly [unknown, unknown, { id: string } | undefined]
}

const SERVER_FUNCTIONS = '/_serverFn'

/**
 * The route id a request's `pathname` matches, such as `/read/$book/$part/{-$n}`, for a label that stays one series
 * whatever the book; `unmatched` when no route does. Every server function call is `/_serverFn`.
 */
export function routeIdOf(router: RouteMatcher, pathname: string): string {
  if (pathname === SERVER_FUNCTIONS || pathname.startsWith(`${SERVER_FUNCTIONS}/`)) return SERVER_FUNCTIONS
  return router.getMatchedRoutes(pathname)[2]?.id ?? 'unmatched'
}

function aiOutcomeOf(status: number): AiOutcome {
  if (status === 429) return 'rate_limited'
  if (status === 401 || status === 403) return 'auth'
  return status < 400 ? 'ok' : 'error'
}

/**
 * `doFetch`, or the global fetch looked up at each call, counting each call under `provider` and its outcome. The AI
 * clients send every request through it, so a retry counts as a call of its own. It carries `Response`, where the
 * OpenAI SDK looks before it sends a file: without it, the SDK tries the fetch on `data:,` first, which would count.
 */
export function countedFetch(provider: AiProvider, doFetch?: typeof fetch): typeof fetch {
  const counted: typeof fetch = async (input, init) => {
    const { aiRequests } = metrics()
    try {
      const response = await (doFetch ?? globalThis.fetch)(input, init)
      aiRequests.inc({ provider, outcome: aiOutcomeOf(response.status) })
      return response
    } catch (error) {
      /** The SDKs stop a call that timed out the way a reader stops one, so `cancelled` counts both. */
      const stopped = error instanceof Error && error.name === 'AbortError'
      aiRequests.inc({ provider, outcome: stopped ? 'cancelled' : 'error' })
      throw error
    }
  }
  return Object.assign(counted, { Response })
}

export function countTaskRun(task: string, outcome: TaskOutcome): void {
  metrics().taskRuns.inc({ task, outcome })
}

/** Exports each of `tasks`' interval, and its last success as `lastSuccesses` reads it at each scrape. */
export function watchTasks(tasks: WatchedTasks['tasks'], lastSuccesses: WatchedTasks['lastSuccesses']): void {
  metrics().watched = { tasks, lastSuccesses }
}
