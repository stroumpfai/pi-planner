"""Which colour a new team gets when nobody chose one.

The least-used colour of the palette, ties going to palette order — so the first
twelve teams all differ, and a thirteenth repeats the colour fewest teams share.
"""

from collections import Counter

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.team import Team
from app.schemas.team import TEAM_COLORS


def least_used_color(in_use: list[str]) -> str:
    counts = Counter(in_use)
    return min(TEAM_COLORS, key=lambda color: (counts[color], TEAM_COLORS.index(color)))


async def pick_team_color(db: AsyncSession) -> str:
    return least_used_color(list((await db.execute(select(Team.color))).scalars()))


async def resolve_team_color(db: AsyncSession, requested: object) -> str:
    """The colour asked for if the palette has it, else a fresh pick.

    A create that names no colour, and a team file exported before teams had colours
    (or naming one this version doesn't know), both get the least-used colour.
    """
    if isinstance(requested, str) and requested in TEAM_COLORS:
        return requested
    return await pick_team_color(db)
