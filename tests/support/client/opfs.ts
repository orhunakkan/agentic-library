/**
 * An in-memory Origin Private File System, for code that keeps files in `navigator.storage.getDirectory()`: folders,
 * files, `createWritable` with `keepExistingData` and `seek`, `getFile`, `removeEntry({ recursive: true })`, and a
 * quota that throws `QuotaExceededError`. As in the browser, a writable writes to a copy of the file that replaces it
 * only on `close()`, so an aborted or broken write leaves the file as it was.
 */

const notFound = (name: string) => new DOMException(`${name} not found`, 'NotFoundError')

function bytesOf(chunk: unknown): Uint8Array {
  if (chunk instanceof Uint8Array) return chunk
  if (chunk instanceof ArrayBuffer) return new Uint8Array(chunk)
  if (typeof chunk === 'string') return new TextEncoder().encode(chunk)
  throw new TypeError('The fake writes only bytes and text')
}

/** The bytes a writable has so far, before `close()` puts them in the file. */
interface Swap {
  data: Uint8Array<ArrayBuffer>
  position: number
}

export class FakeFileHandle {
  readonly kind = 'file'
  data: Uint8Array<ArrayBuffer> = new Uint8Array(0)
  lastModified = 0

  constructor(
    readonly name: string,
    private readonly opfs: FakeOpfs,
  ) {}

  async getFile(): Promise<File> {
    return new File([this.data.slice()], this.name, { lastModified: this.lastModified })
  }

  async createWritable(options: { keepExistingData?: boolean } = {}): Promise<FakeWritable> {
    return new FakeWritable(this, this.opfs, options.keepExistingData ? this.data.slice() : new Uint8Array(0))
  }
}

/** A real `WritableStream`, so `response.body.pipeTo(writable)` works, with the file stream's `seek` and `write`. */
export class FakeWritable extends WritableStream<unknown> {
  private readonly swap: Swap

  constructor(handle: FakeFileHandle, opfs: FakeOpfs, start: Uint8Array<ArrayBuffer>) {
    const swap: Swap = { data: start, position: 0 }
    super({
      write: (chunk) => {
        const bytes = bytesOf(chunk)
        const end = swap.position + bytes.length
        const grown = Math.max(end, swap.data.length)
        if (opfs.usage() - swap.data.length + grown > opfs.quota)
          throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
        if (grown > swap.data.length) {
          const next = new Uint8Array(grown)
          next.set(swap.data)
          swap.data = next
        }
        swap.data.set(bytes, swap.position)
        swap.position = end
        opfs.writes++
      },
      close: () => {
        opfs.open.delete(swap)
        handle.data = swap.data
        handle.lastModified = opfs.now()
      },
      abort: () => {
        opfs.open.delete(swap)
      },
    })
    this.swap = swap
    opfs.open.add(swap)
  }

  /** As in browsers, a seek past the end is allowed, and the next write fills the gap with zeros. */
  async seek(position: number): Promise<void> {
    this.swap.position = position
  }

  async write(data: unknown): Promise<void> {
    const writer = this.getWriter()
    try {
      await writer.write(data)
    } finally {
      writer.releaseLock()
    }
  }
}

export class FakeDirectory {
  readonly kind = 'directory'
  readonly children = new Map<string, FakeDirectory | FakeFileHandle>()

  constructor(
    readonly name: string,
    private readonly opfs: FakeOpfs,
  ) {}

  async getDirectoryHandle(name: string, options: { create?: boolean } = {}): Promise<FakeDirectory> {
    const found = this.children.get(name)
    if (found instanceof FakeDirectory) return found
    if (found) throw new DOMException(`${name} is a file`, 'TypeMismatchError')
    if (!options.create) throw notFound(name)
    const folder = new FakeDirectory(name, this.opfs)
    this.children.set(name, folder)
    return folder
  }

  async getFileHandle(name: string, options: { create?: boolean } = {}): Promise<FakeFileHandle> {
    const found = this.children.get(name)
    if (found instanceof FakeFileHandle) return found
    if (found) throw new DOMException(`${name} is a folder`, 'TypeMismatchError')
    if (!options.create) throw notFound(name)
    const file = new FakeFileHandle(name, this.opfs)
    file.lastModified = this.opfs.now()
    this.children.set(name, file)
    return file
  }

  async removeEntry(name: string, options: { recursive?: boolean } = {}): Promise<void> {
    const found = this.children.get(name)
    if (!found) throw notFound(name)
    if (found instanceof FakeDirectory && found.children.size > 0 && !options.recursive)
      throw new DOMException(`${name} is not empty`, 'InvalidModificationError')
    this.children.delete(name)
  }

  async *entries(): AsyncGenerator<[string, FakeDirectory | FakeFileHandle]> {
    yield* [...this.children.entries()]
  }

  async *keys(): AsyncGenerator<string> {
    yield* [...this.children.keys()]
  }

  [Symbol.asyncIterator]() {
    return this.entries()
  }
}

export class FakeOpfs {
  /** The most bytes the files, and the writables still open, may hold together. */
  quota = Number.POSITIVE_INFINITY
  /** How many chunks were written, across every file. */
  writes = 0
  now: () => number = () => 0
  readonly open = new Set<Swap>()
  readonly root = new FakeDirectory('', this)

  /** The bytes every file and every open writable holds. */
  usage(): number {
    let total = 0
    for (const swap of this.open) total += swap.data.length
    const walk = (folder: FakeDirectory) => {
      for (const child of folder.children.values())
        if (child instanceof FakeDirectory) walk(child)
        else total += child.data.length
    }
    walk(this.root)
    return total
  }

  /** Every file's path from the root, as `folder/file`, with its size, sorted. */
  files(): Record<string, number> {
    const found: Record<string, number> = {}
    const walk = (folder: FakeDirectory, prefix: string) => {
      for (const [name, child] of folder.children)
        if (child instanceof FakeDirectory) walk(child, `${prefix}${name}/`)
        else found[`${prefix}${name}`] = child.data.length
    }
    walk(this.root, '')
    return Object.fromEntries(Object.entries(found).sort(([a], [b]) => a.localeCompare(b)))
  }

  /** Every folder's path from the root. */
  folders(): string[] {
    const found: string[] = []
    const walk = (folder: FakeDirectory, prefix: string) => {
      for (const [name, child] of folder.children)
        if (child instanceof FakeDirectory) {
          found.push(`${prefix}${name}`)
          walk(child, `${prefix}${name}/`)
        }
    }
    walk(this.root, '')
    return found.sort()
  }

  /** Writes `bytes` to the file at `path`, making its folders, as a finished download would leave it. */
  async put(path: string, bytes: Uint8Array | string): Promise<void> {
    const parts = path.split('/')
    const name = parts.pop() as string
    let folder = this.root
    for (const part of parts) folder = await folder.getDirectoryHandle(part, { create: true })
    const file = await folder.getFileHandle(name, { create: true })
    file.data = bytesOf(bytes).slice()
  }

  get api(): FileSystemDirectoryHandle {
    return this.root as unknown as FileSystemDirectoryHandle
  }
}
