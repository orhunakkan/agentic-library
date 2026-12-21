import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Config } from '~/server/config.ts'

let androidApps: Config['androidApps'] = []

vi.mock('~/server/config.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/config.ts')>()
  return { ...actual, getConfig: () => ({ ...actual.parseConfig({}), androidApps }) }
})

const { handleAssetLinks } = await import('~/server/android/asset-links.ts')

const FIRST = Array(32).fill('AB').join(':')
const SECOND = Array(32).fill('0F').join(':')

beforeEach(() => {
  androidApps = []
})

describe('the Android apps a site trusts', () => {
  it('are not found on a site that names none', async () => {
    const response = handleAssetLinks()
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('android_app')
  })

  it('are one statement a package, with every fingerprint', async () => {
    androidApps = [
      { packageName: 'app.agenticlibrary', fingerprints: [FIRST, SECOND] },
      { packageName: 'app.agenticlibrary.dev', fingerprints: [SECOND] },
    ]
    const response = handleAssetLinks()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'app.agenticlibrary',
          sha256_cert_fingerprints: [FIRST, SECOND],
        },
      },
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'app.agenticlibrary.dev',
          sha256_cert_fingerprints: [SECOND],
        },
      },
    ])
  })

  it('are JSON that a cache may keep for an hour', () => {
    androidApps = [{ packageName: 'app.agenticlibrary', fingerprints: [FIRST] }]
    const { headers } = handleAssetLinks()
    expect(headers.get('content-type')).toMatch(/^application\/json/)
    expect(headers.get('cache-control')).toBe('public, max-age=3600')
  })
})
