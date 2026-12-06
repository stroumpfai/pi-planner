"""Placement IDs a client sends must belong to the item's own project.

A feature or story is placed by IDs the request carries: a PI, a swimlane, a group.
Unchecked, any of them could name another project's board, and the edit lock, which
guards only the item's own project, would not cover the project actually written to
(security audit #4). Each lookup here answers 404 for an ID of another project, as
the carry route does, so an ID's existence elsewhere is not revealed.
"""

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.group import Group
from app.models.pbi import PBI
from app.models.pi import PI
from app.models.swimline import Swimline


def _not_found(what: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"{what} not found")


async def pi_in_project(db: AsyncSession, pi_id: str, project_id: str) -> PI:
    pi = await db.get(PI, pi_id)
    if pi is None or pi.project_id != project_id:
        raise _not_found("PI")
    return pi


async def swimline_in_project(db: AsyncSession, swimline_id: str, project_id: str) -> Swimline:
    swimline = await db.get(Swimline, swimline_id)
    if swimline is None:
        raise _not_found("Swimline")
    await pi_in_project(db, swimline.pi_id, project_id)
    return swimline


async def group_of_story(db: AsyncSession, group_id: str, pbi: PBI) -> Group:
    """A story joins only a group of its own feature: that is what a group is."""
    group = await db.get(Group, group_id)
    if group is None:
        raise _not_found("Group")
    if group.feature_system_id != pbi.parent_feature_system_id:
        swimline = await db.get(Swimline, group.swimline_id)
        pi = await db.get(PI, swimline.pi_id) if swimline else None
        if pi is None or pi.project_id != pbi.project_id:
            raise _not_found("Group")
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={
                "error": "GROUP_NOT_IN_FEATURE",
                "message": "A story can only join a group of its own feature",
            },
        )
    return group
