/** An audio file, or a stretch of one, that can't be cut for transcribing, though it passed the checks at import. */
export class UnreadableAudio extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'UnreadableAudio'
  }
}
