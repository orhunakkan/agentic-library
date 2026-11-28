import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { TextField } from '~/client/features/account/ui'
import { mount } from '../../../../support/client/mount'

const field = page.getByRole('textbox', { name: 'Username' })

describe('TextField', () => {
  it('names the field by its label and describes it with its hint', () => {
    mount(<TextField label="Username" name="username" hint="3 to 32 characters." />)
    return expect.element(field).toHaveAccessibleDescription('3 to 32 characters.')
  })

  it('keeps its hint when the page says it has no error yet', async () => {
    mount(<TextField label="Username" name="username" hint="3 to 32 characters." aria-describedby={undefined} />)
    await expect.element(field).toHaveAccessibleDescription('3 to 32 characters.')
  })

  it('describes the field with its hint and the error the page points it to', async () => {
    mount(
      <>
        <p id="signup-error">That username isn’t available.</p>
        <TextField label="Username" name="username" hint="3 to 32 characters." aria-describedby="signup-error" />
      </>,
    )
    await expect.element(field).toHaveAccessibleDescription('3 to 32 characters. That username isn’t available.')
  })

  it('takes the error alone as its description when it has no hint', async () => {
    mount(
      <>
        <p id="login-error">Username or password is incorrect.</p>
        <TextField label="Username" name="username" aria-describedby="login-error" />
      </>,
    )
    await expect.element(field).toHaveAccessibleDescription('Username or password is incorrect.')
  })
})
