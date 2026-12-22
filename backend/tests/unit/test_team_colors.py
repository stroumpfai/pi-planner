"""A new team's colour when nobody chose one (plan-home-page.md, B2)."""

from app.schemas.team import MAX_TEAMS_PER_PROJECT, TEAM_COLORS
from app.services.team_colors import LEGACY_TEAM_COLORS, least_used_color


def test_the_first_team_gets_the_first_colour() -> None:
    assert least_used_color([]) == "indigo"


def test_the_least_used_colour_wins_ties_by_palette_order() -> None:
    assert least_used_color(["indigo", "pink"]) == "teal"
    assert least_used_color(["teal"]) == "indigo"


def test_the_palette_has_a_colour_for_each_team_a_project_can_take() -> None:
    assert len(TEAM_COLORS) == MAX_TEAMS_PER_PROJECT == 12
    assert len(set(TEAM_COLORS)) == 12


def test_the_original_eight_are_handed_out_first_in_their_old_order() -> None:
    # The four new keys were appended, so an installation's first eight teams get
    # the colours they got before the palette grew.
    picked: list[str] = []
    for _ in range(8):
        picked.append(least_used_color(picked))
    assert picked == ["indigo", "teal", "pink", "ochre", "sky", "violet", "olive", "rose"]
    assert list(TEAM_COLORS[8:]) == ["green", "orange", "wine", "slate"]


def test_twelve_teams_differ_and_a_thirteenth_repeats_the_rarest() -> None:
    picked: list[str] = []
    for _ in TEAM_COLORS:
        picked.append(least_used_color(picked))
    assert picked == list(TEAM_COLORS)
    assert least_used_color([*picked, "indigo"]) == "teal"


def test_the_renamed_keys_map_onto_the_palette_and_are_not_in_it() -> None:
    # A team file from before the rename names the old key (ADR 0029).
    assert LEGACY_TEAM_COLORS == {"amber": "ochre", "lime": "olive"}
    assert set(LEGACY_TEAM_COLORS.values()) <= set(TEAM_COLORS)
    assert not set(LEGACY_TEAM_COLORS) & set(TEAM_COLORS)
