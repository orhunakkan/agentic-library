/**
 * OpenAI's speech model and its voices, as its text-to-speech guide lists them. OpenAI has no endpoint that lists
 * voices, so the list is known in advance. OpenAI plans to shut this model down on 6 January 2027.
 */
export const OPENAI_SPEECH_MODEL = 'gpt-4o-mini-tts'

export const OPENAI_VOICES: readonly string[] = [
  'alloy',
  'ash',
  'ballad',
  'cedar',
  'coral',
  'echo',
  'fable',
  'marin',
  'nova',
  'onyx',
  'sage',
  'shimmer',
  'verse',
]
