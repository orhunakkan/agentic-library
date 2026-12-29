import { randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { lingui } from '@lingui/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { pythonNotices } from './scripts/build/python-licences.ts'
import { kokoroNotice, thirdPartyNotices } from './scripts/build/third-party-notices.ts'
import { fetchPackages, installedLock, packagesCacheDir } from './scripts/run-code/fetch-packages.ts'
import { ConfigError, parseConfig, parseHttpsUrl, voicesDirOf } from './src/server/config.ts'
import { headersFor } from './src/server/static-cache.ts'
import { VOICES_PREFIX, voiceResponse } from './src/server/voices-static.ts'
import { ENGINES, engineFile, PYODIDE_LOCK, RUN_CODE_PREFIX } from './src/shared/run-code/engines.ts'
import { closureEntries, PYTHON_PACKAGES, trimLock } from './src/shared/run-code/python-packages.ts'

export default defineConfig(({ command }) => {
  const notices = thirdPartyNotices({
    root: fileURLToPath(new URL('.', import.meta.url)),
    extraPackages: Object.values(ENGINES).map((engine) => engine.package),
    sourceUrl: sourceUrlForNotices(),
    extraNotices: () => [...pythonNotices(closureEntries(installedLock(), PYTHON_PACKAGES)), kokoroNotice()],
  })
  if (command === 'build') prerenderEnv()
  else refuseBadConfig()
  return {
    server: { port: 3000 },
    preview: { host: '127.0.0.1' },
    resolve: { tsconfigPaths: true },
    optimizeDeps: { exclude: ['@resvg/resvg-js', 'onnxruntime-web'] },
    worker: { format: 'es', plugins: () => [notices.worker()] },
    environments: {
      client: {
        build: {
          rolldownOptions: {
            output: {
              /**
               * Coalesce tiny shared modules into three clean tiers:
               * 1. `shared`: static dependencies of the client entry (`$initial`).
               * 2. `home`: the homepage route and its icons/theme toggle, keeping `/` to a handful of requests and
               *    preventing `app-shell` from capturing anything `/` imports.
               * 3. `app-shell`: the lazy non-home chrome and player host, preloaded on non-home SSR pages as one chunk.
               */
              codeSplitting: {
                groups: [
                  { name: 'shared', tags: ['$initial'], priority: 20 },
                  {
                    name: 'home',
                    test: /\/src\/(?:routes\/index\.tsx|client\/features\/home\/)/,
                    includeDependenciesRecursively: true,
                    priority: 15,
                  },
                  {
                    name: 'app-shell',
                    test: /\/src\/client\/lib\/non-home-shell\.tsx$/,
                    includeDependenciesRecursively: true,
                    priority: 5,
                  },
                ],
              },
            },
          },
        },
      },
    },
    plugins: [
      notices.client,
      startupPreloads(),
      folioVoices(),
      runCodeEngines(),
      tailwindcss(),
      /** Lingui's macros, transformed natively before React's plugin, and `.po` catalogues compiled when imported. */
      lingui({ macroTransform: true }),
      tanstackStart({
        /** Loads the page's catalogue before hydrating; `src/client` is a folder, so the entry is named. */
        client: { entry: 'client-entry.tsx' },
        /** Split each route's loader with its component so non-visited routes' offline/reader loaders stay off `/`. */
        router: {
          codeSplittingOptions: {
            defaultBehavior: [['loader', 'component'], ['pendingComponent'], ['errorComponent'], ['notFoundComponent']],
          },
        },
        spa: { enabled: true, maskPath: '/', prerender: { outputPath: '/_shell', crawlLinks: false } },
        prerender: { autoStaticPathsDiscovery: false },
      }),
      viteReact(),
    ],
  }
})

/**
 * Records the client bundle's `non-home-shell` chunk closure and per-locale message catalogue chunks during the client
 * build and injects them into `src/shared/lib/non-home-preloads.ts` during the SSR build so SSR HTML emits
 * `<link rel="modulepreload">` tags and eliminates sequential hydration waterfalls.
 */
function startupPreloads(): Plugin {
  const preloads = new Set<string>()
  const localeCatalogs: Record<string, string> = {}
  const targetSuffix = '/src/shared/lib/non-home-preloads.ts'
  const shellModuleSuffix = '/src/client/lib/non-home-shell.tsx'
  const localePattern = /\/src\/locales\/([^/]+)\/messages\.po$/
  return {
    name: 'folio-startup-preloads',
    generateBundle(_options, bundle) {
      if (this.environment.name !== 'client') return
      preloads.clear()
      for (const key of Object.keys(localeCatalogs)) delete localeCatalogs[key]
      for (const item of Object.values(bundle)) {
        if (item.type !== 'chunk') continue
        const facade = item.facadeModuleId?.replaceAll('\\', '/') ?? ''
        const localeMatch = localePattern.exec(facade)
        if (localeMatch?.[1]) localeCatalogs[localeMatch[1]] = `/${item.fileName}`
      }
      const entry = Object.values(bundle).find(
        (item) =>
          item.type === 'chunk' &&
          (item.facadeModuleId?.replaceAll('\\', '/').endsWith(shellModuleSuffix) ||
            item.moduleIds.some((id) => id.replaceAll('\\', '/').endsWith(shellModuleSuffix))),
      )
      if (entry?.type !== 'chunk') return
      const queue = [entry.fileName]
      const visited = new Set<string>()
      while (queue.length > 0) {
        const fileName = queue.shift()
        if (!fileName || visited.has(fileName)) continue
        visited.add(fileName)
        const chunk = bundle[fileName]
        if (chunk?.type !== 'chunk') continue
        /** The main entry chunk is already loaded on every page. */
        if (!chunk.isEntry) preloads.add(`/${chunk.fileName}`)
        for (const imported of chunk.imports) queue.push(imported)
      }
    },
    load(id) {
      if (this.environment.name !== 'ssr') return null
      if (!id.replaceAll('\\', '/').endsWith(targetSuffix)) return null
      return [
        `export const NON_HOME_SHELL_PRELOADS = ${JSON.stringify([...preloads])};`,
        `export const LOCALE_CATALOG_PRELOADS = ${JSON.stringify(localeCatalogs)};`,
      ].join('\n')
    },
  }
}

function folioVoices(): Plugin {
  return {
    name: 'folio-voices',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith(VOICES_PREFIX)) return next()
        const range = req.headers.range
        const request = new Request(new URL(req.url, 'http://localhost'), {
          method: req.method,
          headers: range ? { range } : {},
        })
        voiceResponse(request, voicesDirOf(process.env)).then((response) => {
          res.writeHead(response.status, Object.fromEntries(response.headers))
          if (response.body) Readable.fromWeb(response.body as never).pipe(res)
          else res.end()
        }, next)
      })
    },
  }
}

