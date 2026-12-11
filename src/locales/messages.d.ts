/** A message catalogue, compiled by Lingui's Vite plugin when imported (`lingui.config.ts`). */
declare module '*.po' {
  import type { Messages } from '@lingui/core'

  export const messages: Messages
}
