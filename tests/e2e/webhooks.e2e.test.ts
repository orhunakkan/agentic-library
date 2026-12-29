import { createHmac, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { expect, selectPassage, test, waitForHydrated } from './support/fixtures.ts'
import type { RecordedWebhookDelivery } from './support/stub-server.ts'

const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))

/** Verifies Standard Webhooks HMAC-SHA256 headers independently of app code. */
function verifyStandardWebhookSignature(delivery: RecordedWebhookDelivery, secret: string): void {
  const messageId = delivery.headers['webhook-id']
  const timestamp = delivery.headers['webhook-timestamp']
  const headerSignature = delivery.headers['webhook-signature']
  expect(messageId, 'webhook-id header must be present').toBeTruthy()
  expect(timestamp, 'webhook-timestamp header must be numeric seconds').toMatch(/^\d+$/)
  expect(headerSignature, 'webhook-signature header must be present').toBeTruthy()
  expect(secret.startsWith('whsec_'), 'secret must start with whsec_').toBe(true)

  const expected = `v1,${createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
    .update(`${messageId}.${timestamp}.${delivery.body}`)
    .digest('base64')}`
  const signatures = (headerSignature ?? '').split(/\s+/).filter(Boolean)
  expect(signatures).toContain(expected)
}

async function fetchRecordedDeliveries(stubUrl: string, hookId: string): Promise<RecordedWebhookDelivery[]> {
  const response = await fetch(`${stubUrl}/__stub/webhooks/${hookId}`)
  expect(response.status).toBe(200)
  return (await response.json()) as RecordedWebhookDelivery[]
}

