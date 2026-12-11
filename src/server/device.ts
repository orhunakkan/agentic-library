/** The browser and the system a user agent names, each null when it names none Folio knows. */
export function deviceParts(userAgent: string | null | undefined): { browser: string | null; os: string | null } {
  const ua = userAgent ?? ''
  const browser =
    (/Edg\//.test(ua) && 'Edge') ||
    (/OPR\/|Opera/.test(ua) && 'Opera') ||
    (/Firefox\/|FxiOS/.test(ua) && 'Firefox') ||
    (/Chrome\/|CriOS/.test(ua) && 'Chrome') ||
    (/Safari\//.test(ua) && 'Safari') ||
    null
  const os =
    (/iPhone/.test(ua) && 'iPhone') ||
    (/iPad/.test(ua) && 'iPad') ||
    (/Android/.test(ua) && 'Android') ||
    (/Windows/.test(ua) && 'Windows') ||
    (/Mac OS X|Macintosh/.test(ua) && 'macOS') ||
    (/CrOS/.test(ua) && 'ChromeOS') ||
    (/Linux/.test(ua) && 'Linux') ||
    null
  return { browser, os }
}

/** The device in English, as a passkey's first name and the exported data give it. */
export function describeDevice(userAgent: string | null | undefined): string {
  const { browser, os } = deviceParts(userAgent)
  if (browser && os) return `${browser} on ${os}`
  return browser ?? os ?? 'Unknown device'
}
