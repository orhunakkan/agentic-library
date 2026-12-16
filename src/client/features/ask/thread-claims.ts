/**
 * One keeper at a time per conversation. The reader of a paired ebook may be open behind the player, and both ask in
 * the ebook's conversation, so the player claims it while it is asking: the reader's hook sends what it has and stops,
 * and opens the conversation again afterwards, with what was asked meanwhile.
 */
export interface ThreadHolder {
  /** Stops any answer on its way and hands the conversation over; settles once nothing more will be written. */
  letGo: () => Promise<void>
  /** Opens the conversation again as it is kept now. */
  takeBack: () => void
}

const holders = new Map<string, Set<ThreadHolder>>()
/** How many claims stand on each book's conversation. */
const claims = new Map<string, number>()
/** The last saves of holders that have gone, by book. */
const leaving = new Map<string, Set<Promise<unknown>>>()

/** The set kept for a book, made when there is none. */
function setFor<T>(sets: Map<string, Set<T>>, book: string): Set<T> {
  const set = sets.get(book) ?? new Set<T>()
  sets.set(book, set)
  return set
}

/**
 * Says who has `book`'s conversation open. Answers how to leave, told of the last save still on its way, which
 * whoever opens the conversation next waits for.
 */
export function holdThread(book: string, holder: ThreadHolder): (saving: Promise<unknown>) => void {
  setFor(holders, book).add(holder)
  return (saving) => {
    holders.get(book)?.delete(holder)
    const saves = setFor(leaving, book)
    const settled: Promise<unknown> = saving.catch(() => {}).then(() => saves.delete(settled))
    saves.add(settled)
  }
}

/** Takes `book`'s conversation from whoever has it open, once they have let go. Answers how to give it back. */
export async function claimThread(book: string): Promise<() => Promise<void>> {
  claims.set(book, (claims.get(book) ?? 0) + 1)
  await Promise.all([...(holders.get(book) ?? [])].map((holder) => holder.letGo()))
  let released = false
  return async () => {
    if (released) return
    released = true
    /** The claimant's own hook goes in the same moment, so what it is still saving is known only after it. */
    await Promise.resolve()
    await Promise.all(leaving.get(book) ?? [])
    const left = (claims.get(book) ?? 1) - 1
    if (left > 0) {
      claims.set(book, left)
      return
    }
    claims.delete(book)
    for (const holder of holders.get(book) ?? []) holder.takeBack()
  }
}
