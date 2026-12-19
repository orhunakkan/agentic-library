import type { FromWorker, ToWorker, WorkerErrorCode, WorkerVoice } from './protocol'

export interface WorkerLike {
  postMessage: (message: ToWorker) => void
  terminate: () => void
  onmessage: ((event: { data: FromWorker }) => void) | null
  onerror: ((event: unknown) => void) | null
}

export interface Made {
  wav: ArrayBuffer
  ms: number
}

export class EngineError extends Error {
  constructor(readonly code: WorkerErrorCode | 'dropped') {
    super(code)
  }
}

export interface Engine {
  load: (voice: WorkerVoice) => Promise<void>
  synth: (id: string, text: string) => Promise<Made>
  drop: (ids: string[]) => void
  terminate: () => void
}

export function createEngine(
  makeWorker: () => WorkerLike,
  engineFiles: Extract<ToWorker, { type: 'load' }>['engine'],
): Engine {
  let worker: WorkerLike | null = null
  let voice: {
    id: string
    ready: Promise<void>
    settle: { resolve: () => void; reject: (e: EngineError) => void }
  } | null = null
  const jobs = new Map<string, { resolve: (made: Made) => void; reject: (error: EngineError) => void }>()

  const failAll = (code: WorkerErrorCode) => {
    for (const job of jobs.values()) job.reject(new EngineError(code))
    jobs.clear()
    voice?.settle.reject(new EngineError(code))
    voice = null
  }

  /** Lets the worker go and fails everything waiting on it; the next load or job starts a new worker. */
  const stopWorker = () => {
    const running = worker
    worker = null
    running?.terminate()
    failAll('local_failed')
  }

  const handleMessage = (message: FromWorker) => {
    switch (message.type) {
      case 'ready':
        if (voice?.id === message.voice) voice.settle.resolve()
        return
      case 'audio':
        jobs.get(message.id)?.resolve({ wav: message.wav, ms: message.ms })
        jobs.delete(message.id)
        return
      case 'error': {
        if (message.id !== undefined) {
          jobs.get(message.id)?.reject(new EngineError(message.code))
          jobs.delete(message.id)
          return
        }
        const failed = voice
        voice = null
        failed?.settle.reject(new EngineError(message.code))
      }
    }
  }

  const ensureWorker = (): WorkerLike => {
    if (worker) return worker
    const started = makeWorker()
    started.onmessage = ({ data }) => {
      if (started === worker) handleMessage(data)
    }
    started.onerror = () => {
      if (started === worker) stopWorker()
    }
    worker = started
    return started
  }

  return {
    load: (next) => {
      if (voice?.id === next.id) return voice.ready
      const { promise: ready, resolve, reject } = Promise.withResolvers<void>()
      ready.catch(() => {})
      voice = { id: next.id, ready, settle: { resolve, reject } }
      ensureWorker().postMessage({ type: 'load', voice: next, engine: engineFiles })
      return ready
    },
    synth: (id, text) =>
      new Promise<Made>((resolve, reject) => {
        jobs.set(id, { resolve, reject })
        ensureWorker().postMessage({ type: 'synth', id, text })
      }),
    drop: (ids) => {
      const mine = ids.filter((id) => jobs.has(id))
      if (mine.length === 0) return
      for (const id of mine) {
        jobs.get(id)?.reject(new EngineError('dropped'))
        jobs.delete(id)
      }
      worker?.postMessage({ type: 'cancel', ids: mine })
    },
    terminate: stopWorker,
  }
}
