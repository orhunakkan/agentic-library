import { StartClient } from '@tanstack/react-start/client'
import { StrictMode, startTransition } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { loadMessages } from '~/shared/i18n/catalogs'

/**
 * The browser's entry. A page carries no messages, only its locale, in `<html lang>`: the entry loads that locale's
 * catalogue, a chunk of its own, before hydrating, so the page hydrates in the language the server rendered it in.
 * Should the chunk be out of reach, it hydrates anyway, and the root route loads the catalogue again offline.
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

loadMessages(document.documentElement.lang).then(hydrate, hydrate)
