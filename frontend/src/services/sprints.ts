import { api } from './api'
import type { Sprint, SprintRemovalPreview, SprintRemovalResult, SprintUpdate } from '@/types'

export const sprintsApi = {
  list: (piId: string) =>
    api.get<Sprint[]>(`/pis/${piId}/sprints`).then((r) => r.data),

  update: (sprintId: string, body: SprintUpdate) =>
    api.patch<Sprint>(`/sprints/${sprintId}`, body).then((r) => r.data),

  /** One `manual` team's budget for the sprint; the sprint's Available is the sum (ADR 0028). */
  setTeamAvailable: (sprintId: string, teamId: string, available: number) =>
    api.put<Sprint>(`/sprints/${sprintId}/team-available/${teamId}`, { available }).then((r) => r.data),

  /** Append one empty sprint after the PI's last (plan-sprint-cadence.md, D3). */
  add: (piId: string) =>
    api.post<Sprint>(`/pis/${piId}/sprints`).then((r) => r.data),

  /** The groups removing the last sprint would unschedule, and whether it may. */
  removalPreview: (piId: string) =>
    api.get<SprintRemovalPreview>(`/pis/${piId}/sprints/last/removal-preview`).then((r) => r.data),

  /** Remove the PI's last sprint; drafts only (409 PI_NOT_DRAFT). */
  removeLast: (piId: string) =>
    api.delete<SprintRemovalResult>(`/pis/${piId}/sprints/last`).then((r) => r.data),
}
