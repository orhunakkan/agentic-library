import { fileURLToPath } from 'node:url'
import { lingui } from '@lingui/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import viteReact from '@vitejs/plugin-react'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'
import { forcedColors, moreContrast } from './browser-commands.ts'
import { TRACES_DIR } from './browser-traces.ts'

/** Component tests: real components in headless Chromium, through the Playwright already installed. No simulated DOM. */
export default defineConfig({
  /** The repo folder, so every path below means the same wherever Vitest is started from. */
  root: fileURLToPath(new URL('..', import.meta.url)),
  /**
   * Tailwind builds only the stylesheets a test imports, so a test that measures layout can load the app's CSS. Lingui
   * compiles its macros and catalogues as in the app.
   */
  plugins: [tailwindcss(), lingui({ macroTransform: true }), viteReact()],
  resolve: { tsconfigPaths: true },
  /**
   * Pre-bundle every dependency the tests reach before they start, so Vite never reloads the page mid-run. TanStack
   * Start is left out: it needs its own Vite plugin, and tests mock the server functions that import it.
   */
  optimizeDeps: { entries: ['tests/component/**/*.browser.test.tsx'], exclude: ['@tanstack/react-start'] },
  /** Transform a module only when a test loads it, so a mocked server function's real imports are never touched. */
  server: { preTransformRequests: false },
  test: {
    include: ['tests/component/**/*.browser.test.tsx'],
    globalSetup: ['tests/browser-traces.ts'],
    /**
     * Besides the terminal output, each run writes a report to open in a browser: `.vitest/reports/browser/index.html`,
     * one self-contained file, with this run's coverage beside it. The pre-commit hook passes `--reporter=default`, so
     * its partial runs don't replace it.
     */
    reporters: ['default', ['html', { outputDir: '.vitest/reports/browser', singleFile: true }]],
    /** A stray `.only` fails the run instead of quietly skipping every other test; Vitest allows it unless CI is set. */
    allowOnly: false,
    /**
     * Before each test, undo every `vi.spyOn`, `vi.stubGlobal` and `vi.stubEnv`, so a test that forgets its cleanup
     * can't leak into the next. Stub in the test or a `beforeEach`: one made at module level or in `beforeAll` is undone
     * before the first test. `clearMocks` is on by default; `mockReset` is left off, as it would wipe what a `vi.mock`
     * factory's `vi.fn()` was given.
     */
    restoreMocks: true,
    unstubGlobals: true,
    unstubEnvs: true,
    browser: {
      enabled: true,
      provider: playwright(),
      headless: true,
      screenshotFailures: false,
      /**
       * A failed test keeps a Playwright trace in `.vitest/traces/<run's pid>/`, and Vitest copies it to `.vitest/attachments/`; a
       * passing one keeps none. The default place, `__traces__/` beside each test file, would leave a folder named like
       * a test file in `tests/component/`. Playwright writes every test's raw trace files here too, which the global setup clears.
       */
      trace: { mode: 'retain-on-failure', tracesDir: TRACES_DIR },
      instances: [{ browser: 'chromium' }],
      /** Commands a test runs in Node, on the Playwright page around it: forced colours, for the forced-colours tests. */
      commands: { forcedColors, moreContrast },
    },
    coverage: {
      enabled: false,
      provider: 'v8',
      reporter: [
        ['text-summary', { file: 'summary.txt' }],
        ['json-summary', { file: 'coverage-summary.json' }],
        'html',
        'lcovonly',
      ],
      reportsDirectory: 'coverage/browser',
      /** Components, the React hooks beside them, the route pages and the page's layout, which only a browser runs. */
      include: [
        'src/client/**/*.tsx',
        'src/client/**/use-*.ts',
        'src/client/features/reader/text-blocks.ts',
        'src/routes/**/*.tsx',
      ],
      exclude: ['**/*.test.ts', '**/*.test.tsx'],
      thresholds: { statements: 78, branches: 69, functions: 72, lines: 79 },
    },
  },
})
