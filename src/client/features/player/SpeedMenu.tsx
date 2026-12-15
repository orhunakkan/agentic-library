import { Menu } from '@base-ui/react/menu'
import { useLingui } from '@lingui/react/macro'
import { Check } from 'lucide-react'
import { useId } from 'react'
import { menuItem, menuPopup } from '~/client/components/menu-styles'
import { pill } from './PlayerFrames'
import { speedsUpTo, speedText } from './speed'

/**
 * The speed of read aloud or an audiobook, chosen from 0.75× up to `max` (default 4×). `note`, when given, is a line
 * under the speeds, which the menu also gives as its description to a screen reader.
 */
export function SpeedMenu({
  speed,
  onChange,
  max = 4,
  note,
}: {
  speed: number
  onChange: (speed: number) => void
  max?: number
  note?: string | null
}) {
  const { t } = useLingui()
  const noteId = useId()
  const shown = speedText(speed)
  const text = t`Speed ${shown}x`
  const choices = speedsUpTo(max)
  return (
    <Menu.Root>
      <Menu.Trigger className={pill} aria-label={text} data-testid="player-speed">
        {text}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align="start" sideOffset={8} collisionPadding={12} className="z-[100]">
          <Menu.Popup aria-label={t`Speed`} aria-describedby={note ? noteId : undefined} className={menuPopup}>
            <Menu.RadioGroup value={speed} onValueChange={(value: number) => onChange(value)}>
              {choices.map((choice) => (
                <Menu.RadioItem
                  key={choice}
                  value={choice}
                  closeOnClick
                  className={menuItem}
                  data-testid="player-speed-choice"
                  data-key={String(choice)}
                >
                  <span className="grid size-4 place-items-center">
                    <Menu.RadioItemIndicator>
                      <Check className="size-4 text-accent" aria-hidden />
                    </Menu.RadioItemIndicator>
                  </span>
                  {choice}×
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            {note && (
              <p id={noteId} className="px-3 pt-2 pb-1.5 text-[13px] text-muted" data-testid="player-speed-note">
                {note}
              </p>
            )}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
