/**
 * Every corner of the Folded F's rectangles, and each point its paths move or draw a line to, in grid units. Rectangles
 * without an x and y, such as the tile behind the F, are left out.
 */
export function logoPoints(svg: string): [number, number][] {
  const points: [number, number][] = []
  for (const rect of svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)) {
    const [x, y, w, h] = rect.slice(1).map(Number) as [number, number, number, number]
    points.push([x, y], [x + w, y], [x, y + h], [x + w, y + h])
  }
  for (const path of svg.matchAll(/<path d="([^"]+)"/g)) {
    for (const pair of (path[1] ?? '').matchAll(/([HV])([\d.]+)|(-?[\d.]+)[ ,](-?[\d.]+)/g)) {
      if (pair[3] !== undefined) points.push([Number(pair[3]), Number(pair[4])])
    }
  }
  return points
}
