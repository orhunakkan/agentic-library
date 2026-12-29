import { createContext } from 'react'

export const AiReportsContext = createContext(false)

/** Whether this site can take reports of AI answers: the root sets it, and without it no Report button shows. */
export const AiReportsProvider = AiReportsContext.Provider
