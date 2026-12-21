import type { ReactNode } from 'react'
import { expect, vi } from 'vitest'
import { type Locator, page, userEvent } from 'vitest/browser'
import { AiReportsProvider } from '~/client/features/ai-reports/ReportAnswer'
import { AI_REPORT } from '~/shared/ai-reports/contract'

/** `ui` as the root route puts it, on a site that takes reports of AI answers, unless `taken` is false. */
export const takingReports = (ui: ReactNode, taken = true) => <AiReportsProvider value={taken}>{ui}</AiReportsProvider>

/**
 * Presses a Report button, by keyboard as a sheet's overlay covers it without the app's CSS, sends the report as
 * "Something else" and returns the body sent. It answers every request from then on, so it comes last in a test.
 */
export async function reportSentBy(button: Locator): Promise<unknown> {
  const fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ sent: true }, { status: 201 }))
  await expect.element(button).toBeVisible()
  button.element().focus()
  await userEvent.keyboard('{Enter}')
  await page.getByRole('radio', { name: 'Something else' }).click()
  await page.getByTestId('ai-report-send').click()
  await expect.element(button).toHaveAttribute('aria-disabled', 'true')
  const report = fetchSpy.mock.calls.find(([path]) => path === AI_REPORT.path)
  return JSON.parse(String(report?.[1]?.body))
}
