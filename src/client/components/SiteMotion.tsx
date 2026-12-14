import { MotionConfig } from 'motion/react'
import { useEffect, useState } from 'react'

const einkOn = () => document.documentElement.getAttribute('data-reader-eink') === 'on'

/**
 * Whether the e-ink display is on: `data-reader-eink` on `<html>`, which the boot script sets on every page and the
 * reading settings change, followed as it changes. It is read on the first render in the browser, as motion takes
 * whether to skip animations from an element's first render; on the server it is off, which only the context differs by.
 */
function useEinkDisplay(): boolean {
  const [eink, setEink] = useState(() => typeof document !== 'undefined' && einkOn())
  useEffect(() => {
    const root = document.documentElement
    const sync = () => setEink(einkOn())
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ['data-reader-eink'] })
    return () => observer.disconnect()
  }, [])
  return eink
}

/**
 * The site's motion: as the device asks, or, on an e-ink display, reduced and with every animation skipped to its end,
 * as even a fade smears an e-ink panel. The page turns, toasts and player of every page follow it, as app.css's e-ink
 * rules stop CSS motion on every page.
 */
export function SiteMotion({ children }: { children: React.ReactNode }) {
  const eink = useEinkDisplay()
  return (
    <MotionConfig reducedMotion={eink ? 'always' : 'user'} skipAnimations={eink}>
      {children}
    </MotionConfig>
  )
}
