import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openPdf } from '~/client/features/import/pdf-open'
import handbookUrl from '../../../../fixtures/imports/pdf-handbook.pdf?url'

/**
 * Methods Chrome 138 lacks: the last Chrome for Android 8 and 9, which the Android app still runs on. pdf.js uses them,
 * on the page and in its worker.
 */
const NEWER_METHODS = [
  'Uint8Array.prototype.toHex',
  'Uint8Array.prototype.toBase64',
  'Uint8Array.fromBase64',
  'Map.prototype.getOrInsert',
  'Map.prototype.getOrInsertComputed',
  'WeakMap.prototype.getOrInsert',
  'WeakMap.prototype.getOrInsertComputed',
  'Math.sumPrecise',
]

const ownerOf = (method: string): object =>
  method
    .split('.')
    .slice(0, -1)
    .reduce<object>((owner, name) => Reflect.get(owner, name), globalThis)
const nameOf = (method: string) => method.split('.').at(-1) ?? ''

const BrowserWorker = globalThis.Worker

/** The browser's worker, started without the newer methods. */
class OlderWorker extends BrowserWorker {
  constructor(url: string | URL, options?: WorkerOptions) {
    const without = `data:text/javascript,${encodeURIComponent(NEWER_METHODS.map((m) => `delete ${m}`).join('\n'))}`
    const code = `import ${JSON.stringify(without)}\nimport ${JSON.stringify(new URL(url, location.href).href)}`
    super(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), options)
  }
}

describe('openPdf in an older browser', () => {
  const taken = new Map<string, PropertyDescriptor>()

  beforeEach(() => {
    vi.stubGlobal('Worker', OlderWorker)
    /** pdf.js draws in animation frames, which a browser holds back on a page behind others, as on a busy CI machine. */
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((draw) => {
      return window.setTimeout(() => draw(performance.now()), 0)
    })
    for (const method of NEWER_METHODS) {
      const descriptor = Object.getOwnPropertyDescriptor(ownerOf(method), nameOf(method))
      if (descriptor) taken.set(method, descriptor)
      Reflect.deleteProperty(ownerOf(method), nameOf(method))
    }
  })

  afterEach(() => {
    for (const [method, descriptor] of taken) Object.defineProperty(ownerOf(method), nameOf(method), descriptor)
    taken.clear()
  })

  it('reads a PDF without the methods that Chrome 138 lacks', async () => {
    const bytes = new Uint8Array(await (await fetch(handbookUrl)).arrayBuffer())
    const book = await openPdf('pdf-handbook.pdf', bytes)
    expect(book.report.pages).toBeGreaterThan(1)
    expect(book.draft.chapters.length).toBeGreaterThan(1)
    book.close()
  })
})
