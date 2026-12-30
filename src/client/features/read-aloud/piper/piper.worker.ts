/// <reference lib="webworker" />
import createPiperPhonemize from '@diffusionstudio/piper-wasm/build/piper_phonemize.js'
import * as ort from 'onnxruntime-web/wasm'
import { isObject } from '~/shared/lib/json-shape'
import { VOICES_CACHE } from '~/shared/read-aloud/folio-voices'
import { kokoroIds, kokoroParts, kokoroPhonemes, readStyleTable, readTokenizerVocab, styleRow } from './kokoro'
import { type PiperPhonemeConfig, phonemeIds, sentences, splitPhonemes, textPhonemes } from './phonemes'
import type { FromWorker, ToWorker, WorkerErrorCode, WorkerVoice } from './protocol'
import { normalise, wav } from './wav'

declare const self: DedicatedWorkerGlobalScope

const KOKORO_SAMPLE_RATE = 24_000
const KOKORO_STYLE_DIM = 256

interface VoiceConfig extends PiperPhonemeConfig {
  audio: { sample_rate: number }
  espeak: { voice: string }
  inference?: { noise_scale?: number; length_scale?: number; noise_w?: number }
  num_speakers?: number
  default_speaker_id?: number
}

type Loaded =
  | {
      engine: 'piper'
      id: string
      modelUrl: string
      session: ort.InferenceSession
      config: VoiceConfig
      phonemize: ((text: string) => string) | null
    }
  | {
      engine: 'kokoro'
      id: string
      modelUrl: string
      session: ort.InferenceSession
      vocab: Record<string, number>
      style: Float32Array
      accent: 'us' | 'gb'
      phonemize: (text: string) => string
    }

class LoadError extends Error {
  constructor(readonly code: WorkerErrorCode) {
    super(code)
  }
}

const post = (message: FromWorker, transfer: Transferable[] = []) => self.postMessage(message, transfer)

async function kept(url: string): Promise<Response | undefined> {
  try {
    return (await (await caches.open(VOICES_CACHE)).match(url)) ?? undefined
  } catch {
    return undefined
  }
}

async function engineBytes(url: string): Promise<ArrayBuffer> {
  const response = (await kept(url)) ?? (await fetch(url))
  if (!response.ok) throw new LoadError('local_failed')
  return response.arrayBuffer()
}

let phonemizer: Promise<{ callMain: (args: string[]) => number; out: { line: string } }> | null = null

function startPhonemizer(engine: { piperWasm: string; piperData: string }) {
  phonemizer ??= (async () => {
    const [wasmBinary, data] = await Promise.all([engineBytes(engine.piperWasm), engineBytes(engine.piperData)])
    const out = { line: '' }
    const module = await createPiperPhonemize({
      print: (line) => {
        out.line = line
      },
      printErr: () => {},
      wasmBinary,
      getPreloadedPackage: () => data,
      locateFile: (path) => path,
    })
    return { callMain: module.callMain, out }
  })()
  phonemizer.catch(() => {
    phonemizer = null
  })
  return phonemizer
}

async function espeakPhonemizer(
  engine: { piperWasm: string; piperData: string },
  espeakVoice: string,
): Promise<(text: string) => string> {
  const loadedPhonemizer = await startPhonemizer(engine)
  return (text) => {
    loadedPhonemizer.out.line = ''
    loadedPhonemizer.callMain([
      '-l',
      espeakVoice,
      '--input',
      JSON.stringify([{ text }]),
      '--espeak_data',
      '/espeak-ng-data',
    ])
    const answer: unknown = JSON.parse(loadedPhonemizer.out.line || '{"phonemes":[]}')
    const phonemes = isObject(answer) && Array.isArray(answer.phonemes) ? answer.phonemes : []
    return phonemes.filter((p): p is string => typeof p === 'string').join('')
  }
}

async function createSession(model: Response, ortWasm: string): Promise<ort.InferenceSession> {
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.wasm.wasmBinary = await engineBytes(ortWasm)
  return ort.InferenceSession.create(new Uint8Array(await model.arrayBuffer()))
}

const releaseSession = (session: ort.InferenceSession) => {
  void session.release().catch(() => {})
}

let loaded: Promise<Loaded> | null = null
let activeVoice: Loaded | null = null
let activeSynth: Promise<void> = Promise.resolve()

type EngineFiles = Extract<ToWorker, { type: 'load' }>['engine']

/** The code reported to the page for a load error: its own, or 'local_failed'. */
const workerErrorCode = (error: unknown): WorkerErrorCode => (error instanceof LoadError ? error.code : 'local_failed')

