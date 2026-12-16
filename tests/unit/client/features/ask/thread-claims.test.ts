import { describe, expect, it, vi } from 'vitest'
import { claimThread, holdThread } from '~/client/features/ask/thread-claims'

const holder = (letGo: () => Promise<void> = async () => {}) => ({ letGo: vi.fn(letGo), takeBack: vi.fn() })

/** A promise a test settles when it chooses. */
function later() {
  let settle = () => {}
  const promise = new Promise<void>((resolve) => {
    settle = resolve
  })
  return { promise, settle }
}

describe('claimThread', () => {
  it('waits for whoever holds the book’s conversation to let go, and gives it back on release', async () => {
    const saving = later()
    const reader = holder(() => saving.promise)
    const leave = holdThread('waits', reader)
    const claimed = vi.fn()
    const claim = claimThread('waits').then((release) => {
      claimed()
      return release
    })
    await Promise.resolve()
    expect(reader.letGo).toHaveBeenCalledOnce()
    expect(claimed).not.toHaveBeenCalled()
    saving.settle()
    const release = await claim
    expect(reader.takeBack).not.toHaveBeenCalled()
    await release()
    expect(reader.takeBack).toHaveBeenCalledOnce()
    leave(Promise.resolve())
  })

  it('leaves other books’ conversations alone', async () => {
    const other = holder()
    const leave = holdThread('other', other)
    await (await claimThread('this'))()
    expect(other.letGo).not.toHaveBeenCalled()
    expect(other.takeBack).not.toHaveBeenCalled()
    leave(Promise.resolve())
  })

  it('gives it back only once the claimant’s own last save is done, even one that fails', async () => {
    const reader = holder()
    const leaveReader = holdThread('saves', reader)
    const release = await claimThread('saves')
    const player = holder()
    const leavePlayer = holdThread('saves', player)
    const saving = later()
    const released = release()
    /** The claimant's hook goes away in the same moment, with its last save still on its way. */
    leavePlayer(saving.promise.then(() => Promise.reject(new Error('offline'))))
    await new Promise((resolve) => setTimeout(resolve))
    expect(reader.takeBack).not.toHaveBeenCalled()
    saving.settle()
    await released
    expect(reader.takeBack).toHaveBeenCalledOnce()
    expect(player.takeBack).not.toHaveBeenCalled()
    leaveReader(Promise.resolve())
  })

  it('gives nothing back while another claim stands, and only once however often it is released', async () => {
    const reader = holder()
    const leave = holdThread('twice', reader)
    const first = await claimThread('twice')
    const second = await claimThread('twice')
    await first()
    await first()
    expect(reader.takeBack).not.toHaveBeenCalled()
    await second()
    expect(reader.takeBack).toHaveBeenCalledOnce()
    leave(Promise.resolve())
  })

  it('doesn’t give it back to one that has gone meanwhile', async () => {
    const reader = holder()
    const leave = holdThread('gone', reader)
    const release = await claimThread('gone')
    leave(Promise.resolve())
    await release()
    expect(reader.takeBack).not.toHaveBeenCalled()
  })
})
