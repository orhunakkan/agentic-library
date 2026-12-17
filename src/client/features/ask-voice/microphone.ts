/** Why the microphone couldn't be opened: as speech recognition names it, or `failed` for anything else. */
export type MicrophoneProblem = 'not-allowed' | 'audio-capture' | 'failed'

export type OpenedMicrophone = { track: MediaStreamTrack } | { problem: MicrophoneProblem }

/**
 * Opens the microphone with the browser's echo cancellation, noise suppression and gain control, for a conversation to
 * hear the reader over Folio's own voice. Speech recognition listens to the track it answers.
 */
export async function openMicrophone(
  media: Pick<MediaDevices, 'getUserMedia'> | undefined = navigator.mediaDevices,
): Promise<OpenedMicrophone> {
  try {
    if (!media) return { problem: 'failed' }
    const stream = await media.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    const [track, ...others] = stream.getAudioTracks()
    for (const other of others) other.stop()
    return track ? { track } : { problem: 'failed' }
  } catch (error) {
    const name = error instanceof DOMException ? error.name : ''
    if (name === 'NotAllowedError') return { problem: 'not-allowed' }
    if (name === 'NotFoundError') return { problem: 'audio-capture' }
    return { problem: 'failed' }
  }
}
