import { Menu } from '@base-ui/react/menu'
import { useLingui } from '@lingui/react/macro'
import { Moon } from 'lucide-react'
import { menuItem, menuPopup } from '~/client/components/menu-styles'
import { MenuRadioCheck, pill, SHEET_MENU_POSITIONER } from './PlayerFrames'
import { usePlayer } from './PlayerProvider'
import { choiceLabel, label, type Part, SLEEP_CHOICES, type SleepChoice } from './sleep'

export function SleepMenu({ part }: { part: Part }) {
  const { t } = useLingui()
  const { sleep, sleepChoice, setSleep } = usePlayer()
  const timer = label(sleep, part)
  return (
    <Menu.Root>
      <Menu.Trigger className={pill} data-testid="player-sleep">
        <Moon className="size-4" aria-hidden />
        {timer ? t(timer) : t`Sleep timer`}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner {...SHEET_MENU_POSITIONER}>
          <Menu.Popup aria-label={t`Sleep timer`} className={menuPopup}>
            <Menu.RadioGroup value={sleepChoice} onValueChange={(value: SleepChoice) => setSleep(value)}>
              {SLEEP_CHOICES.map((choice) => (
                <Menu.RadioItem
                  key={String(choice)}
                  value={choice}
                  closeOnClick
                  className={menuItem}
                  data-testid="player-sleep-choice"
                  data-key={String(choice)}
                >
                  <MenuRadioCheck />
                  {t(choiceLabel(choice, part))}
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
