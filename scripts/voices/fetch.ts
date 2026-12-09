import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { voicesDirOf } from '../../src/server/config.ts'
import {
  FOLIO_VOICES,
  type FolioVoiceFile,
  filesOfVoice,
  PIPER_VOICES_COMMIT,
  voiceFileName,
} from '../../src/shared/read-aloud/folio-voices.ts'
import { fetchVerified } from '../lib/verified-download.ts'

const BASE = `https://huggingface.co/rhasspy/piper-voices/resolve/${PIPER_VOICES_COMMIT}/`

const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`

const fetchFile = (dir: string, file: FolioVoiceFile, id: string) =>
  fetchVerified({
    url: `${BASE}${file.path}`,
    path: join(dir, voiceFileName(file, id)),
    sha256: file.sha256,
    bytes: file.bytes,
    name: voiceFileName(file, id),
    source: 'the catalogue’s',
  })

export async function fetchVoices(ids: string[], dir: string): Promise<void> {
  const unknown = ids.filter((id) => !FOLIO_VOICES.some((v) => v.id === id))
  if (unknown.length) throw new Error(`Not in the catalogue: ${unknown.join(', ')}`)
  const voices = ids.length ? FOLIO_VOICES.filter((v) => ids.includes(v.id)) : FOLIO_VOICES
  await mkdir(dir, { recursive: true })
  for (const voice of voices) {
    for (const file of filesOfVoice(voice)) {
      const outcome = await fetchFile(dir, file, voice.id)
      console.log(`${outcome === 'kept' ? 'kept   ' : 'fetched'} ${voiceFileName(file, voice.id)} (${mb(file.bytes)})`)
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
