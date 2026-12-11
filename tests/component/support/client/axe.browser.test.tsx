import { describe, expect, it, onTestFinished } from 'vitest'
import { page } from 'vitest/browser'
import { AXE_TAGS, expectNoAxeViolations } from '../../../support/client/axe'
import { mount } from '../../../support/client/mount'

describe('expectNoAxeViolations', () => {
  it('passes a screen with no WCAG A or AA problems', async () => {
    mount(
      <form>
        <label htmlFor="name">Name</label>
        <input id="name" />
        <button type="submit">Save</button>
      </form>,
    )
    await expectNoAxeViolations()
  })

  it('fails with the rule, its impact and help, and each element’s selector and failure summary', async () => {
    mount(
      <div>
        <input />
        <button type="button" />
      </div>,
    )
    const failure = await expectNoAxeViolations().then(
      () => null,
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(Error)
    const message = (failure as Error).message
    expect(message).toMatch(/^label \(critical\): Form elements must have labels$/m)
    expect(message).toMatch(/^button-name \(critical\): Buttons must have discernible text$/m)
    expect(message).toMatch(/^ {2}input: Fix any of the following:\n {6}Element does not have an implicit/m)
    expect(message).toMatch(/^ {2}button: Fix any of the following:/m)
  })

  it('leaves out target sizes without the app’s CSS, as the browser’s default sizes say nothing', async () => {
    const tiny = { width: 12, height: 12, padding: 0 }
    mount(
      <div>
        <button type="button" aria-label="One" style={tiny} />
        <button type="button" aria-label="Two" style={tiny} />
      </div>,
    )
    await expectNoAxeViolations()
  })

  it('checks target sizes once the app’s CSS is on the page', async () => {
    /** app.css sets `--c-page` on `:root`; setting it here stands in for loading the whole stylesheet. */
    document.documentElement.style.setProperty('--c-page', '245 246 251')
    onTestFinished(() => {
      document.documentElement.style.removeProperty('--c-page')
    })
    const tiny = { width: 12, height: 12, padding: 0 }
    mount(
      <div>
        <button type="button" aria-label="One" style={tiny} />
        <button type="button" aria-label="Two" style={tiny} />
      </div>,
    )
    await expect(expectNoAxeViolations()).rejects.toThrow(/^target-size \(serious\)/m)
  })

  it('checks only the context it is given', async () => {
    mount(
      <div>
        <input aria-label="Fine" data-testid="labelled" />
        <section data-testid="other">
          <input />
        </section>
      </div>,
    )
    await expect(expectNoAxeViolations(page.getByTestId('other').element())).rejects.toThrow(/^label /m)
    await expectNoAxeViolations(page.getByTestId('labelled').element())
  })

  it('skips the rules it is told to, and names each with its reason when something else fails', async () => {
    mount(
      <div>
        <input />
        <button type="button" />
      </div>,
    )
    await expectNoAxeViolations(document.body, { skip: { label: 'a test (#152)', 'button-name': 'a test (#152)' } })
    await expect(expectNoAxeViolations(document.body, { skip: { label: 'Follow-up #152' } })).rejects.toThrow(
      /Skipped: label \(Follow-up #152\)/,
    )
  })

  it('runs only the WCAG 2.0, 2.1 and 2.2 A and AA rules', async () => {
    expect(AXE_TAGS).toEqual(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    /** `region` is a best-practice rule: content outside landmarks would fail it. */
    mount(<p>Outside any landmark</p>)
    await expectNoAxeViolations()
  })
})
