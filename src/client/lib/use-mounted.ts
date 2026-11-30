import { useEffect, useState } from 'react'

/**
 * Whether the component has mounted in the browser: false in the server's render and in each mount's first render,
 * which hydration needs to match the server's, then true. For what works only with JavaScript running, such as a
 * form that uploads or a control that saves as it goes. Unlike TanStack Router's own `useHydrated`, it starts false
 * again in a component mounted after the page has hydrated.
 */
export function useMounted(): boolean {
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  return mounted
}
