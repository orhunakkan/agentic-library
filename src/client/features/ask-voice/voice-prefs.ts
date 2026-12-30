import { readItem, removeItem, writeItem } from '~/client/lib/storage-keys'

export const ONLINE_KEY = 'ask-voice-online'
export const SPEAK_KEY = 'ask-voice-speak'
export const ELEVENLABS_SEEN_KEY = 'ask-voice-elevenlabs-seen'
export const INTERRUPT_KEY = 'ask-voice-interrupt'

export const onlineAgreed = (storage: Storage | null) => readItem(storage, ONLINE_KEY) === 'yes'

export const setOnlineAgreed = (storage: Storage | null, agreed: boolean): void => {
  if (agreed) writeItem(storage, ONLINE_KEY, 'yes')
  else removeItem(storage, ONLINE_KEY)
}

export const speakAnswers = (storage: Storage | null) => readItem(storage, SPEAK_KEY) !== 'off'

export const setSpeakAnswers = (storage: Storage | null, on: boolean): void => {
  writeItem(storage, SPEAK_KEY, on ? 'on' : 'off')
}

export const elevenLabsNoteSeen = (storage: Storage | null) => readItem(storage, ELEVENLABS_SEEN_KEY) === 'yes'

export const markElevenLabsNoteSeen = (storage: Storage | null): void => {
  writeItem(storage, ELEVENLABS_SEEN_KEY, 'yes')
}

export const interruptByTalking = (storage: Storage | null) => readItem(storage, INTERRUPT_KEY) !== 'off'

export const setInterruptByTalking = (storage: Storage | null, on: boolean): void => {
  writeItem(storage, INTERRUPT_KEY, on ? 'on' : 'off')
}
