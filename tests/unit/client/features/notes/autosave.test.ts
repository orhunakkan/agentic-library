import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Autosave, type SaveResult, type SaveStatus } from '~/client/features/notes/autosave'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

/** A save that waits until the test settles it, so a test can change the page while one is in flight. */
function controlledSave() {
  const pending: ((result: SaveResult) => void)[] = []
  const save = vi.fn(() => new Promise<SaveResult>((resolve) => pending.push(resolve)))
  const settle = async (result: SaveResult = { ok: true }) => {
    pending.shift()?.(result)
    await vi.advanceTimersByTimeAsync(0)
  }
  return { save, settle }
}

function scheduler(save: () => Promise<SaveResult>) {
  const statuses: SaveStatus[] = []
  const autosave = new Autosave({ save, onStatus: (status) => statuses.push(status) })
  return { autosave, statuses }
}

describe('Autosave', () => {
  it('saves once, 1 second after the last change', async () => {
    const { save, settle } = controlledSave()
    const { autosave, statuses } = scheduler(save)
    autosave.changed()
    await vi.advanceTimersByTimeAsync(600)
    autosave.changed()
    await vi.advanceTimersByTimeAsync(999)
    expect(save).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(save).toHaveBeenCalledTimes(1)
    expect(statuses.at(-1)).toBe('saving')
    await settle()
    expect(statuses.at(-1)).toBe('saved')
    expect(autosave.unsaved).toBe(false)
  })

  it('keeps one save in flight, and saves once more after it for a change made meanwhile', async () => {
    const { save, settle } = controlledSave()
    const { autosave } = scheduler(save)
    autosave.changed()
    await vi.advanceTimersByTimeAsync(1000)
    autosave.changed()
    autosave.changed()
    await vi.advanceTimersByTimeAsync(5000)
    expect(save).toHaveBeenCalledTimes(1)
    expect(autosave.unsaved).toBe(true)
    await settle()
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledTimes(2)
    await settle()
    expect(autosave.unsaved).toBe(false)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('retries a failed save, waiting longer each time, and stops retrying once one goes through', async () => {
    const { save, settle } = controlledSave()
    const { autosave, statuses } = scheduler(save)
    autosave.changed()
    await vi.advanceTimersByTimeAsync(1000)
    await settle({ ok: false, problem: 'offline' })
    expect(statuses.at(-1)).toBe('retrying')
    await vi.advanceTimersByTimeAsync(1999)
    expect(save).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(save).toHaveBeenCalledTimes(2)
    await settle({ ok: false, problem: 'failed' })
    await vi.advanceTimersByTimeAsync(3999)
    expect(save).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(save).toHaveBeenCalledTimes(3)
    await settle()
    expect(statuses.at(-1)).toBe('saved')
    expect(autosave.unsaved).toBe(false)
  })

  it('never waits more than 30 seconds between retries', async () => {
    const { save, settle } = controlledSave()
    const { autosave } = scheduler(save)
    autosave.changed()
    await vi.advanceTimersByTimeAsync(1000)
    for (let attempt = 0; attempt < 8; attempt++) {
      await settle({ ok: false, problem: 'limited' })
      await vi.advanceTimersByTimeAsync(30_000)
    }
    expect(save).toHaveBeenCalledTimes(9)
  })

  it('stops saving on a conflict, even after more changes', async () => {
    const { save, settle } = controlledSave()
    const { autosave, statuses } = scheduler(save)
    autosave.changed()
    await vi.advanceTimersByTimeAsync(1000)
    await settle({ ok: false, problem: 'conflict' })
    expect(statuses.at(-1)).toBe('conflict')
    autosave.changed()
    autosave.flush()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(save).toHaveBeenCalledTimes(1)
    expect(autosave.problem).toBe('conflict')
  })

  it("stops on a refusal that a retry can't fix, and says which", async () => {
    const { save, settle } = controlledSave()
    const { autosave, statuses } = scheduler(save)
    autosave.changed()
    await vi.advanceTimersByTimeAsync(1000)
    await settle({ ok: false, problem: 'quota' })
    expect(statuses.at(-1)).toBe('stopped')
    expect(autosave.problem).toBe('quota')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('saves at once when flushed, as when the page is hidden, and not when nothing changed', async () => {
    const { save, settle } = controlledSave()
    const { autosave } = scheduler(save)
    autosave.flush()
    expect(save).not.toHaveBeenCalled()
    autosave.changed()
    autosave.flush()
    expect(save).toHaveBeenCalledTimes(1)
    await settle()
    await vi.advanceTimersByTimeAsync(5000)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('treats a save that throws as one to retry', async () => {
    const save = vi
      .fn<() => Promise<SaveResult>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue({ ok: true })
    const { autosave, statuses } = scheduler(save)
    autosave.changed()
    await vi.advanceTimersByTimeAsync(1000)
    expect(statuses.at(-1)).toBe('retrying')
    await vi.advanceTimersByTimeAsync(2000)
    expect(statuses.at(-1)).toBe('saved')
  })

  it('does nothing more once disposed', async () => {
    const { save } = controlledSave()
    const { autosave } = scheduler(save)
    autosave.changed()
    autosave.dispose()
    await vi.advanceTimersByTimeAsync(5000)
    expect(save).not.toHaveBeenCalled()
  })

  it('says nothing about a save that was in flight when it was disposed', async () => {
    const { save, settle } = controlledSave()
    const { autosave, statuses } = scheduler(save)
    autosave.changed()
    await vi.advanceTimersByTimeAsync(1000)
    autosave.dispose()
    const before = statuses.length
    await settle()
    expect(statuses).toHaveLength(before)
  })

  it('sends a waiting change at once when closed, and takes no change after', async () => {
    const { save, settle } = controlledSave()
    const { autosave } = scheduler(save)
    autosave.changed()
    autosave.close()
    expect(save).toHaveBeenCalledTimes(1)
    await settle()
    autosave.changed()
    await vi.advanceTimersByTimeAsync(5000)
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('sends a change made during a save in flight once that save is through, when closed meanwhile', async () => {
    const { save, settle } = controlledSave()
    const { autosave } = scheduler(save)
    autosave.changed()
    await vi.advanceTimersByTimeAsync(1000)
    expect(save).toHaveBeenCalledTimes(1)
    autosave.changed()
    autosave.close()
    await settle()
    expect(save).toHaveBeenCalledTimes(2)
    await settle()
    await vi.advanceTimersByTimeAsync(5000)
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('sends nothing when closed with everything saved, and tries a failed last save no more', async () => {
    const { save, settle } = controlledSave()
    const { autosave } = scheduler(save)
    autosave.close()
    expect(save).not.toHaveBeenCalled()
    const failing = scheduler(save).autosave
    failing.changed()
    failing.close()
    await settle({ ok: false, problem: 'offline' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(save).toHaveBeenCalledTimes(1)
  })

  describe('whenSaved', () => {
    it('is true at once when nothing is unsaved', async () => {
      const { save } = controlledSave()
      const { autosave } = scheduler(save)
      expect(await autosave.whenSaved()).toBe(true)
      expect(save).not.toHaveBeenCalled()
    })

    it('saves a waiting change at once, and is true once it is saved', async () => {
      const { save, settle } = controlledSave()
      const { autosave } = scheduler(save)
      autosave.changed()
      let saved: boolean | undefined
      void autosave.whenSaved().then((value) => {
        saved = value
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(save).toHaveBeenCalledTimes(1)
      expect(saved).toBeUndefined()
      await settle()
      expect(saved).toBe(true)
    })

    it('waits for a save in flight and the change made during it', async () => {
      const { save, settle } = controlledSave()
      const { autosave } = scheduler(save)
      autosave.changed()
      await vi.advanceTimersByTimeAsync(1000)
      autosave.changed()
      let saved: boolean | undefined
      void autosave.whenSaved().then((value) => {
        saved = value
      })
      await settle()
      expect(saved).toBeUndefined()
      await vi.advanceTimersByTimeAsync(1000)
      expect(save).toHaveBeenCalledTimes(2)
      await settle()
      expect(saved).toBe(true)
    })

    it('keeps waiting through a failed save that is retried', async () => {
      const { save, settle } = controlledSave()
      const { autosave } = scheduler(save)
      autosave.changed()
      let saved: boolean | undefined
      void autosave.whenSaved().then((value) => {
        saved = value
      })
      await settle({ ok: false, problem: 'offline' })
      expect(saved).toBeUndefined()
      await vi.advanceTimersByTimeAsync(2000)
      await settle()
      expect(saved).toBe(true)
    })

    it('is false when saving meets a conflict or stops, and at once after', async () => {
      const conflicted = controlledSave()
      const first = scheduler(conflicted.save)
      first.autosave.changed()
      const waiting = first.autosave.whenSaved()
      await conflicted.settle({ ok: false, problem: 'conflict' })
      expect(await waiting).toBe(false)
      expect(await first.autosave.whenSaved()).toBe(false)

      const refused = controlledSave()
      const second = scheduler(refused.save)
      second.autosave.changed()
      const stopping = second.autosave.whenSaved()
      await refused.settle({ ok: false, problem: 'too_large' })
      expect(await stopping).toBe(false)
    })

    it('is false when the scheduler is disposed with a change unsaved', async () => {
      const { save } = controlledSave()
      const { autosave } = scheduler(save)
      autosave.changed()
      const waiting = autosave.whenSaved()
      autosave.dispose()
      expect(await waiting).toBe(false)
    })
  })
})