/** Any failure to load as the code the page is told: its own, or 'local_failed'. */
const loadFailure = (error: unknown) => (error instanceof LoadError ? error : new LoadError('local_failed'))

/** Makes `next` the voice that speaks. */
function activate(next: Loaded): Loaded {
  activeVoice = next
  return next
}

/**
 * Builds a voice with a fresh inference session, releasing the new session if anything fails and releasing `prev`'s
 * session only once the new voice is ready to activate.
 */
async function replaceSession(
  prev: Loaded | null,
  build: (track: (session: ort.InferenceSession) => ort.InferenceSession) => Promise<Loaded>,
): Promise<Loaded> {
  const created: { session: ort.InferenceSession | null } = { session: null }
  try {
    const next = await build((session) => {
      created.session = session
      return session
    })
    if (prev) releaseSession(prev.session)
    return activate(next)
  } catch (error) {
    if (created.session) releaseSession(created.session)
    throw loadFailure(error)
  }
}

type KokoroVoice = Extract<WorkerVoice, { engine: 'kokoro' }>
type LoadedKokoro = Extract<Loaded, { engine: 'kokoro' }>

async function reuseKokoroSession(
  reuse: LoadedKokoro,
  voice: KokoroVoice,
  engine: EngineFiles,
  accent: 'us' | 'gb',
): Promise<Loaded> {
  const styleResponse = await kept(voice.style)
  if (!styleResponse) throw new LoadError('local_missing')
  try {
    const [styleBuffer, phonemize] = await Promise.all([
      styleResponse.arrayBuffer(),
      espeakPhonemizer(engine, voice.espeak),
    ])
    const style = readStyleTable(styleBuffer)
    if (!style) throw new LoadError('local_failed')
    return activate({ ...reuse, id: voice.id, style, accent, phonemize })
  } catch (error) {
    throw loadFailure(error)
  }
}

/** A Kokoro voice. One with the same model as the voice before goes on with its session, so only its style is read. */
async function loadKokoro(voice: KokoroVoice, engine: EngineFiles, prev: Loaded | null): Promise<Loaded> {
  const accent = voice.espeak === 'en-us' ? 'us' : 'gb'
  if (prev?.engine === 'kokoro' && prev.modelUrl === voice.model) {
    return reuseKokoroSession(prev, voice, engine, accent)
  }
  const [model, tokenizerResponse, styleResponse] = await Promise.all([
    kept(voice.model),
    kept(voice.tokenizer),
    kept(voice.style),
  ])
  if (!model || !tokenizerResponse || !styleResponse) throw new LoadError('local_missing')
  return replaceSession(prev, async (track) => {
    const [vocabRaw, styleBuffer, session, phonemize] = await Promise.all([
      tokenizerResponse.json() as Promise<unknown>,
      styleResponse.arrayBuffer(),
      createSession(model, engine.ortWasm).then(track),
      espeakPhonemizer(engine, voice.espeak),
    ])
    const vocab = readTokenizerVocab(vocabRaw)
    const style = readStyleTable(styleBuffer)
    if (!vocab || !style) throw new LoadError('local_failed')
    return { engine: 'kokoro', id: voice.id, modelUrl: voice.model, session, vocab, style, accent, phonemize }
  })
}

async function loadPiper(
  voice: Extract<WorkerVoice, { engine: 'piper' }>,
  engine: EngineFiles,
  prev: Loaded | null,
): Promise<Loaded> {
  const [model, configResponse] = await Promise.all([kept(voice.model), kept(voice.config)])
  if (!model || !configResponse) throw new LoadError('local_missing')
  return replaceSession(prev, async (track) => {
    const config = (await configResponse.json()) as VoiceConfig
    const session = track(await createSession(model, engine.ortWasm))
    const phonemize = config.phoneme_type !== 'text' ? await espeakPhonemizer(engine, config.espeak.voice) : null
    return { engine: 'piper', id: voice.id, modelUrl: voice.model, session, config, phonemize }
  })
}

/** Loads `voice` once the voice asked for before it has loaded or failed, and the sentence being made is done. */
async function load(voice: WorkerVoice, engine: EngineFiles, previous: Promise<Loaded> | null): Promise<Loaded> {
  if (previous) await previous.catch(() => null)
  await activeSynth
  return voice.engine === 'kokoro' ? loadKokoro(voice, engine, activeVoice) : loadPiper(voice, engine, activeVoice)
}

const quiet = (rate: number) => new Float32Array(Math.round(rate / 10))

