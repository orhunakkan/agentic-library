/**
 * One keeper at a time per conversation. The reader of a paired ebook may be open behind the player, and both ask in
 * the ebook's conversation, so the player claims it while it is asking: the reader's hook sends what it has and stops,
 * and opens the conversation again afterwards, with what was asked meanwhile.
 */
export interface ThreadHolder {
  /**
   * Stops any answer on its way and hands the conversation over; settles once nothing more will be written, with the id
   * of the one open when it is kept in the account.
   */
  letGo: () => Promise<string | null>
  /** Stops a last save that was waited for too long, so it can't land on what is kept after it. */
  giveUp: () => void
  /** Opens the conversation again as it is kept now: `id`'s, when the account has it. */
  takeBack: (id: string | null) => void
}

/** A conversation claimed: the id its last holder had open in the account, and how to give it back. */
export interface ThreadClaim {
  id: string | null
  release: () => Promise<void>
}

/**
 * The longest either side waits for the other's last save. One that hangs, as on a train, must not keep Ask from
 * opening, and what it was saving is also a copy in this browser, which the next keeper sends.
 */
export const HAND_OVER_MS = 4_000

const inTime = <T>(saving: Promise<T>, holder: ThreadHolder): Promise<T | null> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => {
      holder.giveUp()
      resolve(null)
    }, HAND_OVER_MS)
    const settle = (value: T | null) => {
      clearTimeout(timer)
      resolve(value)
    }
    saving.then(settle, () => settle(null))
  })

const holders = new Map<string, Set<ThreadHolder>>()
/** How many claims stand on each book's conversation. */
const claims = new Map<string, number>()
/** The last saves of holders that have gone, by book. */
const leaving = new Map<string, Set<Promise<unknown>>>()
/** The conversation last open in the account, by book. */
const lastOpen = new Map<string, string>()

/** The set kept for a book, made when there is none. */
function setFor<T>(sets: Map<string, Set<T>>, book: string): Set<T> {
  const set = sets.get(book) ?? new Set<T>()
  sets.set(book, set)
  return set
}

/**
 * Says who has `book`'s conversation open. Answers how to leave, told of the last save still on its way, which
 * whoever opens the conversation next waits for, and the id of the one open in the account.
 */
export function holdThread(book: string, holder: ThreadHolder): (saving: Promise<unknown>, id: string | null) => void {
  setFor(holders, book).add(holder)
  return (saving, id) => {
    holders.get(book)?.delete(holder)
    if (id !== null) lastOpen.set(book, id)
    const saves = setFor(leaving, book)
    const settled: Promise<unknown> = inTime(saving, holder).then(() => saves.delete(settled))
    saves.add(settled)
  }
}

/** Takes `book`'s conversation from whoever has it open, once they have let go. */
export async function claimThread(book: string): Promise<ThreadClaim> {
  claims.set(book, (claims.get(book) ?? 0) + 1)
  const open = await Promise.all([...(holders.get(book) ?? [])].map((holder) => inTime(holder.letGo(), holder)))
  const id = open.find((held) => held !== null) ?? null
  if (id === null) lastOpen.delete(book)
  else lastOpen.set(book, id)
  let released = false
  const release = async () => {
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
    for (const holder of holders.get(book) ?? []) holder.takeBack(lastOpen.get(book) ?? null)
  }
  return { id, release }
}
