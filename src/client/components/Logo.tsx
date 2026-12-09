import { Link } from '@tanstack/react-router'
import { cn } from '~/client/lib/cn'
import { SITE_NAME } from '~/shared/lib/site'
import { FOLDED_F, ICON_GRID, ICON_LIME, TILE_RADIUS } from '~/shared/pwa/app-icon'

/** The app icon's Folded F on its rounded lime tile, the same drawing as the tab icon. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox={`0 0 ${ICON_GRID} ${ICON_GRID}`} aria-hidden="true" className={cn('size-7 shrink-0', className)}>
      <rect width={ICON_GRID} height={ICON_GRID} rx={TILE_RADIUS} fill={ICON_LIME} />
      {FOLDED_F.map((shape) =>
        shape.kind === 'rect' ? (
          <rect
            key={`${shape.x},${shape.y}`}
            x={shape.x}
            y={shape.y}
            width={shape.width}
            height={shape.height}
            rx={shape.rx}
            fill={shape.fill}
          />
        ) : (
          <path key={shape.d} d={shape.d} fill={shape.fill} fillOpacity={shape.fillOpacity} />
        ),
      )}
    </svg>
  )
}

export function BrandLink({ onClick }: { onClick?: () => void }) {
  return (
    <Link
      to="/library"
      onClick={onClick}
      data-testid="brand-link"
      className="flex min-h-11 items-center gap-2.5 rounded-xl px-2 font-display text-[22px] font-bold tracking-[-0.02em] text-ink"
    >
      <Logo />
      {SITE_NAME}
    </Link>
  )
}
