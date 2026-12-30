import type { AskVoice } from '~/client/features/ask-voice/use-ask-voice'
import { IDLE, type VoiceTurn } from '~/client/features/ask-voice/voice-turn'
import type { AskSetup } from '~/server/ask/setup'

const nothing = () => {}

/**
 * Ask's voice as `useAskVoice` gives it to the panel, standing still in `turn`, for tests of what the panel's voice
 * controls show. Every action does nothing; `change` sets the rest, such as the book's language or the browser's maker.
 */
export function voiceAt(turn: Partial<VoiceTurn>, change: Partial<AskVoice> = {}): AskVoice {
  return {
    turn: { ...IDLE, ...turn },
    mode: 'online',
    online: true,
    consented: false,
    speak: false,
    elevenLabsNote: false,
    ended: null,
    interrupt: true,
    micOpen: false,
    supported: true,
    vendor: 'Google',
    canListen: true,
    canConverse: false,
    language: 'Fŕēñćĥ',
    press: nothing,
    converse: nothing,
    end: nothing,
    probe: nothing,
    listen: nothing,
    reset: nothing,
    setConsented: nothing,
    setSpeak: nothing,
    setInterrupt: nothing,
    download: nothing,
    useOnline: nothing,
    notNow: nothing,
    consent: nothing,
    decline: nothing,
    cancel: nothing,
    stopSpeaking: nothing,
    typedSend: nothing,
    ...change,
  }
}

/** Ask's setup for a signed-in reader with only a Claude key, on Opus, saving looked-up words and keeping no history. */
export const CLAUDE_SETUP: Extract<AskSetup, { signedIn: true }> = {
  signedIn: true,
  hasKey: true,
  keys: { anthropic: true, openai: false, gemini: false, compatible: false },
  model: 'claude-opus-5-5',
  endpointModel: null,
  provider: 'anthropic',
  prompts: [],
  saveWords: true,
  keepAskHistory: false,
}
