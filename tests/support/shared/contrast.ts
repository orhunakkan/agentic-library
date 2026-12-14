/** A colour as its red, green and blue channels, 0 to 255, as app.css writes its tokens. */
export type Rgb = [number, number, number]

/** The channels of a `#rrggbb` colour. */
export function hexRgb(hex: string): Rgb {
  return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16)) as Rgb
}

/** The WCAG relative luminance of a colour. */
export function luminance([red, green, blue]: Rgb): number {
  const linear = (channel: number) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
}

/** The WCAG contrast ratio of two colours, from 1 to 21, whichever is lighter. */
export function contrast(first: Rgb, second: Rgb): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a) as [number, number]
  return (lighter + 0.05) / (darker + 0.05)
}

/** The colour `top` shows at opacity `alpha` (0 to 1) over `bottom`, as the browser paints `rgb(top / alpha)`. */
export function blend(top: Rgb, bottom: Rgb, alpha: number): Rgb {
  return top.map((channel, i) => channel * alpha + (bottom[i] as number) * (1 - alpha)) as Rgb
}
