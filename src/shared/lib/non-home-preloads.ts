/**
 * Client chunk URLs for startup modules: the lazy non-home shell (`AppShell` + `PlayerHost`) and per-locale message
 * catalogues (`src/locales/<locale>/messages.po`). Empty in dev and tests; replaced during the production SSR build by
 * `startupPreloads()` in `vite.config.ts` so SSR HTML emits `<link rel="modulepreload">` tags and eliminates sequential
 * client hydration waterfalls while keeping `/` free of non-home chunks.
 */
export const NON_HOME_SHELL_PRELOADS: readonly string[] = []

export const LOCALE_CATALOG_PRELOADS: Readonly<Record<string, string>> = {}
