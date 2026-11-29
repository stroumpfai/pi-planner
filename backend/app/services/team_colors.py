"""Which colour a new team gets when nobody chose one.

The least-used colour of the palette, ties going to palette order — so the first
eight teams all differ, and a ninth repeats the colour fewest teams share.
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