test.describe('outgoing webhooks', () => {
  test('signs test pings and highlight events, honors 503 Retry-After backoff, and delivers retries', async ({
    page,
    seedUser,
    stubUrl,
    webhookDeliveriesOf,
    makeWebhookRetryDue,
  }) => {
    /** Three asynchronous webhook batches run after NUDGE_DELAY_MS (5s each), so allow 60s total. */
    test.setTimeout(60_000)

    const user = await seedUser()
    await user.signIn(page)

    /** Import field-notes.epub so we can trigger real highlight.created webhook deliveries. */
    await page.goto('/account/books')
    await page.getByLabel('Choose book files').setInputFiles(FIELD_NOTES_EPUB)
    await expect(page.getByRole('button', { name: 'Save to my shelf' })).toBeEnabled()
    await page.getByRole('button', { name: 'Save to my shelf' }).click()
    await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()

    /** Create a webhook pointing to this test's isolated stub receiver endpoint. */
    const hookId = `hook-${randomBytes(6).toString('hex')}`
    const hookUrl = `${stubUrl}/__stub/webhooks/${hookId}`

    await page.goto('/account/webhooks')
    await waitForHydrated(page)
    const addRegion = page.getByRole('region', { name: 'Add a webhook' })
    await addRegion.getByLabel('Address').fill(hookUrl)
    await addRegion.getByLabel('I make a highlight').check()
    await addRegion.getByLabel('Current password').fill(user.password)
    await addRegion.getByRole('button', { name: 'Add webhook' }).click()

    /** Capture the one-time whsec_ signing secret before dismissing it. */
    const secretRegion = page.getByRole('region', { name: 'Your webhook’s secret' })
    await expect(secretRegion).toBeVisible()
    const secret = (await secretRegion.getByText(/^whsec_/).textContent())?.trim() ?? ''
    expect(secret).toMatch(/^whsec_[A-Za-z0-9+/=]+$/)
    await secretRegion.getByRole('link', { name: 'I’ve copied it' }).click()
    await expect(page).toHaveURL(/\/account\/webhooks(?:[?#]|$)/)

    /** Send a synchronous test ping and verify both UI notice and HMAC-SHA256 signature. */
    await page.getByRole('button', { name: /^Send test/ }).click()
    await expect(page.getByText('The test was delivered.')).toBeVisible()

    const afterPing = await fetchRecordedDeliveries(stubUrl, hookId)
    expect(afterPing).toHaveLength(1)
    const pingDelivery = afterPing[0]
    if (!pingDelivery) throw new Error('Expected recorded ping delivery')
    verifyStandardWebhookSignature(pingDelivery, secret)
    const pingPayload: unknown = JSON.parse(pingDelivery.body)
    expect(pingPayload).toMatchObject({ type: 'ping' })

    /** Open the book and create a highlight to trigger an asynchronous highlight.created delivery. */
    await page.goto('/library')
    await page
      .getByRole('link', { name: /Field Notes/ })
      .first()
      .click()
    await page.getByRole('link', { name: 'Start reading' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    const readerUrl = page.url()

    await selectPassage(page, 'Lighthouse keepers begin here.')
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()

    await expect
      .poll(async () => (await fetchRecordedDeliveries(stubUrl, hookId)).length, {
        timeout: 20_000,
        message: 'Waiting for first highlight.created webhook delivery',
      })
      .toBe(2)

    const afterFirstHighlight = await fetchRecordedDeliveries(stubUrl, hookId)
    const firstHighlightDelivery = afterFirstHighlight[1]
    if (!firstHighlightDelivery) throw new Error('Expected first highlight delivery')
    verifyStandardWebhookSignature(firstHighlightDelivery, secret)
    expect(JSON.parse(firstHighlightDelivery.body) as unknown).toMatchObject({
      type: 'highlight.created',
      data: expect.objectContaining({ text: 'Lighthouse keepers begin here.' }),
    })

    /** Confirm /account/webhooks lists "Highlight made" as "Delivered" under "Latest deliveries". */
    await page.goto('/account/webhooks')
    await page.getByText('Latest deliveries').click()
    await expect(page.getByText('Highlight made').first()).toBeVisible()
    await expect(page.getByText('Delivered').first()).toBeVisible()

    /** Queue a single 503 + Retry-After: 90 failure on the stub receiver and create a second highlight. */
    const modeRes = await fetch(`${stubUrl}/__stub/webhooks/${hookId}/mode`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 503, retryAfter: '90', count: 1 }),
    })
    expect(modeRes.status).toBe(200)

    await page.goto(readerUrl)
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    await selectPassage(page, 'river journey winter meadow')
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()

    await expect
      .poll(async () => (await fetchRecordedDeliveries(stubUrl, hookId)).length, {
        timeout: 20_000,
        message: 'Waiting for failed 503 attempt on second highlight',
      })
      .toBe(3)

    const afterFailedAttempt = await fetchRecordedDeliveries(stubUrl, hookId)
    const failedAttempt = afterFailedAttempt[2]
    if (!failedAttempt) throw new Error('Expected recorded 503 delivery attempt')
    verifyStandardWebhookSignature(failedAttempt, secret)

    /** Verify UI shows "Trying again" + "Next try:" and Postgres scheduled next_attempt_at >= 85s ahead. */
    await expect
      .poll(async () => {
        const deliveries = await webhookDeliveriesOf(user.id)
        return deliveries.find((delivery) => delivery.done === null && delivery.lastStatus === 503) ?? null
      })
      .not.toBeNull()

    const deliveriesWhileRetrying = await webhookDeliveriesOf(user.id)
    const retryingRow = deliveriesWhileRetrying.find(
      (delivery) => delivery.done === null && delivery.lastStatus === 503,
    )
    if (!retryingRow) throw new Error('Expected pending 503 delivery row in Postgres')
    const delaySeconds = (retryingRow.nextAttemptAt.getTime() - failedAttempt.receivedAt) / 1000
    expect(
      delaySeconds,
      'next_attempt_at must honor Retry-After: 90 (>= 85s after failed attempt)',
    ).toBeGreaterThanOrEqual(85)

    await page.goto('/account/webhooks')
    await page.getByText('Latest deliveries').click()
    await expect(page.getByText('Trying again')).toBeVisible()
    await expect(page.getByText(/Next try:/)).toBeVisible()

    /** Make the pending retry due now and trigger nudgeWebhooks() by creating a third highlight. */
    await makeWebhookRetryDue(user.id)

    await page.goto(readerUrl)
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    await selectPassage(page, 'garden stone quiet summer')
    await page.getByRole('button', { name: 'Highlight', exact: true }).click()

    /** Wait until the retried delivery (same webhook-id as failedAttempt) succeeds with 200. */
    const retriedMessageId = failedAttempt.headers['webhook-id']
    await expect
      .poll(
        async () => {
          const all = await fetchRecordedDeliveries(stubUrl, hookId)
          return all.filter((delivery) => delivery.headers['webhook-id'] === retriedMessageId).length
        },
        { timeout: 20_000, message: 'Waiting for retried webhook delivery to arrive with 200' },
      )
      .toBe(2)

    const allDeliveries = await fetchRecordedDeliveries(stubUrl, hookId)
    const retryDeliveries = allDeliveries.filter((delivery) => delivery.headers['webhook-id'] === retriedMessageId)
    const succeededRetry = retryDeliveries[1]
    if (!succeededRetry) throw new Error('Expected retry delivery record')
    verifyStandardWebhookSignature(succeededRetry, secret)

    /** Verify both Postgres and /account/webhooks now mark the retried delivery as "Delivered". */
    await expect
      .poll(async () => {
        const rows = await webhookDeliveriesOf(user.id)
        return rows.find((row) => row.id === retryingRow.id)?.done ?? null
      })
      .toBe('delivered')

    await page.goto('/account/webhooks')
    await page.getByText('Latest deliveries').click()
    await expect(page.getByText('Trying again')).toHaveCount(0)
    await expect(page.getByText('Delivered').first()).toBeVisible()
  })
})
