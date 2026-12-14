import { MotionGlobalConfig, motion, useReducedMotionConfig } from 'motion/react'
import { useState } from 'react'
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

/** A box that fades in over a second once Show is pressed. */
function Fader() {
  const [shown, setShown] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setShown(true)}>
        Show
      </button>
      <motion.div
        data-testid="fading"
        initial={false}
        animate={{ opacity: shown ? 1 : 0 }}
        transition={{ duration: 1 }}
      />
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

  it('skips the animations of what was already on the page when the e-ink display turns on', async () => {
    root.setAttribute('data-reader-eink', 'off')
    mount(
      <SiteMotion>
        <Fader />
      </SiteMotion>,
    )
    await expect.poll(opacity).toBe(0)
    root.setAttribute('data-reader-eink', 'on')
    await expect.poll(() => MotionGlobalConfig.skipAnimations).toBe(true)
    await page.getByRole('button', { name: 'Show' }).click()
    await nextFrame()
    await nextFrame()
    expect(opacity()).toBe(1)
  })

  it('leaves motion’s global setting as it found it when it goes', async () => {
    const before = MotionGlobalConfig.skipAnimations
    root.setAttribute('data-reader-eink', 'on')
    const site = mount(
      <SiteMotion>
        <Probe />
      </SiteMotion>,
    )
    await expect.poll(() => MotionGlobalConfig.skipAnimations).toBe(true)
    site.unmount()
    expect(MotionGlobalConfig.skipAnimations).toBe(before)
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
