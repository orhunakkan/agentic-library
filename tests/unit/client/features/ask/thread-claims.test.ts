import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { claimThread, HAND_OVER_MS, holdThread } from '~/client/features/ask/thread-claims'

const holder = (letGo: () => Promise<string | null> = async () => null) => ({
  letGo: vi.fn(letGo),
  giveUp: vi.fn(),
  takeBack: vi.fn(),
})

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
    const reader = holder(() => saving.promise.then(() => null))
    const leave = holdThread('waits', reader)
    const claimed = vi.fn()
    const claim = claimThread('waits').then((claim) => {
      claimed()
      return claim
    })
    await Promise.resolve()
    expect(reader.letGo).toHaveBeenCalledOnce()
    expect(claimed).not.toHaveBeenCalled()
    saving.settle()
    const { release } = await claim
    expect(reader.takeBack).not.toHaveBeenCalled()
    await release()
    expect(reader.takeBack).toHaveBeenCalledOnce()
    leave(Promise.resolve(), null)
  })

  it('leaves other books’ conversations alone', async () => {
    const other = holder()
    const leave = holdThread('other', other)
    await (await claimThread('this')).release()
    expect(other.letGo).not.toHaveBeenCalled()
    expect(other.takeBack).not.toHaveBeenCalled()
    leave(Promise.resolve(), null)
  })

  it('gives it back only once the claimant’s own last save is done, even one that fails', async () => {
    const reader = holder()
    const leaveReader = holdThread('saves', reader)
    const { release } = await claimThread('saves')
    const player = holder()
    const leavePlayer = holdThread('saves', player)
    const saving = later()
    const released = release()
    /** The claimant's hook goes away in the same moment, with its last save still on its way. */
    leavePlayer(
      saving.promise.then(() => Promise.reject(new Error('offline'))),
      null,
    )
    await new Promise((resolve) => setTimeout(resolve))
    expect(reader.takeBack).not.toHaveBeenCalled()
    saving.settle()
    await released
    expect(reader.takeBack).toHaveBeenCalledOnce()
    expect(player.takeBack).not.toHaveBeenCalled()
    leaveReader(Promise.resolve(), null)
  })

  it('gives nothing back while another claim stands, and only once however often it is released', async () => {
    const reader = holder()
    const leave = holdThread('twice', reader)
    const { release: first } = await claimThread('twice')
    const { release: second } = await claimThread('twice')
    await first()
    await first()
    expect(reader.takeBack).not.toHaveBeenCalled()
    await second()
    expect(reader.takeBack).toHaveBeenCalledOnce()
    leave(Promise.resolve(), null)
  })

  it('doesn’t give it back to one that has gone meanwhile', async () => {
    const reader = holder()
    const leave = holdThread('gone', reader)
    const { release } = await claimThread('gone')
    leave(Promise.resolve(), null)
    await release()
    expect(reader.takeBack).not.toHaveBeenCalled()
  })

  it('passes on which of the book’s kept conversations was open, both ways', async () => {
    const reader = holder(async () => 'older')
    const leave = holdThread('ids', reader)
    const { id, release } = await claimThread('ids')
    expect(id).toBe('older')
    const leavePlayer = holdThread('ids', holder())
    leavePlayer(Promise.resolve(), 'newer')
    await release()
    expect(reader.takeBack).toHaveBeenCalledWith('newer')
    leave(Promise.resolve(), null)
  })

  it('goes back to the conversation it took when nothing else was opened meanwhile', async () => {
    const reader = holder(async () => 'older')
    const leave = holdThread('kept', reader)
    const { release } = await claimThread('kept')
    await release()
    expect(reader.takeBack).toHaveBeenCalledWith('older')
    leave(Promise.resolve(), null)
  })

  it('waits no longer than a few seconds for a save that hangs, on either side', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const hangs = new Promise<null>(() => {})
    const reader = holder(() => hangs)
    const leave = holdThread('hangs', reader)
    const claim = claimThread('hangs')
    await vi.advanceTimersByTimeAsync(HAND_OVER_MS)
    const { id, release } = await claim
    expect(id).toBeNull()
    expect(reader.giveUp).toHaveBeenCalledOnce()
    const player = holder()
    holdThread('hangs', player)(hangs, null)
    const released = release()
    await vi.advanceTimersByTimeAsync(HAND_OVER_MS)
    await released
    expect(player.giveUp).toHaveBeenCalledOnce()
    expect(reader.takeBack).toHaveBeenCalledOnce()
    leave(Promise.resolve(), null)
  })
})
