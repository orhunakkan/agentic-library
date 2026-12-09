/** Whether an error is the one an aborted request or a cancelled picker or share sheet throws: an `AbortError`. */
export const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'
