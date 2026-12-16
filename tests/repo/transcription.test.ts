import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

/** Keeps the compose file's transcription profile as Folio and its README expect it. */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

describe('the compose file’s transcription profile', () => {
  const compose: unknown = parse(readFileSync('selfhost/compose.yaml', 'utf8'))
  const services = isRecord(compose) && isRecord(compose.services) ? compose.services : {}
  const whisper = isRecord(services.whisper) ? services.whisper : {}
  const command = Array.isArray(whisper.command) ? whisper.command.map(String) : []

  it('runs whisper.cpp only in the profile, pinned, with no port published', () => {
    expect(whisper.profiles).toEqual(['transcription'])
    expect(String(whisper.image)).toMatch(/^ghcr\.io\/ggml-org\/whisper\.cpp:main@sha256:[0-9a-f]{64}$/)
    expect(whisper.ports).toBeUndefined()
    expect(whisper.network_mode).toBeUndefined()
  })

  it('downloads a pinned model, checks it at each start, and serves OpenAI’s path on the port the README gives', () => {
    expect(command).toHaveLength(1)
    const [script = ''] = command
    expect(script).toMatch(/\/resolve\/[0-9a-f]{40}\/ggml-base\.bin/)
    expect(script).toMatch(/sha256=[0-9a-f]{64};/)
    expect(script.indexOf('sha256sum -c')).toBeGreaterThan(script.indexOf('mv '))
    expect(script).toContain('--inference-path /v1/audio/transcriptions')
    expect(script).toContain('--port 8080')
    /** A lone $ would be replaced by compose, before the shell sees it. */
    expect(script.replaceAll('$$', '')).not.toContain('$')
  })

  it('passes both settings on to Folio, set only in .env', () => {
    const folio = isRecord(services.folio) ? services.folio : {}
    const environment = isRecord(folio.environment) ? folio.environment : {}
    expect(environment).toMatchObject({ TRANSCRIPTION_URL: null, TRANSCRIPTION_MODEL: null })
  })
})
