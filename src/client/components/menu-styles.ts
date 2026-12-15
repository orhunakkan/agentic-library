/**
 * The classes of the app's drop-down menus, apart from any one of them, so a menu that isn't the player's doesn't import
 * the player with them.
 */

export const menuPopup =
  'max-h-[var(--available-height)] w-[min(320px,calc(100vw-24px))] origin-[var(--transform-origin)] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-1.5 text-ink shadow-[0_30px_60px_-30px_rgb(0_0_0/0.6)] outline-none transition duration-150 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0'

/** `menuPopup` for a menu of a few short choices. It replaces the width, as two would leave it to the stylesheet's order. */
export const narrowMenuPopup = menuPopup.replace('w-[min(320px,calc(100vw-24px))]', 'w-[min(240px,calc(100vw-24px))]')

export const menuItem =
  'flex min-h-11 cursor-default items-center gap-3 rounded-xl px-3 py-2 text-[14.5px] outline-none select-none data-highlighted:bg-panel'
