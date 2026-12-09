import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Logo } from '~/client/components/Logo'
import { faviconSvg, ICON_LIME } from '~/shared/pwa/app-icon'
import { logoPoints } from '../../../support/shared/icon-points'

describe('Logo', () => {
  it('draws the app icon’s Folded F on its lime tile, not the old ring', () => {
    const markup = renderToStaticMarkup(<Logo />)
    expect(markup).not.toContain('<circle')
    expect(markup).toContain('viewBox="0 0 64 64"')
    expect(markup).toContain(`rx="14" fill="${ICON_LIME}"`)
    expect(markup).toContain(`fill="${ICON_LIME}" fill-opacity="0.4"`)
    expect(logoPoints(markup)).toEqual(logoPoints(faviconSvg()))
  })

  it('stays hidden from assist tech and takes the size it is given', () => {
    const markup = renderToStaticMarkup(<Logo className="size-6" />)
    expect(markup).toContain('aria-hidden="true"')
    expect(markup).toMatch(/class="[^"]*size-6/)
  })
})
