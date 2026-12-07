/** The speeds the player offers, for read aloud and audiobooks alike. */
export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3] as const

export const isSpeed = (value: number): boolean => (SPEEDS as readonly number[]).includes(value)

/** "1.0", "1.25", "3.0": the speed as the speed button shows it, before its "x". */
export const speedText = (speed: number): string => speed.toFixed(2).replace(/0$/, '')
