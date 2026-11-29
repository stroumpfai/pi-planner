"""A new team's colour when nobody chose one (plan-home-page.md, B2)."""

from app.schemas.team import TEAM_COLORS
from app.services.team_colors import least_used_color


def test_the_first_team_gets_the_first_colour() -> None:
    assert least_used_color([]) == "indigo"


def test_the_least_used_colour_wins_ties_by_palette_order() -> None:
    assert least_used_color(["indigo", "pink"]) == "teal"
    assert least_used_color(["teal"]) == "indigo"


def test_eight_teams_differ_and_a_ninth_repeats_the_rarest() -> None:
    picked: list[str] = []
    for _ in TEAM_COLORS:
        picked.append(least_used_color(picked))
    assert sorted(picked) == sorted(TEAM_COLORS)
    assert least_used_color([*picked, "indigo"]) == "teal"
