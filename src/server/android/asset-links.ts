import '@tanstack/react-start/server-only'
import { getConfig } from '../config.ts'

/**
 * Names the Android apps this site trusts, for `/.well-known/assetlinks.json` (Digital Asset Links). Chrome hides an
 * app's address bar, and Android opens the site's links in the app, only when the app is named here. Without
 * ANDROID_APPS there is nothing to find, so a self-hosted Folio vouches for no one's app.
 */
export function handleAssetLinks(): Response {
  const { androidApps } = getConfig()
  if (androidApps.length === 0) return new Response('Not found', { status: 404 })
  return Response.json(
    androidApps.map(({ packageName, fingerprints }) => ({
      relation: ['delegate_permission/common.handle_all_urls'],
      target: { namespace: 'android_app', package_name: packageName, sha256_cert_fingerprints: fingerprints },
    })),
    { headers: { 'cache-control': 'public, max-age=3600' } },
  )
}
