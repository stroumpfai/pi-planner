import type { ReactElement, ReactNode } from 'react'
import * as Tooltip from '@radix-ui/react-tooltip'

interface Props {
  /** What the tooltip says. */
  readonly content: ReactNode
  /** The element hovered or focused; it must accept a ref and DOM props. */
  readonly children: ReactElement
  readonly side?: 'top' | 'right' | 'bottom' | 'left'
}

/**
 * A styled tooltip that appears after 200 ms, where the browser's `title` takes
 * about a second and looks like part of the operating system, not of the app.
 * Same look as the PI timeline's event tooltips.
 */
export function Hint({ content, children, side = 'top' }: Props) {
  return (
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side={side}
            sideOffset={6}
            collisionPadding={8}
            className="z-50 max-w-[280px] rounded-md bg-gray-900 dark:bg-gray-700 px-3 py-2 text-xs leading-snug text-gray-50 shadow-lg"
          >
            {content}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  )
}
