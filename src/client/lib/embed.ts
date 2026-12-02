/**
 * Whether the page is shown embedded in another site's iframe: the boot script (`boot-script.ts`) sets
 * `data-embed="on"` on `<html>` before the first paint when the address carries `?iframe=true`. Browser only.
 */
export function isEmbedded(): boolean {
  return document.documentElement.dataset.embed === 'on'
}
