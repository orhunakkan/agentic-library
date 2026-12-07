import {
  type CollectionState,
  type Entry,
  itemsUnder,
  type NoExtra,
  OptimisticCollection,
} from '~/client/lib/optimistic-collection'
import type { ShelfView, ShelvesState } from '~/shared/shelves/contract'
import type { SmartRules } from '~/shared/shelves/smart-rules'
import { sortShelves, withBook } from './shelf-list'
import type { ShelfProblem, ShelfResult } from './shelves-client'

export type ShelfItem = Entry<ShelfView>

export type ShelvesStatus = 'loading' | 'ready' | 'unavailable'

/** How the reader's shelves show where they are: a list that can't be shown, signed out included, is unavailable. */
export const statusOf = (state: CollectionState): ShelvesStatus =>
  state === 'loading' || state === 'ready' ? state : 'unavailable'

/** A manual shelf with a book on it, or a smart shelf with its rules. */
export interface NewShelf {
  name: string
  book?: string
  rules?: SmartRules
}

/** A change to one shelf: a new name, a book put on or taken off it, or a smart shelf's new rules. */
export type ShelfChange = { name: string } | { book: string; on: boolean } | { rules: SmartRules }

export interface ShelfRequests {
  createShelf(name: string, book?: string): Promise<ShelfResult<ShelfView>>
  createSmartShelf(name: string, rules: SmartRules): Promise<ShelfResult<ShelfView>>
  setShelfRules(id: string, rules: SmartRules): Promise<ShelfResult<ShelfView>>
  renameShelf(id: string, name: string): Promise<ShelfResult<ShelfView>>
  deleteShelf(id: string): Promise<ShelfResult<true>>
  setShelfBook(id: string, book: string, on: boolean): Promise<ShelfResult<ShelfView>>
}

export interface ShelfDeps extends ShelfRequests {
  load: () => Promise<ShelvesState>
  /** Called once the server has kept a change, so pages that show the shelves load them again. */
  changed: () => void
}

type Refused = (problem: ShelfProblem) => void

/** Sends one change to a shelf by the request that makes it. */
function sender(deps: ShelfRequests) {
  return (id: string, change: ShelfChange): Promise<ShelfResult<ShelfView>> => {
    if ('name' in change) return deps.renameShelf(id, change.name)
    if ('rules' in change) return deps.setShelfRules(id, change.rules)
    return deps.setShelfBook(id, change.book, change.on)
  }
}

/**
 * The reader's shelves, sorted by name. A new shelf, a rename and a ticked book show at once; a delete waits for
 * the server, which asks first. Each change answers with the problem that stopped it, or null.
 */
export class ShelfStore extends OptimisticCollection<ShelfView, NewShelf, ShelfProblem, NoExtra, ShelfChange> {
  constructor(deps: ShelfDeps, initial?: readonly ShelfView[]) {
    const kept = <T>(result: ShelfResult<T>): ShelfResult<T> => {
      if (result.ok) deps.changed()
      return result
    }
    const send = sender(deps)
    super(
      {
        load: () => itemsUnder('shelves', deps.load()),
        create: async ({ name, book, rules }) =>
          kept(await (rules ? deps.createSmartShelf(name, rules) : deps.createShelf(name, book))),
        update: async (id, change) => kept(await send(id, change)),
        apply: (shelf, change) => {
          if ('name' in change) return { ...shelf, name: change.name }
          if ('rules' in change) return { ...shelf, rules: change.rules }
          return withBook(shelf, change.book, change.on)
        },
        remove: async (id) => {
          const result = await deps.deleteShelf(id)
          if (result.ok || result.problem === 'not_found') deps.changed()
          return result
        },
        confirmRemoves: true,
        draft: ({ name, book, rules }, key) => ({ id: key, name, books: book ? [book] : [], rules: rules ?? null }),
        refused: () => {},
        order: sortShelves,
      },
      initial ? 'ready' : 'loading',
    )
    if (initial) this.loaded([...initial])
  }

  /** What became of a change: the problem it was refused for, or null when kept; one never sent was not found. */
  private async outcome(send: (refused: Refused) => Promise<boolean>): Promise<ShelfProblem | null> {
    const said: { problem?: ShelfProblem } = {}
    const kept = await send((problem) => {
      said.problem = problem
    })
    return said.problem ?? (kept ? null : 'not_found')
  }

  create = (name: string, book: string): Promise<ShelfProblem | null> =>
    this.outcome(async (refused) => (await this.add({ name, book }, refused).saved) !== null)

  toggle = (key: string, book: string, on: boolean): Promise<ShelfProblem | null> =>
    this.outcome((refused) => this.update(key, { book, on }, refused))

  /** Makes a smart shelf, shown at once; answers its id once the server keeps it, or why it was refused. */
  createSmart = async (name: string, rules: SmartRules): Promise<{ id: string } | { problem: ShelfProblem }> => {
    let id: string | null = null
    const problem = await this.outcome(async (refused) => {
      id = await this.add({ name, rules }, refused).saved
      return id !== null
    })
    return problem === null && id !== null ? { id } : { problem: problem ?? 'failed' }
  }

  setRules = (key: string, rules: SmartRules): Promise<ShelfProblem | null> =>
    this.outcome((refused) => this.update(key, { rules }, refused))

  rename = (key: string, name: string): Promise<ShelfProblem | null> =>
    this.outcome((refused) => this.update(key, { name }, refused))

  /** Deletes the shelf once the server has; one already gone counts as deleted. */
  removeShelf = async (key: string): Promise<ShelfProblem | null> => {
    const problem = await this.outcome(async (refused) => {
      await this.remove(key, refused)
      return true
    })
    return problem === 'not_found' ? null : problem
  }
}
