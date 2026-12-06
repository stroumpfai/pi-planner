import { useDroppable } from '@dnd-kit/core'
import type { CSSProperties, ReactNode } from 'react'
import type { BoardAreaData } from '@/utils/boardDrop'

interface Props {
  readonly children: ReactNode
  readonly className?: string
  readonly style?: CSSProperties
}

/**
 * The PI board's content, registered as the board area: a target that takes no
 * drop, so that a feature dragged from the backlog over a spot that refuses it
 * still auto-scrolls the board (see BoardAreaData).
 */
export function BoardScrollSurface({ children, className, style }: Props) {
  const { setNodeRef } = useDroppable({ id: 'board-area', data: { type: 'boardarea' } satisfies BoardAreaData })
  return (
    <div ref={setNodeRef} className={className} style={style}>
      {children}
    </div>
  )
}
