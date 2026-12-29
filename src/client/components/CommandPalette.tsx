import { createContext, lazy, type ReactNode, Suspense, useContext, useEffect, useMemo, useState } from 'react'

const CommandPaletteDialog = lazy(() => import('./CommandPaletteDialog'))

const PaletteContext = createContext<{ open: boolean; setOpen: (open: boolean) => void }>({
  open: false,
  setOpen: () => {},
})

export const useCommandPalette = () => useContext(PaletteContext)

let searchIndexVersion = 0

/** Clears the cached catalogue search index so the palette fetches fresh entries on its next open. */
export function forgetSearchIndex() {
  searchIndexVersion += 1
}

export function getSearchIndexVersion(): number {
  return searchIndexVersion
}

export function CommandPaletteProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    if (open) setMounted(true)
  }, [open])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen((current) => !current)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const value = useMemo(() => ({ open, setOpen }), [open])
  const showDialog = mounted || open
  return (
    <PaletteContext.Provider value={value}>
      {children}
      {showDialog && (
        <Suspense fallback={null}>
          <CommandPaletteDialog open={open} onOpenChange={setOpen} />
        </Suspense>
      )}
    </PaletteContext.Provider>
  )
}
