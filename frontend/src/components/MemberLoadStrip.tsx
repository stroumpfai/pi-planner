import { overAllocated } from '@/utils/memberLoads'
import type { MemberLoad } from '@/types'

interface Props {
  readonly loads: readonly MemberLoad[]
  /** The team's bar colour for a member within contract (`teamColor(…).bar`). */
  readonly barClass: string
}

/**
 * One bar per member who counts towards capacity, amber and taller when the
 * member is over 100% (ADR 0009: load is per member, never the shares summed).
 *
 * Deliberately wordless — the team page names who carries what. The strip only
 * has to make an overcommitted team stand out on the home page.
 */
export function MemberLoadStrip({ loads, barClass }: Props) {
  if (loads.length === 0) return null
  const over = overAllocated(loads).length
  const within = loads.length - over
  const label = `Member loads: ${within} within contract${over > 0 ? `, ${over} over` : ''}`
  return (
    <div role="img" aria-label={label} title={label} className="flex items-end gap-0.5 h-4 shrink-0">
      {loads.map((load) => (
        <span
          key={load.member_id}
          className={`w-1.5 rounded-sm ${load.share_pct > 100 ? 'h-4 bg-amber-400 dark:bg-amber-500' : `h-3 ${barClass}`}`}
        />
      ))}
    </div>
  )
}
