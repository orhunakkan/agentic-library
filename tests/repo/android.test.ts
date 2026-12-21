import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BOOK_FILE_ACCEPT } from '~/shared/import/book-files'
import { ICON_LIME } from '~/shared/pwa/app-icon'
import { THEME_COLOR, webManifest } from '~/shared/pwa/manifest'

/**
 * Keeps the Android app in `android/` in step with the site it opens. The app repeats parts of the web manifest, which
 * a build can't read from TypeScript, so a change to one without the other fails here. Changing them needs a release.
 */

const read = (file: string) => readFileSync(`android/${file}`, 'utf8')
const gradle = read('app/build.gradle.kts')
/** Without its comments, so a setting that is only written about doesn't count. */
const manifest = read('app/src/main/AndroidManifest.xml').replace(/<!--.*?-->/gs, '')
const colors = read('app/src/main/res/values/colors.xml')
const kotlin = {
  'app/build.gradle.kts': gradle,
  'app/src/main/java/app/agenticlibrary/FolioLauncherActivity.kt': read(
    'app/src/main/java/app/agenticlibrary/FolioLauncherActivity.kt',
  ),
}

/** The first group of every match. */
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map(([, found = '']) => found)

/** The manifest's intent filter for `action`. */
function intentFilter(action: string): string {
  const filters = all(manifest, /<intent-filter[^>]*>(.*?)<\/intent-filter>/gs)
  return filters.find((filter) => filter.includes(`"android.intent.action.${action}"`)) ?? ''
}

/** The value of a Trusted Web Activity setting, a `meta-data` element, such as `DEFAULT_URL`. */
const setting = (name: string) =>
  new RegExp(`"android\\.support\\.customtabs\\.trusted\\.${name}"\\s+android:(?:value|resource)="([^"]*)"`).exec(
    manifest,
  )?.[1]

describe('what the app takes when something is shared to it', () => {
  const mimeTypes = BOOK_FILE_ACCEPT.filter((accepted) => accepted.includes('/')).toSorted()

  it('is every type of book file the site imports, in the share target and in the manifest', () => {
    const shareTypes = /val shareTypes = listOf\((.*?)\n\)/s.exec(gradle)?.[1] ?? ''
    expect(all(shareTypes, /"([^"]+)"/g).toSorted()).toEqual(mimeTypes)
    expect(all(intentFilter('SEND'), /android:mimeType="([^"]+)"/g).toSorted()).toEqual(mimeTypes)
  })

  it('goes where the web manifest’s share target sends it, under the same names', () => {
    const template = /"share_target",\s*json\("""(.*?)"""\)/s.exec(gradle)?.[1] ?? '{}'
    const { share_target: shareTarget } = webManifest()
    const [files] = shareTarget.params.files
    expect(JSON.parse(template.replace('$accept', ''))).toEqual({
      ...shareTarget,
      action: `https://$host${shareTarget.action}`,
      params: { ...shareTarget.params, files: [{ name: files?.name, accept: [] }] },
    })
  })
})

describe('what the app opens', () => {
  it('is the site’s start page', () => {
    expect(setting('DEFAULT_URL')).toBe(`https://\${siteHost}${webManifest().start_url}`)
  })

  it('is no sign-in to another app, which must end in the browser it began in', () => {
    const links = all(intentFilter('VIEW'), /android:(?:path|pathPrefix)="([^"]+)"/g)
    expect(links).toContain('/library')
    expect(links.filter((path) => path === '/' || path.startsWith('/oauth'))).toEqual([])
    expect(intentFilter('VIEW')).not.toMatch(/pathPattern|pathAdvancedPattern|pathSuffix/)
  })
})

describe('the app', () => {
  it('has the site’s two colours, on its bars, its splash screen and its icon', () => {
    expect(/name="folio_navy">([^<]+)</.exec(colors)?.[1]).toBe(THEME_COLOR)
    expect(/name="folio_lime">([^<]+)</.exec(colors)?.[1]).toBe(ICON_LIME)
    for (const name of ['STATUS_BAR_COLOR', 'NAVIGATION_BAR_COLOR', 'SPLASH_SCREEN_BACKGROUND_COLOR'])
      expect(setting(name), name).toBe('@color/folio_navy')
  })

  it('declares ManageDataLauncherActivity, without which it crashes at launch', () => {
    expect(manifest).toMatch(
      /<activity\s+android:name="com\.google\.androidbrowserhelper\.trusted\.ManageDataLauncherActivity"/,
    )
  })

  it('has a version code Play can take, and a version name of three numbers', () => {
    const version = read('version.properties')
    expect(version).toMatch(/^versionCode=[1-9]\d*$/m)
    expect(version).toMatch(/^versionName=\d+\.\d+\.\d+$/m)
  })

  it.each(Object.entries(kotlin))('writes every comment in %s as /** … */', (_, text) => {
    /** Strings go first, as an https:// address in one isn't a comment. */
    const code = text.replace(/"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"/g, '""')
    expect(all(code, /(\/\/.*|\/\*(?!\*).*)/g)).toEqual([])
  })
})

describe('the Google Play listing', () => {
  const PLAY = 'android/play'
  const LANGUAGES = ['de-DE', 'en-US', 'es-ES']
  /** The longest each text may be, in characters. */
  const TEXTS = { 'title.txt': 30, 'short.txt': 80, 'full.txt': 4_000, 'whats-new.txt': 500 }
  /** Every screenshot is upright, 9:16; Play takes two to eight for a phone, and four or more to feature the app. */
  const SCREENSHOTS = {
    phoneScreenshots: [1080, 1920],
    sevenInchScreenshots: [1080, 1920],
    tenInchScreenshots: [1440, 2560],
  }

  const sizeOf = (path: string) => {
    const png = readFileSync(path)
    return [png.readUInt32BE(16), png.readUInt32BE(20)]
  }

  it('is in each language the site has', () => {
    expect(readdirSync(PLAY).toSorted()).toEqual(LANGUAGES)
  })

  it.each(LANGUAGES)('fits what Play takes, in %s', (language) => {
    for (const [name, max] of Object.entries(TEXTS)) {
      const text = readFileSync(`${PLAY}/${language}/${name}`, 'utf8').trim()
      expect(text.length, name).toBeGreaterThan(0)
      expect([...text].length, name).toBeLessThanOrEqual(max)
    }
    expect(sizeOf(`${PLAY}/${language}/images/featureGraphic.png`)).toEqual([1024, 500])
  })

  it('has an icon, and pictures of the sizes Play takes', () => {
    expect(sizeOf(`${PLAY}/en-US/images/icon.png`)).toEqual([512, 512])
    for (const language of LANGUAGES)
      for (const [folder, size] of Object.entries(SCREENSHOTS)) {
        const path = `${PLAY}/${language}/images/${folder}`
        const names = existsSync(path) ? readdirSync(path) : []
        expect(names.length, path).toBeLessThanOrEqual(8)
        for (const name of names) expect(sizeOf(`${path}/${name}`), `${path}/${name}`).toEqual(size)
      }
  })
})
