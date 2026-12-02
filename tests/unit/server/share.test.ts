import { describe, expect, it, vi } from 'vitest'
import { handleSharePost } from '~/server/share'

/** A shared file's upload, as a stream that records whether anything pulled from it or cancelled it. */
function upload() {
  const seen = { pulled: false, cancelled: false }
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      seen.pulled = true
      controller.enqueue(new TextEncoder().encode('book bytes'))
      controller.close()
    },
    cancel() {
      seen.cancelled = true
    },
  })
  const request = new Request('https://folio.example/share', {
    method: 'POST',
    headers: { 'content-type': 'multipart/form-data; boundary=x' },
    body,
    duplex: 'half',
  } as RequestInit)
  const reads = [vi.spyOn(request, 'formData'), vi.spyOn(request, 'arrayBuffer'), vi.spyOn(request, 'text')]
  return { request, seen, reads }
}

describe('handleSharePost', () => {
  it('sends the reader to the share page’s no-worker note without reading the upload', async () => {
    const { request, seen, reads } = upload()
    const response = await handleSharePost(request)
    expect(response.status).toBe(303)
    expect(response.headers.get('location')).toBe('/share?problem=no-worker')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(seen.pulled).toBe(false)
    expect(seen.cancelled).toBe(true)
    for (const read of reads) expect(read).not.toHaveBeenCalled()
  })

  it('answers the same for a share with no body', async () => {
    const response = await handleSharePost(new Request('https://folio.example/share', { method: 'POST' }))
    expect(response.headers.get('location')).toBe('/share?problem=no-worker')
  })
})
