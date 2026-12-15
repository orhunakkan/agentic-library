/** The speeds the player offers, for read aloud and audiobooks alike. */
export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5, 4] as const

/** The top speed offered for browser device voices, which often ignore faster rates. */
export const DEVICE_MAX_SPEED = 3

export type SpeedEngine = 'device' | 'cloud' | 'local' | 'audiobook'

export const isSpeed = (value: number): boolean => (SPEEDS as readonly number[]).includes(value)

export const speedsUpTo = (max: number): readonly number[] => SPEEDS.filter((speed) => speed <= max)

/** The speed an engine actually plays at: capped at 3× for device voices, as stored for audio playback. */
export const playedSpeed = (speed: number, engine: SpeedEngine): number =>
  engine === 'device' ? Math.min(speed, DEVICE_MAX_SPEED) : speed

/** "1.0", "1.25", "4.0": the speed as the speed button shows it, before its "x". */
export const speedText = (speed: number): string => speed.toFixed(2).replace(/0$/, '')
