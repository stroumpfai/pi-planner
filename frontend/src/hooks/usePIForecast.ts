import { useQueryClient, useQuery } from '@tanstack/react-query'
import { useMutation } from '@/hooks/useMutation'
import { piForecastApi } from '@/services/piForecast'

/**
 * `['pi-forecast']` is the prefix `useSSE` invalidates: every project write that
 * can move a plan, an achieved figure or the saved plan refetches it.
 */
export const piForecastKey = (piId: string) => ['pi-forecast', piId] as const

/** The live forecast, plan and achieved of one PI, and its saved plan. */
export const usePIForecast = (piId: string, enabled = true) =>
  useQuery({
    queryKey: piForecastKey(piId),
    queryFn: () => piForecastApi.get(piId),
    enabled: enabled && piId !== '',
  })

/** *Save plan again*: replaces the saved plan with the one on the board now. */
export const useSavePIPlan = (piId: string, projectId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => piForecastApi.savePlan(piId),
    onSuccess: (data) => {
      qc.setQueryData(piForecastKey(piId), data)
      // The save replaced the plan's snapshot.
      qc.invalidateQueries({ queryKey: ['snapshots', projectId] })
    },
  })
}
