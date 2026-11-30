import { useEffect, useState } from 'react'

/** Whether the site theme is dark: the `dark` class on `<html>`, followed as the theme toggle changes it. */
export function useSiteDark(): boolean {
  const [dark, setDark] = useState(false)
  useEffect(() => {
    const root = document.documentElement
    const sync = () => setDark(root.classList.contains('dark'))
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])
  return dark
}
