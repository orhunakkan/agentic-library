import '@tanstack/react-start/server-only'

export const IN_FLIGHT_MAX = { page: 4, picture: 8, read: 2 } as const
export type FetchKind = keyof typeof IN_FLIGHT_MAX

/**
 * Article pages and pictures being fetched by this process, and pages being read in processes of their own
 * (`read-page.ts`). Two processes: kept per process on purpose, as it bounds this process's sockets and memory; two processes each allow as many. Each reader's fetches an hour are counted in
 * Postgres (`pace.ts`).
 */
const inFlight: Record<FetchKind, number> = { page: 0, picture: 0, read: 0 }

export function resetPacing(): void {
  inFlight.page = 0
  inFlight.picture = 0
  inFlight.read = 0
}

export function enter(kind: FetchKind): (() => void) | null {
  if (inFlight[kind] >= IN_FLIGHT_MAX[kind]) return null
  inFlight[kind]++
  let released = false
  return () => {
    if (released) return
    released = true
    inFlight[kind]--
  }
}
