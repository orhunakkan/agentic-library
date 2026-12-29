import { StartClient } from '@tanstack/react-start/client'
import { StrictMode, startTransition } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { shellFor } from '~/client/components/nav-state'
import { loadNonHomeShell } from '~/client/lib/app-shell-loader'
import { loadMessages } from '~/shared/i18n/catalogs'

/**
 * The browser's entry. A page carries no messages, only its locale, in `<html lang>`: the entry loads that locale's
 * catalogue, a chunk of its own, before hydrating, so the page hydrates in the language the server rendered it in.
 * Non-home pages also load the app/reader shell and player host before hydrating so SSR DOM hydrates synchronously
 * without Suspense re-mounts, while `/` skips them completely.
 */
function hydrate() {
  startTransition(() => {
    hydrateRoot(
      document,
      <StrictMode>
        <StartClient />
      </StrictMode>,
    )
  })
}

const startup: Promise<unknown>[] = [loadMessages(document.documentElement.lang)]
if (shellFor(window.location.pathname) !== 'home') startup.push(loadNonHomeShell())

Promise.all(startup).then(hydrate, hydrate)