function concatPcm(parts: Float32Array[], sampleRate: number): Float32Array {
  if (parts.length === 0) return quiet(sampleRate)
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

async function synthPiper(voice: Extract<Loaded, { engine: 'piper' }>, text: string): Promise<Float32Array> {
  const { config } = voice
  const phonemes = voice.phonemize ? splitPhonemes(voice.phonemize(text), config) : textPhonemes(text)
  const groups = voice.phonemize ? sentences(phonemes) : [phonemes]
  const inference = config.inference ?? {}
  const scales = new Float32Array([
    inference.noise_scale ?? 0.667,
    inference.length_scale ?? 1,
    inference.noise_w ?? 0.8,
  ])
  const parts: Float32Array[] = []
  for (const group of groups) {
    const ids = phonemeIds(group, config)
    const feeds: Record<string, ort.Tensor> = {
      input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      input_lengths: new ort.Tensor('int64', BigInt64Array.from([BigInt(ids.length)]), [1]),
      scales: new ort.Tensor('float32', scales, [3]),
    }
    if ((config.num_speakers ?? 1) > 1)
      feeds.sid = new ort.Tensor('int64', BigInt64Array.from([BigInt(config.default_speaker_id ?? 0)]), [1])
    const result = await voice.session.run(feeds)
    const output = result.output
    if (output?.data instanceof Float32Array) parts.push(normalise(output.data))
  }
  return concatPcm(parts, config.audio.sample_rate)
}

async function synthKokoro(voice: Extract<Loaded, { engine: 'kokoro' }>, text: string): Promise<Float32Array> {
  const cleaned = kokoroPhonemes(voice.phonemize(text), voice.accent)
  const chunks = kokoroParts(cleaned)
  const speed = new ort.Tensor('float32', new Float32Array([1]), [1])
  const parts: Float32Array[] = []
  for (const chunk of chunks) {
    const ids = kokoroIds(chunk, voice.vocab)
    if (ids.length <= 2) continue
    const feeds: Record<string, ort.Tensor> = {
      input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
      style: new ort.Tensor('float32', styleRow(voice.style, ids.length - 2), [1, KOKORO_STYLE_DIM]),
      speed,
    }
    const result = await voice.session.run(feeds)
    const waveform = result.waveform
    if (waveform?.data instanceof Float32Array) parts.push(waveform.data)
  }
  return concatPcm(parts, KOKORO_SAMPLE_RATE)
}

const sampleRateOf = (voice: Loaded): number =>
  voice.engine === 'kokoro' ? KOKORO_SAMPLE_RATE : voice.config.audio.sample_rate

async function synth(voice: Loaded, text: string): Promise<Float32Array> {
  return voice.engine === 'kokoro' ? synthKokoro(voice, text) : synthPiper(voice, text)
}

const queue: { id: string; text: string }[] = []
let running = false

async function resolveLoadedVoice(): Promise<{ ok: true; voice: Loaded } | { ok: false; code: WorkerErrorCode }> {
  try {
    if (!loaded) return { ok: false, code: 'local_failed' }
    return { ok: true, voice: await loaded }
  } catch (error) {
    return { ok: false, code: workerErrorCode(error) }
  }
}

async function runSynthJob(job: { id: string; text: string }) {
  const resolved = await resolveLoadedVoice()
  if (!resolved.ok) {
    post({ type: 'error', id: job.id, code: resolved.code })
    return
  }
  const { voice } = resolved
  const { promise, resolve } = Promise.withResolvers<void>()
  activeSynth = promise
  try {
    const started = performance.now()
    const pcm = await synth(voice, job.text)
    const bytes = wav(pcm, sampleRateOf(voice))
    post({ type: 'audio', id: job.id, wav: bytes.buffer, ms: Math.round(performance.now() - started) }, [bytes.buffer])
  } catch {
    post({ type: 'error', id: job.id, code: 'synth_failed' })
  } finally {
    resolve()
  }
}

async function pump() {
  if (running) return
  running = true
  while (queue.length > 0) {
    const job = queue.shift()
    if (job) await runSynthJob(job)
  }
  running = false
}

self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data
  switch (message.type) {
    case 'load': {
      const previous = loaded
      const mine = load(message.voice, message.engine, previous)
      loaded = mine
      mine.then(
        (voice) => loaded === mine && post({ type: 'ready', voice: voice.id }),
        (error: unknown) => loaded === mine && post({ type: 'error', code: workerErrorCode(error) }),
      )
      return
    }
    case 'synth':
      queue.push({ id: message.id, text: message.text })
      void pump()
      return
    case 'cancel': {
      const drop = new Set(message.ids)
      queue.splice(0, queue.length, ...queue.filter((job) => !drop.has(job.id)))
      return
    }
  }
}
