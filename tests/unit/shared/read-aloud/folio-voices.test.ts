import { readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  ENGINE_BYTES,
  ENGINE_SOFTWARE,
  FOLIO_VOICES,
  type FolioVoice,
  filesOfVoice,
  folioVoice,
  folioVoicesFor,
  KOKORO_COMMIT,
  KOKORO_FILES,
  LICENCES,
  PIPER_VOICES_COMMIT,
  voiceFileName,
  voiceFiles,
  voiceUrl,
} from '~/shared/read-aloud/folio-voices'

const ids = (lang: string, locale?: string) => folioVoicesFor(lang, locale).map((v) => v.id)

describe('the catalogue', () => {
  it('is pinned to one commit per upstream repository', () => {
    expect(PIPER_VOICES_COMMIT).toMatch(/^[0-9a-f]{40}$/)
    expect(KOKORO_COMMIT).toMatch(/^[0-9a-f]{40}$/)
    expect(LICENCES['Apache-2.0']).toEqual({
      name: 'Apache 2.0',
      url: 'https://www.apache.org/licenses/LICENSE-2.0',
    })
  })

  it('has unique ids, valid BCP 47 tags and allowed licences', () => {
    expect(new Set(FOLIO_VOICES.map((v) => v.id)).size).toBe(FOLIO_VOICES.length)
    for (const v of FOLIO_VOICES) {
      expect(Intl.getCanonicalLocales(v.lang)).toEqual([v.lang])
      expect(Object.keys(LICENCES)).toContain(v.licence)
      expect(v.id.startsWith(v.lang.replace('-', '_'))).toBe(true)
      expect(v.dataset.url).toMatch(/^https:\/\//)
    }
  })

  it('gives each voice its files’ total size and 64-hex-digit hashes', () => {
    for (const v of FOLIO_VOICES) {
      const files = filesOfVoice(v)
      expect(v.bytes).toBe(files.reduce((sum, f) => sum + f.bytes, 0))
      for (const f of files) {
        expect(f.bytes).toBeGreaterThan(0)
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/)
      }
      if (v.engine === 'piper') {
        for (const f of files) expect(f.path.startsWith(`${v.lang.split('-')[0]}/`)).toBe(true)
        expect(v.files.onnx.path).toMatch(new RegExp(`/${v.id}\\.onnx$`))
        expect(v.files.config.path).toMatch(new RegExp(`/${v.id}\\.onnx\\.json$`))
        expect(v.files.card.path).toMatch(/\/MODEL_CARD$/)
      } else {
        expect(v.files.style?.path).toMatch(/^voices\/.*\.bin$/)
      }
    }
    for (const shared of Object.values(KOKORO_FILES)) {
      expect(shared.shared).toBe('kokoro-82m')
      expect(shared.bytes).toBeGreaterThan(0)
      expect(shared.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
  })

  it('counts the engine’s files as node_modules has them', () => {
    const size = (path: string) =>
      statSync(fileURLToPath(new URL(`../../../../node_modules/${path}`, import.meta.url))).size
    expect(ENGINE_BYTES).toBe(
      size('onnxruntime-web/dist/ort-wasm-simd-threaded.wasm') +
        size('@diffusionstudio/piper-wasm/build/piper_phonemize.wasm') +
        size('@diffusionstudio/piper-wasm/build/piper_phonemize.data'),
    )
  })
})

describe('the engine’s software', () => {
  it('names the versions node_modules has', () => {
    const version = (name: string) =>
      (
        JSON.parse(
          readFileSync(
            fileURLToPath(new URL(`../../../../node_modules/${name}/package.json`, import.meta.url)),
            'utf8',
          ),
        ) as { version: string }
      ).version
    const byName = Object.fromEntries(ENGINE_SOFTWARE.map((s) => [s.name, s.version]))
    expect(byName['piper-wasm']).toBe(version('@diffusionstudio/piper-wasm'))
    expect(byName['onnxruntime-web']).toBe(version('onnxruntime-web'))
  })

  it('links to no removed repository', () => {
    const links = ENGINE_SOFTWARE.flatMap((s) => [s.licence.url, s.source])
    expect(links.filter((link) => /github\.com\/microsoft\/onnxruntime/i.test(link))).toEqual([])
  })
})

describe('folioVoicesFor', () => {
  it('puts the book’s region first, else the reader’s, else catalogue order, with Piper before Kokoro in each group', () => {
    const british = ['en_GB-cori-medium', 'en_GB-alba-medium', 'en_GB-kokoro-emma', 'en_GB-kokoro-george']
    const american = ['en_US-ljspeech-medium', 'en_US-mike-medium', 'en_US-kokoro-heart', 'en_US-kokoro-michael']
    const allPiperThenKokoro = [
      'en_GB-cori-medium',
      'en_GB-alba-medium',
      'en_US-ljspeech-medium',
      'en_US-mike-medium',
      'en_US-kokoro-heart',
      'en_US-kokoro-michael',
      'en_GB-kokoro-emma',
      'en_GB-kokoro-george',
    ]
    expect(ids('en-GB', 'en-US')).toEqual([...british, ...american])
    expect(ids('en-US', 'en-GB')).toEqual([...american, ...british])
    expect(ids('en', 'en-GB')).toEqual([...british, ...american])
    expect(ids('en', 'en-US')).toEqual([...american, ...british])
    expect(ids('en', 'de-AT')).toEqual(allPiperThenKokoro)
    expect(ids('en_US')).toEqual([...american, ...british])
  })

  it('lists a language’s second voice after its first', () => {
    expect(ids('de')).toEqual(['de_DE-thorsten-medium', 'de_DE-kerstin-medium'])
    expect(ids('nl-NL')).toEqual(['nl_NL-pim-medium', 'nl_NL-ronnie-medium'])
    expect(ids('pt-BR')).toEqual(['pt_BR-cadu-medium', 'pt_BR-jeff-medium'])
  })

  it('keeps each language’s first voice, so no reader’s default moves', () => {
    const firstBefore = [
      'en_GB-cori-medium',
      'en_US-ljspeech-medium',
      'de_DE-thorsten-medium',
      'fr_FR-siwis-medium',
      'es_ES-davefx-medium',
      'it_IT-serena-medium',
      'pt_BR-cadu-medium',
      'nl_NL-pim-medium',
      'pl_PL-darkman-medium',
      'ru_RU-denis-medium',
      'uk_UA-ukrainian_tts-medium',
      'sv_SE-nst-medium',
      'no_NO-nvcc-medium',
      'fi_FI-harri-medium',
      'hu_HU-imre-medium',
      'ro_RO-mihai-medium',
      'bg_BG-dimitar-medium',
      'el_GR-rapunzelina-medium',
      'ne_NP-chitwan-medium',
      'kk_KZ-issai-high',
    ]
    for (const id of firstBefore) {
      const lang = folioVoice(id)?.lang ?? ''
      expect(ids(lang)[0], lang).toBe(id)
      expect(ids(lang.split('-')[0] ?? '', lang)[0], `${lang} by the reader’s locale`).toBe(id)
    }
    expect(ids('en')[0]).toBe('en_GB-cori-medium')
  })

  it('serves a whole language from another region', () => {
    expect(ids('pt-PT')).toEqual(['pt_BR-cadu-medium', 'pt_BR-jeff-medium'])
    expect(ids('es-MX')).toEqual(['es_ES-davefx-medium'])
  })

  it('reads Norwegian Bokmål and Nynorsk with the Norwegian voice', () => {
    expect(ids('nb')).toEqual(['no_NO-nvcc-medium'])
    expect(ids('nn-NO')).toEqual(['no_NO-nvcc-medium'])
    expect(ids('no')).toEqual(['no_NO-nvcc-medium'])
  })

  it('has none for a language without a commercially licensed voice', () => {
    expect(ids('tr')).toEqual([])
    expect(ids('ja-JP')).toEqual([])
    expect(ids('zh-CN')).toEqual([])
    expect(ids('')).toEqual([])
  })
})

describe('voiceUrl', () => {
  it('names each file by id, hash and kind', () => {
    const cori = folioVoice('en_GB-cori-medium')
    if (!cori) throw new Error('Cori is in the catalogue')
    expect(voiceUrl(cori.files.onnx, cori.id)).toBe('/voices/en_GB-cori-medium.2e0a55e140de.onnx')
    expect(voiceUrl(cori.files.config, cori.id)).toBe('/voices/en_GB-cori-medium.f89b01c5e483.json')
    expect(voiceUrl(cori.files.card, cori.id)).toBe('/voices/en_GB-cori-medium.b1cdf93d1b05.md')
    expect(voiceFileName(cori.files.onnx, cori.id)).toBe('en_GB-cori-medium.2e0a55e140de.onnx')
    expect(voiceFiles(cori).map((f) => f.url)).toHaveLength(3)
    expect(folioVoice('nope')).toBeNull()
  })

  it('gives shared Kokoro files one URL regardless of voice id, and handles .bin and .json', () => {
    const style = { path: 'voices/af_heart.bin', bytes: 522_240, sha256: 'a'.repeat(64) }
    const sample: FolioVoice = {
      id: 'en_US-kokoro-heart',
      engine: 'kokoro',
      name: 'Heart',
      lang: 'en-US',
      gender: 'female',
      licence: 'Apache-2.0',
      base: null,
      dataset: { name: 'Kokoro-82M by hexgrad', url: 'https://huggingface.co/hexgrad/Kokoro-82M', by: null },
      files: { ...KOKORO_FILES, style },
      bytes: KOKORO_FILES.onnx.bytes + KOKORO_FILES.config.bytes + KOKORO_FILES.card.bytes + style.bytes,
    }
    expect(voiceUrl(KOKORO_FILES.onnx, 'en_US-kokoro-heart')).toBe(voiceUrl(KOKORO_FILES.onnx, 'en_GB-kokoro-george'))
    expect(voiceUrl(KOKORO_FILES.onnx, sample.id)).toBe(
      `/voices/kokoro-82m.${KOKORO_FILES.onnx.sha256.slice(0, 12)}.onnx`,
    )
    expect(voiceUrl(KOKORO_FILES.config, sample.id)).toBe(
      `/voices/kokoro-82m.${KOKORO_FILES.config.sha256.slice(0, 12)}.json`,
    )
    expect(voiceUrl(KOKORO_FILES.card, sample.id)).toBe(
      `/voices/kokoro-82m.${KOKORO_FILES.card.sha256.slice(0, 12)}.md`,
    )
    expect(voiceUrl(style, sample.id)).toBe(`/voices/en_US-kokoro-heart.${'a'.repeat(12)}.bin`)
    expect(filesOfVoice(sample)).toHaveLength(4)
  })
})
