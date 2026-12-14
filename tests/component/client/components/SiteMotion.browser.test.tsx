import { motion, useReducedMotionConfig } from 'motion/react'
import { afterEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { SiteMotion } from '~/client/components/SiteMotion'
import { mount } from '../../../support/client/mount'

const root = document.documentElement

/** What a motion component under the site's config is told of reduced motion, and a box that fades in over a second. */
function Probe() {
  const reduce = useReducedMotionConfig()
  return (
    <>
      <p data-testid="reduce">{String(reduce)}</p>
      <motion.div data-testid="fading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1 }} />
    </>
  )
}

/** Waits for the next frame to be drawn, where an animation that runs is part way. */
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

const opacity = () => Number(getComputedStyle(page.getByTestId('fading').element()).opacity)

afterEach(() => {
  root.removeAttribute('data-reader-eink')
})

describe('SiteMotion', () => {
  it('leaves motion to the device’s own setting while the e-ink display is off', async () => {
    root.setAttribute('data-reader-eink', 'off')
    mount(
      <SiteMotion>
        <Probe />
      </SiteMotion>,
    )
    await expect.element(page.getByTestId('reduce')).toHaveTextContent('false')
    await nextFrame()
    expect(opacity(), 'part way through its fade').toBeLessThan(1)
  })

  it('reduces motion and skips every animation to its end while the e-ink display is on', async () => {
    root.setAttribute('data-reader-eink', 'on')
    mount(
      <SiteMotion>
        <Probe />
      </SiteMotion>,
    )
    await expect.element(page.getByTestId('reduce')).toHaveTextContent('true')
    await nextFrame()
    expect(opacity()).toBe(1)
  })

  it('follows the e-ink display as the reading settings turn it on and off', async () => {
    mount(
      <SiteMotion>
        <Probe />
      </SiteMotion>,
    )
    await expect.element(page.getByTestId('reduce')).toHaveTextContent('false')
    root.setAttribute('data-reader-eink', 'on')
    await expect.element(page.getByTestId('reduce')).toHaveTextContent('true')
    root.setAttribute('data-reader-eink', 'off')
    await expect.element(page.getByTestId('reduce')).toHaveTextContent('false')
  })
})
