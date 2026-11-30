import { isNotFound, isRedirect } from '@tanstack/react-router'

export function isNetworkFailure(error: unknown, nav: { onLine?: boolean } | undefined = globalNavigator()): boolean {
  if (isNotFound(error) || isRedirect(error)) return false
  if (error instanceof TypeError) return true
  return nav?.onLine === false
}

/** Whether a loader falls back to this device's copies after `error`: in the browser, if the request never arrived. */
export const offlineFallback = (error: unknown): boolean => typeof window !== 'undefined' && isNetworkFailure(error)

const globalNavigator = () => (typeof navigator === 'undefined' ? undefined : navigator)
