import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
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

export interface SpecMutant {
  name: string
  file: string
  find: string
  replace: string
  expectViolation: string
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

function isRecord(candidate: unknown): candidate is Record<string, unknown> {
  return typeof candidate === 'object' && candidate !== null && !Array.isArray(candidate)
}

function isNonEmptyString(candidate: unknown): candidate is string {
  return typeof candidate === 'string' && candidate.length > 0
}

/**
 * Loads and validates the required `mutants.json` for a spec directory. Fails when the file is missing, empty, or
 * contains malformed entries.
 */
export function loadMutants(specDir: string): SpecMutant[] {
  const mutantsPath = join(specDir, 'mutants.json')
  if (!existsSync(mutantsPath)) {
    throw new Error(`Spec directory ${specDir} is missing required mutants.json`)
  }
  const parsed: unknown = JSON.parse(readFileSync(mutantsPath, 'utf8'))
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`${mutantsPath} must be a non-empty array of mutants`)
  }

  const seenNames = new Set<string>()
  const mutants: SpecMutant[] = []
  for (const [index, entry] of parsed.entries()) {
    if (
      !isRecord(entry) ||
      !isNonEmptyString(entry.name) ||
      !isNonEmptyString(entry.file) ||
      !isNonEmptyString(entry.find) ||
      typeof entry.replace !== 'string' ||
      !isNonEmptyString(entry.expectViolation)
    ) {
      throw new Error(`Invalid mutant entry at index ${index} in ${mutantsPath}`)
    }
    if (basename(entry.file) !== entry.file) {
      throw new Error(`Mutant "${entry.name}" in ${mutantsPath} must reference a sibling filename, got ${entry.file}`)
    }
    if (seenNames.has(entry.name)) {
      throw new Error(`Duplicate mutant name "${entry.name}" in ${mutantsPath}`)
    }
    seenNames.add(entry.name)
    mutants.push({
      name: entry.name,
      file: entry.file,
      find: entry.find,
      replace: entry.replace,
      expectViolation: entry.expectViolation,
    })
  }
  return mutants
}

/**
 * Copies a spec's sibling files into `targetDir` and applies `mutant` to `mutant.file`. Fails immediately if
 * `mutant.find` does not appear verbatim in the target file.
 */
export function applyMutant(spec: SpecEntry, mutant: SpecMutant, targetDir: string): SpecEntry {
  const sourceDir = dirname(spec.tlaPath)
  for (const entry of readdirSync(sourceDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    copyFileSync(join(sourceDir, entry.name), join(targetDir, entry.name))
  }

  const targetFile = join(targetDir, mutant.file)
  if (!existsSync(targetFile)) {
    throw new Error(`Mutant "${mutant.name}" targets missing file ${mutant.file} in ${sourceDir}`)
  }

  const original = readFileSync(targetFile, 'utf8')
  if (!original.includes(mutant.find)) {
    throw new Error(`Mutant "${mutant.name}": find substring does not appear verbatim in ${mutant.file}`)
  }

  const mutated = original.replace(mutant.find, () => mutant.replace)
  writeFileSync(targetFile, mutated, 'utf8')

  return {
    name: `${spec.name} [mutant:${mutant.name}]`,
    tlaPath: join(targetDir, basename(spec.tlaPath)),
    cfgPath: join(targetDir, basename(spec.cfgPath)),
  }
}

/** Verifies the pinned TLC jar, discovers all specs, runs TLC on each spec and its mutants, and returns a non-zero exit code on failure. */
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
    let realSpecPassed = false
    try {
      const result = await runTlcImpl(spec, jarPath, metadir)
      const elapsedMs = Date.now() - startedAt
      if (result.exitCode === 0) {
        realSpecPassed = true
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

    if (!realSpecPassed) continue

    const mutants = loadMutants(dirname(spec.tlaPath))
    for (const mutant of mutants) {
      const mutantDir = mkdtempSync(join(tmpdir(), 'folio-tlc-mutant-'))
      const mutantMetadir = mkdtempSync(join(tmpdir(), 'folio-tlc-'))
      const mutantStartedAt = Date.now()
      try {
        const mutatedSpec = applyMutant(spec, mutant, mutantDir)
        const mutantResult = await runTlcImpl(mutatedSpec, jarPath, mutantMetadir)
        const mutantElapsedMs = Date.now() - mutantStartedAt
        if (mutantResult.exitCode !== 0 && mutantResult.output.includes(mutant.expectViolation)) {
          log(`CAUGHT ${spec.name} mutant "${mutant.name}" (${mutant.expectViolation}, ${mutantElapsedMs}ms)`)
        } else {
          if (failedExitCode === 0) failedExitCode = 1
          errorLog(
            `FAIL ${spec.name}: mutant "${mutant.name}" was not caught: expected TLC to report ${mutant.expectViolation}`,
          )
          if (mutantResult.output.trim().length > 0) errorLog(mutantResult.output.trimEnd())
        }
      } finally {
        rmSync(mutantDir, { recursive: true, force: true })
        rmSync(mutantMetadir, { recursive: true, force: true })
      }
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
