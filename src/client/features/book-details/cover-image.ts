import { type Canvas, canvasBlob, drawToCanvas } from '~/client/features/import/picture-draw'
import { COVER_MIN_SIDE, COVER_QUALITIES, fitWithin } from '~/shared/import/image'
import { COVER_MAX_HEIGHT, COVER_MAX_WIDTH, MAX_COVER_BYTES } from '~/shared/import/limits'

export type DrawnCover = { blob: Blob; width: number; height: number } | { problem: 'unreadable' | 'small' }

async function encodeWithinLimit(canvas: Canvas, width: number, height: number): Promise<DrawnCover> {
  for (const quality of COVER_QUALITIES) {
    const blob = await canvasBlob(canvas, 'image/jpeg', quality).catch(() => null)
    if (!blob) return { problem: 'unreadable' }
    if (blob.type !== 'image/jpeg') {
      return blob.type === 'image/png' && blob.size <= MAX_COVER_BYTES
        ? { blob, width, height }
        : { problem: 'unreadable' }
    }
    if (blob.size <= MAX_COVER_BYTES) return { blob, width, height }
  }
  return { problem: 'unreadable' }
}

export async function drawCover(source: Blob): Promise<DrawnCover> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(source)
  } catch {
    return { problem: 'unreadable' }
  }
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, COVER_MAX_WIDTH, COVER_MAX_HEIGHT)
    if (width < COVER_MIN_SIDE || height < COVER_MIN_SIDE) return { problem: 'small' }
    const canvas = drawToCanvas(bitmap, width, height, true)
    if (!canvas) return { problem: 'unreadable' }
    return await encodeWithinLimit(canvas, width, height)
  } finally {
    bitmap.close()
  }
}