/**
 * Serves `/run-code/` as the build lays it out: the engines' files from `node_modules`, Pyodide's lock cut to the
 * packages Folio serves, and their wheels from `.cache/run-code/`, fetched and checked on the first request for one.
 */
function runCodeEngines(): Plugin {
  return {
    name: 'run-code-engines',
    configureServer(server) {
      const lock = installedLock()
      const wheels = closureEntries(lock, PYTHON_PACKAGES).map((entry) => entry.file_name)
      const cacheDir = packagesCacheDir()
      let fetching: Promise<unknown> | null = null
      const fetchWheels = () => {
        fetching ??= fetchPackages(lock, PYTHON_PACKAGES, cacheDir).finally(() => {
          fetching = null
        })
        return fetching
      }
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split('?')[0] ?? ''
        if (!pathname.startsWith(RUN_CODE_PREFIX)) return next()
        const found = engineFile(pathname, wheels)
        if (!found || (req.method !== 'GET' && req.method !== 'HEAD')) {
          res.writeHead(404, { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff' })
          return res.end('Not found')
        }
        const headers = { ...headersFor(pathname) }
        if ('package' in found && found.file === PYODIDE_LOCK) {
          const body = JSON.stringify(trimLock(lock, PYTHON_PACKAGES))
          res.writeHead(200, {
            ...headers,
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
          })
          return res.end(req.method === 'HEAD' ? undefined : body)
        }
        const serve = (path: string) =>
          stat(path).then((info) => {
            const type = engineContentType(pathname)
            res.writeHead(200, { ...(type ? { 'content-type': type } : {}), ...headers, 'content-length': info.size })
            if (req.method === 'HEAD') res.end()
            else createReadStream(path).pipe(res)
          })
        if ('wheel' in found) {
          const path = join(cacheDir, found.wheel)
          serve(path)
            .catch(() => fetchWheels().then(() => serve(path)))
            .catch(next)
          return
        }
        serve(fileURLToPath(new URL(`./node_modules/${found.package}/${found.file}`, import.meta.url))).catch(next)
      })
    },
  }
}

function engineContentType(pathname: string): string {
  if (pathname.endsWith('.json')) return 'application/json'
  if (pathname.endsWith('.zip')) return 'application/zip'
  return ''
}

/** The source the notices file names, if the build has a valid SOURCE_URL. A bad one is refused by the server. */
function sourceUrlForNotices(): string | null {
  try {
    return parseHttpsUrl(process.env.SOURCE_URL, 'SOURCE_URL')
  } catch {
    return null
  }
}

/**
 * Outside a build (the dev server, and the preview server that prerendering starts), stop at once on a bad setting,
 * naming it, as `pnpm start` does, instead of failing every page.
 */
function refuseBadConfig() {
  try {
    parseConfig(process.env)
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    console.error(`agentic-library: ${error.message}`)
    process.exit(1)
  }
}

/**
 * The shell is prerendered once and served to every visitor, so it must not bake in a setting that the running server
 * reads. SOURCE_URL is left unset here, and the nav data loaded in the browser fills the footer's link in.
 */
function prerenderEnv() {
  delete process.env.SOURCE_URL
  process.env.DATABASE_URL ||= 'postgres://prerender@127.0.0.1:1/prerender'
  process.env.KEK ||= randomBytes(32).toString('base64')
  process.env.APP_ORIGIN ||= 'http://localhost:3000'
}
