import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../..')

export const TLA_TOOLS_VERSION = 'v1.8.0'
export const TLA_TOOLS_URL = `https://github.com/tlaplus/tlaplus/releases/download/${TLA_TOOLS_VERSION}/tla2tools.jar`
export const TLA_TOOLS_SHA256 = '660e7b331afbf57249801377f8352d12d953c838bf94e1dedd6b4c42bc6766c8'
export const DEFAULT_JAR_PATH = join(ROOT, '.cache/tla/tla2tools.jar')
export const DEFAULT_SPECS_DIR = join(ROOT, 'tests/specs')

export interface SpecEntry {
  name: string
  tlaPath: string
  cfgPath: string
}

export interface EnsureJarOptions {
  jarPath?: string
  url?: string
  expectedSha256?: string
  fetchImpl?: typeof fetch
}

export interface TlcRunResult {
  exitCode: number
  output: string
}

export type RunTlcFn = (spec: SpecEntry, jarPath: string, metadir: string) => Promise<TlcRunResult>

export interface CheckSpecsOptions extends EnsureJarOptions {
  specsDir?: string
  runTlcImpl?: RunTlcFn
  log?: (line: string) => void
  errorLog?: (line: string) => void
}

/** Computes the lowercase hex SHA-256 digest of a file on disk. */
export function sha256File(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

/**
 * Ensures the pinned `tla2tools.jar` exists at `jarPath` and matches `expectedSha256`. Downloads to a sibling temp
 * file, verifies the digest before atomically renaming into place, and removes the temp file on mismatch.
 */
export async function ensureTlaJar(options: EnsureJarOptions = {}): Promise<string> {
  const jarPath = options.jarPath ?? DEFAULT_JAR_PATH
  const url = options.url ?? TLA_TOOLS_URL
  const expectedSha256 = (options.expectedSha256 ?? TLA_TOOLS_SHA256).toLowerCase()
  const fetchImpl = options.fetchImpl ?? fetch

  if (existsSync(jarPath)) {
    const actual = sha256File(jarPath)
    if (actual !== expectedSha256) {
      throw new Error(
        `Cached tla2tools.jar at ${jarPath} failed SHA-256 verification: expected ${expectedSha256}, got ${actual}`,
      )
    }
    return jarPath
  }

  const dir = dirname(jarPath)
  mkdirSync(dir, { recursive: true })
  const tempPath = join(dir, `.tla2tools.${process.pid}.${Date.now()}.tmp`)

  try {
    const response = await fetchImpl(url)
    if (!response.ok) {
      throw new Error(`Failed to download tla2tools.jar from ${url}: HTTP ${response.status}`)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    writeFileSync(tempPath, bytes)

    const actual = sha256File(tempPath)
    if (actual !== expectedSha256) {
      throw new Error(
        `Downloaded tla2tools.jar from ${url} failed SHA-256 verification: expected ${expectedSha256}, got ${actual}`,
      )
    }

    renameSync(tempPath, jarPath)
    return jarPath
  } catch (error) {
    rmSync(tempPath, { force: true })
    throw error
  }
}

/**
 * Discovers every `tests/specs/<folder>/<Module>.tla` with a required sibling `<Module>.cfg`, sorted deterministically.
 * Fails if no specs exist or if any `.tla` file lacks its matching `.cfg`.
 */
export function discoverSpecs(specsDir = DEFAULT_SPECS_DIR): SpecEntry[] {
  if (!existsSync(specsDir)) {
    throw new Error(`Specs directory does not exist: ${specsDir}`)
  }

  const subdirs = readdirSync(specsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))

  const specs: SpecEntry[] = []
  for (const subdir of subdirs) {
    const folderPath = join(specsDir, subdir)
    const tlaFiles = readdirSync(folderPath, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.tla'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))

    for (const tlaFile of tlaFiles) {
      const stem = tlaFile.slice(0, -'.tla'.length)
      const tlaPath = join(folderPath, tlaFile)
      const cfgPath = join(folderPath, `${stem}.cfg`)
      if (!existsSync(cfgPath)) {
        throw new Error(
          `Spec ${relative(specsDir, tlaPath)} is missing its sibling config ${relative(specsDir, cfgPath)}`,
        )
      }
      specs.push({ name: `${subdir}/${stem}`, tlaPath, cfgPath })
    }
  }

  if (specs.length === 0) {
    throw new Error(`No TLA+ specs found under ${specsDir}`)
  }

  return specs
}

/** Extracts TLC's state-count summary line from stdout/stderr, or returns null if absent. */
export function extractStateCount(output: string): string | null {
  const match = /^(\d[\d,]* states generated,\s+\d[\d,]* distinct states found.*)$/m.exec(output)
  return match?.[1]?.trim() ?? null
}

/** Runs TLC on a single spec inside a dedicated temporary metadir so no `states/` directory is left behind. */
export function runTlc(spec: SpecEntry, jarPath: string, metadir: string): Promise<TlcRunResult> {
  return new Promise((resolveRun, reject) => {
    const args = [
      '-XX:+UseParallelGC',
      '-cp',
      jarPath,
      'tlc2.TLC',
      '-workers',
      'auto',
      '-cleanup',
      '-noGenerateSpecTE',
      '-metadir',
      metadir,
      '-config',
      basename(spec.cfgPath),
      basename(spec.tlaPath),
    ]
    const chunks: string[] = []
    const child = spawn('java', args, {
      cwd: dirname(spec.tlaPath),
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')))
    child.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')))
    child.on('error', reject)
    child.on('exit', (code, signal) => {
      resolveRun({
        exitCode: code ?? (signal ? 1 : 0),
        output: chunks.join(''),
      })
    })
  })
}

/** Verifies the pinned TLC jar, discovers all specs, runs TLC on each, and returns a non-zero exit code on failure. */
export async function checkSpecs(options: CheckSpecsOptions = {}): Promise<number> {
  const log = options.log ?? ((line: string) => console.log(line))
  const errorLog = options.errorLog ?? ((line: string) => console.error(line))
  const runTlcImpl = options.runTlcImpl ?? runTlc

  const specs = discoverSpecs(options.specsDir)
  const jarPath = await ensureTlaJar(options)

  let failedExitCode = 0
  for (const spec of specs) {
    const metadir = mkdtempSync(join(tmpdir(), 'folio-tlc-'))
    const startedAt = Date.now()
    try {
      const result = await runTlcImpl(spec, jarPath, metadir)
      const elapsedMs = Date.now() - startedAt
      if (result.exitCode === 0) {
        const states = extractStateCount(result.output)
        const details = states ? `${states}, ${elapsedMs}ms` : `${elapsedMs}ms`
        log(`PASS ${spec.name} (${details})`)
      } else {
        if (failedExitCode === 0) failedExitCode = result.exitCode
        errorLog(`FAIL ${spec.name} (exit ${result.exitCode}, ${elapsedMs}ms)`)
        if (result.output.trim().length > 0) errorLog(result.output.trimEnd())
      }
    } finally {
      rmSync(metadir, { recursive: true, force: true })
    }
  }

  return failedExitCode
}

if (import.meta.main) {
  checkSpecs()
    .then((exitCode) => {
      process.exitCode = exitCode
    })
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    })
}
