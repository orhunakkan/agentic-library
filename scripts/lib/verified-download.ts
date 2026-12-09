import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { rename, rm, stat } from 'node:fs/promises'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

/**
 * Downloads a file whose SHA-256 is known in advance: through a `.part` file, renamed into place only when its hash
 * matches, with retries for network errors but none for a mismatch. `pnpm voices:fetch`, `pnpm run-code:fetch` and the
 * build's engine files use it.
 */

export interface VerifiedFile {
  url: string
  path: string
  sha256: string
  /** Its size, when known, so a file of the wrong size is fetched again without being hashed. */
  bytes?: number
  /** How messages name it. */
  name: string
  /** Where the hash comes from, as messages say it, such as "the lock’s". */
  source: string
}

export interface DownloadOptions {
  fetch?: (url: string, init: { redirect: 'follow'; signal: AbortSignal }) => Promise<Response>
  log?: (line: string) => void
  tries?: number
  retryMs?: number
  /** How long one attempt may take, body included, before it is given up and tried again. */
  timeoutMs?: number
}

export class HashMismatch extends Error {}

export async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash)
  return hash.digest('hex')
}

async function isValid(file: VerifiedFile): Promise<boolean> {
  const info = await stat(file.path).catch(() => null)
  if (!info?.isFile() || (file.bytes !== undefined && info.size !== file.bytes)) return false
  return (await sha256Of(file.path)) === file.sha256
}

async function download(
  file: VerifiedFile,
  fetcher: NonNullable<DownloadOptions['fetch']>,
  timeoutMs: number,
): Promise<void> {
  /** Its own name, so a second download of the same file at once, as `pnpm dev` beside `pnpm build`, never shares it. */
  const part = `${file.path}.${randomUUID()}.part`
  const response = await fetcher(file.url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok || !response.body)
    throw new Error(`${file.name}: ${new URL(file.url).host} answered ${response.status}`)
  const hash = createHash('sha256')
  const hashing = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk)
      done(null, chunk)
    },
  })
  try {
    await pipeline(Readable.fromWeb(response.body as never), hashing, createWriteStream(part))
    const sha256 = hash.digest('hex')
    if (sha256 !== file.sha256)
      throw new HashMismatch(`${file.name}: the SHA-256 is ${sha256}, not ${file.source} ${file.sha256}`)
    await rename(part, file.path)
  } finally {
    await rm(part, { force: true })
  }
}

/** Keeps the file if it is already there with the right hash, and otherwise downloads it. */
export async function fetchVerified(file: VerifiedFile, options: DownloadOptions = {}): Promise<'kept' | 'fetched'> {
  const { fetch: fetcher = fetch, log = console.log, tries = 3, retryMs = 3000, timeoutMs = 600_000 } = options
  if (await isValid(file)) return 'kept'
  for (let attempt = 1; ; attempt++) {
    try {
      await download(file, fetcher, timeoutMs)
      return 'fetched'
    } catch (error) {
      if (error instanceof HashMismatch || attempt >= tries) throw error
      log(`retry   ${file.name} (${error instanceof Error ? error.message : String(error)})`)
      await new Promise((resolve) => setTimeout(resolve, retryMs))
    }
  }
}
