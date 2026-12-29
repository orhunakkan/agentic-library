import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

/**
 * Guards the public homepage (`/`) against silently regressing back to 110+ eager JS chunks (#233).
 *
 * 1. Static checks always run (even before `pnpm build`) to stop heavy non-home modules from being statically
 *    imported back into `__root.tsx`, `Toast.tsx`, `CommandPalette.tsx`, `boot-script.ts`, `prefs.ts`, or
 *    `library-view.ts`.
 * 2. Build checks inspect `dist/client/_shell.html` whenever a production build is present, verifying that eager
 *    JS chunk count, gzipped JS bytes, and chunk names stay within budget (and that `/_shell.html` stays free of
 *    baked-in `canonical` / `localhost` links from #232).
 */

const VALUE_IMPORT = /^[ \t]*import\s+(?!type\b)(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/gm

/** Returns every non-type static import specifier in a TypeScript/TSX source file. */
function staticValueImports(source: string): string[] {
  return [...source.matchAll(VALUE_IMPORT)].map((match) => match[1] ?? '').filter(Boolean)
}

/** Extracts the deduplicated `/assets/*.js` paths referenced via `<script src>` or `<link rel="modulepreload">`. */
function eagerJsAssetsFromHtml(html: string): string[] {
  const seen = new Set<string>()
  for (const match of html.matchAll(/<script[^>]*\bsrc="([^"]+\.js)"/g)) {
    if (match[1]) seen.add(match[1])
  }
  for (const match of html.matchAll(/<link[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+\.js)"/g)) {
    if (match[1]) seen.add(match[1])
  }
  return [...seen]
}

const MAX_HOME_JS_CHUNKS = 15
const MAX_HOME_JS_GZIP_BYTES = 220 * 1024

const FORBIDDEN_HOME_CHUNK_PATTERNS: readonly RegExp[] = [
  /\/app-shell-/,
  /\/AppShell-/,
  /\/AppSidebar-/,
  /\/TopBar-/,
  /\/SiteFooter-/,
  /\/SiteMotion-/,
  /\/CommandPaletteDialog-/,
  /\/PlayerHost-/,
  /\/PlayerProvider-/,
  /\/PlayerDock-/,
  /\/RootSync-/,
  /\/Toast-/,
  /\/offline-reader-/,
  /\/reader-view-/,
  /\/marks-store-/,
  /\/position-store-/,
  /\/audio-store-/,
  /\/repo-reader-/,
  /\/audio-reader-/,
  /\/InBookSearch-/,
  /\/useScrollLock-/,
  /\/menu-styles-/,
  /\/blocks-/,
  /\/math-/,
]

describe('homepage eager bundle guards (#233)', () => {
  it('keeps heavy non-home modules out of src/routes/__root.tsx static imports', () => {
    const imports = staticValueImports(readFileSync('src/routes/__root.tsx', 'utf8'))
    const forbidden = [
      '~/client/components/AppSidebar',
      '~/client/components/TopBar',
      '~/client/components/SiteFooter',
      '~/client/components/SiteMotion',
      '~/client/features/ai-reports/ReportAnswer',
      '~/client/features/offline/reconcile',
      '~/client/features/offline/store',
      '~/client/features/offline/use-pending-changes',
      '~/client/features/player/PlayerDock',
      '~/client/features/player/PlayerProvider',
      '~/client/features/reading-stats/reading-time',
      '~/client/features/sync/use-sync',
      'motion/react',
    ]
    expect(imports.filter((specifier) => forbidden.includes(specifier))).toEqual([])
  })

  it('keeps motion/react out of Toast.tsx and heavy dialog/search imports out of CommandPalette.tsx', () => {
    const toastImports = staticValueImports(readFileSync('src/client/components/Toast.tsx', 'utf8'))
    expect(toastImports).not.toContain('motion/react')

    const paletteImports = staticValueImports(readFileSync('src/client/components/CommandPalette.tsx', 'utf8'))
    expect(paletteImports).not.toContain('@base-ui/react/dialog')
    expect(paletteImports).not.toContain('~/client/features/library/InBookSearch')
    expect(paletteImports).not.toContain('~/client/features/library/use-library-search')
  })

  it('keeps boot-script, prefs, and library-view free of reader/offline/private-book chains', () => {
    expect(staticValueImports(readFileSync('src/client/lib/boot-script.ts', 'utf8'))).not.toContain(
      '~/client/features/reader/own-font',
    )
    expect(staticValueImports(readFileSync('src/client/features/reader/prefs.ts', 'utf8'))).not.toContain('./own-font')
    expect(staticValueImports(readFileSync('src/client/features/library/library-view.ts', 'utf8'))).not.toContain(
      '~/shared/content/private-book',
    )
    expect(staticValueImports(readFileSync('src/client/features/library/own-shelves.ts', 'utf8'))).not.toContain(
      '~/shared/content/private-book',
    )
  })

  it('extracts eager JS assets from HTML', () => {
    const sample =
      '<link rel="modulepreload" href="/assets/a.js"/><link rel="modulepreload" href="/assets/b.js"/><script type="module" src="/assets/index.js"></script>'
    expect(eagerJsAssetsFromHtml(sample)).toEqual(['/assets/index.js', '/assets/a.js', '/assets/b.js'])
  })

  it('keeps the built /_shell.html within eager JS chunk and size budgets when dist/ exists', () => {
    const shellPath = 'dist/client/_shell.html'
    if (!existsSync(shellPath)) return
    const html = readFileSync(shellPath, 'utf8')
    expect(html).not.toContain('rel="canonical"')
    expect(html).not.toContain('http://localhost')

    const assets = eagerJsAssetsFromHtml(html)
    expect(assets.length).toBeGreaterThan(0)
    expect(assets.length, `eager JS chunks on /: ${assets.join(', ')}`).toBeLessThanOrEqual(MAX_HOME_JS_CHUNKS)

    const forbiddenHits = assets.filter((asset) => FORBIDDEN_HOME_CHUNK_PATTERNS.some((pattern) => pattern.test(asset)))
    expect(forbiddenHits).toEqual([])

    const totalGzipBytes = assets.reduce(
      (sum, asset) => sum + gzipSync(readFileSync(join('dist/client', asset))).length,
      0,
    )
    expect(totalGzipBytes).toBeLessThanOrEqual(MAX_HOME_JS_GZIP_BYTES)
  })
})
