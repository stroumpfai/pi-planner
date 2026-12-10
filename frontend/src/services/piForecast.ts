import { api } from './api'
import type { PIForecast } from '@/types'

/**
 * The PI forecast modal's data (spec/pi-plan-baseline.md §2).
 *
 * `get` is a read for every role. `savePlan` is *Save plan again*: editor, edit
 * lock held, PI in progress; it answers with the whole forecast, saved plan included.
 */
export const piForecastApi = {
  get: (piId: string) => api.get<PIForecast>(`/pis/${piId}/forecast`).then((r) => r.data),
  savePlan: (piId: string) =>
    api.post<PIForecast>(`/pis/${piId}/plan-baseline`).then((r) => r.data),
}
