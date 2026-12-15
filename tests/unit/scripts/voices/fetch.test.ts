import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  FOLIO_VOICES,
  type FolioVoice,
  KOKORO_COMMIT,
  KOKORO_FILES,
  PIPER_VOICES_COMMIT,
} from '~/shared/read-aloud/folio-voices'
import { fetchVoices, sourceUrl } from '../../../../scripts/voices/fetch.ts'

const piperVoice = FOLIO_VOICES[0]
if (!piperVoice) throw new Error('the catalogue has a Piper voice')

const makeKokoro = (id: string, stylePath: string, sha: string): FolioVoice => ({
  id,
  engine: 'kokoro',
  name: id,
  lang: 'en-US',
  gender: 'female',
  licence: 'Apache-2.0',
  base: null,
  dataset: { name: 'Kokoro-82M by hexgrad', url: 'https://huggingface.co/hexgrad/Kokoro-82M', by: null },
  files: {
    ...KOKORO_FILES,
    style: { path: stylePath, bytes: 522_240, sha256: sha.repeat(64) },
  },
  bytes: KOKORO_FILES.onnx.bytes + KOKORO_FILES.config.bytes + KOKORO_FILES.card.bytes + 522_240,
})

describe('sourceUrl', () => {
  it('points Piper voices at rhasspy/piper-voices and Kokoro voices at onnx-community/Kokoro-82M-v1.0-ONNX', () => {
    expect(sourceUrl(piperVoice, piperVoice.files.onnx)).toBe(
      `https://huggingface.co/rhasspy/piper-voices/resolve/${PIPER_VOICES_COMMIT}/${piperVoice.files.onnx.path}`,
    )
    const heart = makeKokoro('en_US-kokoro-heart', 'voices/af_heart.bin', 'a')
    expect(sourceUrl(heart, KOKORO_FILES.onnx)).toBe(
      `https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/${KOKORO_COMMIT}/onnx/model_quantized.onnx`,
    )
    expect(sourceUrl(heart, heart.files.style as NonNullable<FolioVoice['files']['style']>)).toBe(
      `https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/${KOKORO_COMMIT}/voices/af_heart.bin`,
    )
  })
})

describe('fetchVoices', () => {
  let dir = ''

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'folio-fetch-'))
  })

  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('fetches shared Kokoro files only once across multiple voices, and every unique style file', async () => {
    const heart = makeKokoro('en_US-kokoro-heart', 'voices/af_heart.bin', 'a')
    const michael = makeKokoro('en_US-kokoro-michael', 'voices/am_michael.bin', 'b')
    const fetched: string[] = []
    const download = vi.fn(async (file: { url: string; name: string }) => {
      fetched.push(file.name)
      return 'fetched' as const
    })
    const log = vi.fn()
    await fetchVoices([], dir, { voices: [heart, michael], download, log })
    expect(fetched).toEqual([
      `kokoro-82m.${KOKORO_FILES.onnx.sha256.slice(0, 12)}.onnx`,
      `kokoro-82m.${KOKORO_FILES.config.sha256.slice(0, 12)}.json`,
      `kokoro-82m.${KOKORO_FILES.card.sha256.slice(0, 12)}.md`,
      `en_US-kokoro-heart.${'a'.repeat(12)}.bin`,
      `en_US-kokoro-michael.${'b'.repeat(12)}.bin`,
    ])
  })

  it('refuses unknown voice ids', async () => {
    await expect(fetchVoices(['nope'], dir)).rejects.toThrow(/Not in the catalogue: nope/)
  })
})
