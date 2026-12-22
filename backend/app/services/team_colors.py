"""Which colour a new team gets when nobody chose one.

The least-used colour of the palette, ties going to palette order — so the first
twelve teams all differ, and a thirteenth repeats the colour fewest teams share.
"""

from collections import Counter

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.team import Team
from app.schemas.team import TEAM_COLORS

# Two keys were renamed once the palette was retuned (ADR 0029): the colours they
# name are an ochre and an olive. The API and MCP take the new keys only, and the
# stored ones were migrated (d4e5f6a7b9c1). A team file exported before the rename
# still says the old key, and must come back in the colour it was exported with —
# this map is the only place the old names live on.
LEGACY_TEAM_COLORS: dict[str, str] = {"amber": "ochre", "lime": "olive"}


def least_used_color(in_use: list[str]) -> str:
    counts = Counter(in_use)
    return min(TEAM_COLORS, key=lambda color: (counts[color], TEAM_COLORS.index(color)))


async def pick_team_color(db: AsyncSession) -> str:
    return least_used_color(list((await db.execute(select(Team.color))).scalars()))


async def resolve_team_color(db: AsyncSession, requested: object) -> str:
    """The colour asked for if the palette has it, else a fresh pick.

    A create that names no colour, and a team file exported before teams had colours
    (or naming one this version doesn't know), both get the least-used colour. A
    file naming a colour by the key it had before the rename gets that colour.
    """
    if isinstance(requested, str):
        color = LEGACY_TEAM_COLORS.get(requested, requested)
        if color in TEAM_COLORS:
            return color
    return await pick_team_color(db)
