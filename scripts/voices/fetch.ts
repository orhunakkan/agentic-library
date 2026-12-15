import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { voicesDirOf } from '../../src/server/config.ts'
import {
  FOLIO_VOICES,
  type FolioVoice,
  type FolioVoiceFile,
  filesOfVoice,
  KOKORO_COMMIT,
  PIPER_VOICES_COMMIT,
  voiceFileName,
} from '../../src/shared/read-aloud/folio-voices.ts'
import { fetchVerified, type VerifiedFile } from '../lib/verified-download.ts'

const REPO_BASE: Record<FolioVoice['engine'], string> = {
  piper: `https://huggingface.co/rhasspy/piper-voices/resolve/${PIPER_VOICES_COMMIT}/`,
  kokoro: `https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/${KOKORO_COMMIT}/`,
}

const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`

export const sourceUrl = (voice: Pick<FolioVoice, 'engine'>, file: FolioVoiceFile): string =>
  `${REPO_BASE[voice.engine]}${file.path}`

export interface FetchVoicesOptions {
  voices?: readonly FolioVoice[]
  download?: (file: VerifiedFile) => Promise<'kept' | 'fetched'>
  log?: (line: string) => void
}

export async function fetchVoices(ids: string[], dir: string, options: FetchVoicesOptions = {}): Promise<void> {
  const catalogue = options.voices ?? FOLIO_VOICES
  const download = options.download ?? ((file: VerifiedFile) => fetchVerified(file))
  const log = options.log ?? console.log
  const unknown = ids.filter((id) => !catalogue.some((v) => v.id === id))
  if (unknown.length) throw new Error(`Not in the catalogue: ${unknown.join(', ')}`)
  const voices = ids.length ? catalogue.filter((v) => ids.includes(v.id)) : catalogue
  await mkdir(dir, { recursive: true })
  const seen = new Set<string>()
  for (const voice of voices) {
    for (const file of filesOfVoice(voice)) {
      const name = voiceFileName(file, voice.id)
      if (seen.has(name)) continue
      seen.add(name)
      const outcome = await download({
        url: sourceUrl(voice, file),
        path: join(dir, name),
        sha256: file.sha256,
        bytes: file.bytes,
        name,
        source: 'the catalogue’s',
      })
      log(`${outcome === 'kept' ? 'kept   ' : 'fetched'} ${name} (${mb(file.bytes)})`)
    }
  }
}

if (import.meta.main) {
  const dir = voicesDirOf(process.env)
  try {
    await fetchVoices(process.argv.slice(2), dir)
    console.log(`voices:fetch: done, in ${dir}`)
  } catch (error) {
    console.error(`voices:fetch: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
