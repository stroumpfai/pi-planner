"""A PI's sprints as the API returns them: budget, load, and each team's part of both.

One builder for every route that returns a sprint, so the list, a sprint edit
and a team's typed value all describe the sprint the same way (ADR 0028).
"""

from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.sprint import Sprint
from app.schemas.sprint import SprintResponse, SprintTeamAvailableResponse
from app.services.effort import sprint_efforts_for_pi, sprint_owner_efforts
from app.services.ownership import project_teams
from app.services.sprint_available import last_pushed_at, team_pushed_at, team_value


async def sprint_responses(
    db: AsyncSession, project_id: str, pi_id: str, sprints: Sequence[Sprint]
) -> list[SprintResponse]:
    efforts = await sprint_efforts_for_pi(db, pi_id)
    by_owner = await sprint_owner_efforts(db, pi_id)
    teams = await project_teams(db, project_id)
    default = next((a.team_id for a, _ in teams if a.is_default), None)
    serving = {team.system_id for _, team in teams}

    responses: list[SprintResponse] = []
    for sprint in sprints:
        index = sprint.sprint_index or 0
        loads: dict[str | None, float] = {}
        for (sprint_index, owner), effort in by_owner.items():
            if sprint_index != index:
                continue
            # An owner no longer assigned cannot happen through the API — removing
            # an assignment clears it — but would count as unowned, not vanish.
            team_id = owner if owner in serving else default
            loads[team_id] = loads.get(team_id, 0.0) + effort
        responses.append(
            SprintResponse.model_validate(sprint).model_copy(update={
                "effort": efforts.get(index, 0),
                "available_pushed_at": last_pushed_at(sprint),
                "team_available": [
                    SprintTeamAvailableResponse(
                        team_id=team.system_id,
                        team_name=team.name,
                        color=team.color,
                        available=team_value(sprint, assignment.system_id),
                        available_source=assignment.available_source,
                        pushed_at=team_pushed_at(sprint, assignment.system_id),
                        load=loads.get(team.system_id, 0.0),
                    )
                    for assignment, team in teams
                ],
                "unowned_load": loads.get(None, 0.0),
            })
        )
    return responses


async def sprint_response(db: AsyncSession, project_id: str, sprint: Sprint) -> SprintResponse:
    return (await sprint_responses(db, project_id, sprint.pi_id, [sprint]))[0]
