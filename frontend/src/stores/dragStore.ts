import { create } from 'zustand'

type DraggingType = 'feature' | 'pbi' | 'group' | 'swimline'

/** Where a story or group drag is confined: it can never leave its swimlane. */
export interface DragLane {
  readonly laneId: string
  readonly featureId: string
}

interface DragState {
  draggingId: string | null
  draggingType: DraggingType | null
  /**
   * The swimlane a story/group drag is bound to, or null when nothing is being
   * dragged or the drag can cross swimlanes (features, swimlanes). Drives the
   * other lanes' dimming and the vertical auto-scroll switch.
   */
  laneId: string | null
  /** The feature whose zone a dragged story or group can return to. */
  featureId: string | null
  setDragging: (id: string, type: DraggingType, lane?: DragLane) => void
  clearDragging: () => void
}

export const useDragStore = create<DragState>((set) => ({
  draggingId: null,
  draggingType: null,
  laneId: null,
  featureId: null,
  setDragging: (id, type, lane) =>
    set({ draggingId: id, draggingType: type, laneId: lane?.laneId ?? null, featureId: lane?.featureId ?? null }),
  clearDragging: () => set({ draggingId: null, draggingType: null, laneId: null, featureId: null }),
}))
