import { describe, expect, it, vi } from 'vitest'
import { openMicrophone } from '~/client/features/ask-voice/microphone'

const track = (label: string) => ({ label, stop: vi.fn() }) as unknown as MediaStreamTrack

describe('openMicrophone', () => {
  it('asks for the microphone with echo cancellation, noise suppression and gain control', async () => {
    const mine = track('mine')
    const getUserMedia = vi.fn(async () => ({ getAudioTracks: () => [mine] }) as unknown as MediaStream)
    expect(await openMicrophone({ getUserMedia })).toEqual({ track: mine })
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
  })

  it('keeps one track, and stops any other it was given', async () => {
    const [first, second] = [track('first'), track('second')]
    const getUserMedia = async () => ({ getAudioTracks: () => [first, second] }) as unknown as MediaStream
    expect(await openMicrophone({ getUserMedia })).toEqual({ track: first })
    expect(second.stop).toHaveBeenCalledOnce()
    expect(first.stop).not.toHaveBeenCalled()
  })

  it.each([
    ['NotAllowedError', 'not-allowed'],
    ['NotFoundError', 'audio-capture'],
    ['NotReadableError', 'failed'],
    ['OverconstrainedError', 'failed'],
  ])('names a refusal of %s as %s', async (name, problem) => {
    const getUserMedia = () => Promise.reject(new DOMException('no', name))
    expect(await openMicrophone({ getUserMedia })).toEqual({ problem })
  })

  it('fails without a microphone to ask for, or a track to use', async () => {
    expect(await openMicrophone(undefined)).toEqual({ problem: 'failed' })
    const getUserMedia = async () => ({ getAudioTracks: () => [] }) as unknown as MediaStream
    expect(await openMicrophone({ getUserMedia })).toEqual({ problem: 'failed' })
    expect(await openMicrophone({ getUserMedia: () => Promise.reject(new Error('odd')) })).toEqual({
      problem: 'failed',
    })
  })
})
