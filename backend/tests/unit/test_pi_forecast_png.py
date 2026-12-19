"""The forecast image's figures, ported from the modal's rules (spec/png-export.md §3).

The cases mirror `frontend/src/utils/__tests__/piForecast.test.ts` and the modal's tests,
so the image and the modal cannot drift apart unnoticed.
"""
from datetime import date, datetime, timezone

import pytest

from app.schemas.pi_forecast import (
    PIForecastAchieved,
    PIForecastResponse,
    PIForecastSprint,
    PIForecastTeam,
    PIForecastTeamSprint,
    PIPlanBaselineResponse,
    PIPlanBaselineTeam,
)
from app.services.pi_forecast_png import (
    Block,
    Cell,
    Row,
    change,
    half_up,
    load,
    planning_block,
    render_forecast_png,
    share_range,
    share_text,
    sprint_label,
    sum_known,
    table_lines,
)


def _team(pct: int, pd: float, forecast: float | None, **extra: object) -> PIForecastTeamSprint:
    return PIForecastTeamSprint(share_pct=pct, available_pd=pd, forecast=forecast, **extra)


def _data(**overrides: object) -> PIForecastResponse:
    """PI 09 over three sprints, the first closed, the second running, the third ahead.
    Saved at the start with 40 + 42 + 42 forecast; since then S3's fell to 39, its share to 70."""
    base = PIForecastResponse(
        pi_id="pi-1",
        project_id="proj-1",
        pi_state="in_progress",
        effort_unit="SP",
        last_csv_import_at=datetime(2026, 12, 8, 14, 32, tzinfo=timezone.utc),
        sprints=[
            PIForecastSprint(sprint_id=f"s{n}", sprint_number=n, label=f"Sprint {n}",
                             start_date=date(2026, 11, 2), end_date=date(2026, 11, 13), status=status)
            for n, status in ((1, "closed"), (2, "running"), (3, "future"))
        ],
        plan=[38, 45, None],
        achieved=[PIForecastAchieved(achieved=35, committed=28, uncommitted=7), None, None],
        teams=[PIForecastTeam(team_id="t1", team_name="ISK", forecast_sprints=3,
                              live=[_team(80, 43, 40), _team(80, 46, 42), _team(70, 40.3, 39)], basis=None)],
        baseline=PIPlanBaselineResponse(
            saved_at=datetime(2026, 11, 2, 9, tzinfo=timezone.utc), saved_by="alice", trigger="pi_started",
            plan=[38, 42, 30],
            teams=[PIPlanBaselineTeam(team_id="t1", team_name="ISK",
                                      sprints=[_team(80, 43, 40), _team(80, 46, 42), _team(80, 44, 42)])],
        ),
    )
    return base.model_copy(update=overrides)


# ── the ported rules ─────────────────────────────────────────────────────────


@pytest.mark.parametrize(("value", "decimals", "expected"), [
    (0.125, 2, "0.13"), (2.5, 0, "3"), (40.25, 1, "40.3"), (-2.5, 0, "-2"), (7, 1, "7.0"),
])
def test_half_up_sends_a_written_half_up(value: float, decimals: int, expected: str) -> None:
    assert half_up(value, decimals) == expected


def test_null_is_never_zero() -> None:
    assert sum_known([None, None]) is None
    assert sum_known([None, 0]) == 0
    assert sum_known([1, None, 2.5]) == 3.5


def test_load_needs_a_forecast_above_zero() -> None:
    assert load(30, 40) == 0.75
    assert load(None, 40) is None
    assert load(30, None) is None
    assert load(30, 0) is None


def test_a_change_counts_only_in_the_displayed_precision() -> None:
    assert change(39, 42, 0) == -3
    assert change(42.4, 42, 0) is None  # rounds to the same figure
    assert change(40.3, 44, 1) == pytest.approx(-3.7)
    assert change(None, 42, 0) is None
    assert change(42, None, 0) is None


def test_a_share_reads_percent_days_or_rest() -> None:
    assert share_text(_team(80, 1, 1)) == "80"
    assert share_text(_team(80, 1, 1, share_days=2.0)) == "2 d"
    assert share_text(_team(80, 1, 1, share_days=2.5)) == "2.5 d"
    assert share_text(_team(80, 1, 1, remaining=True)) == "rest"
    assert share_text(None) is None


def test_the_pi_share_is_one_value_or_the_range() -> None:
    assert share_range([_team(80, 1, 1), None, _team(80, 1, 1)]) == "80"
    assert share_range([_team(80, 1, 1), _team(70, 1, 1)]) == "70–80"
    assert share_range([_team(80, 1, 1, remaining=True), _team(80, 1, 1, share_days=2)]) == "rest, 2 d"
    assert share_range([None]) is None


def test_the_sprint_label_truncates_the_pi_never_the_number() -> None:
    assert sprint_label("PI 09", 2) == "PI 09.2"
    assert sprint_label("Release train 2026 H2", 3) == "Release tra….3"


@pytest.mark.parametrize(("state", "baseline", "source"), [
    ("draft", True, "live"),  # a draft reads live, even with a plan saved before
    ("in_progress", True, "saved"),
    ("in_progress", False, "live"),
    ("closed", False, "none"),
])
def test_where_the_planning_block_reads_from(state: str, baseline: bool, source: str) -> None:
    data = _data(pi_state=state) if baseline else _data(pi_state=state, baseline=None)
    assert planning_block(data).source == source


def test_the_planning_block_of_a_saved_plan() -> None:
    block = planning_block(_data())
    assert block.plan == [38, 42, 30]
    assert block.forecast == [40, 42, 42]


# ── the table ────────────────────────────────────────────────────────────────


def _row(lines: list[Block | Row], label: str, nth: int = 0) -> Row:
    return [line for line in lines if isinstance(line, Row) and line.label == label][nth]


def _blocks(lines: list[Block | Row]) -> list[Block]:
    return [line for line in lines if isinstance(line, Block)]


def test_the_forecast_block_shows_the_change_since_the_save() -> None:
    lines = table_lines(_data(), planning_block(_data()), provenance=True)
    share = _row(lines, "Share of team [%]")
    assert [c.over for c in share.cells] == [False, False, True]
    forecast = _row(lines, "Forecast [SP]")
    assert forecast.strong
    assert forecast.cells[2] == Cell("39", change=-3, change_decimals=0)
    assert forecast.total == Cell("121", change=-3, change_decimals=0)


def test_the_planning_block_loads_the_plan_against_the_saved_forecast() -> None:
    lines = table_lines(_data(), planning_block(_data()), provenance=True)
    assert [c.text for c in _row(lines, "Plan [SP]").cells] == ["38", "42", "30"]
    loads = _row(lines, "Load [%]")
    assert [c.text for c in loads.cells] == ["95%", "100%", "71%"]
    assert loads.total.text == "89%"


def test_a_load_over_the_forecast_is_marked() -> None:
    data = _data(pi_state="draft")  # live: S2 plans 45 against 42
    loads = _row(table_lines(data, planning_block(data), provenance=True), "Load [%]")
    assert loads.cells[1] == Cell("107%", over=True)


def test_done_counts_closed_sprints_only() -> None:
    lines = table_lines(_data(), planning_block(_data()), provenance=True)
    achieved = _row(lines, "Achieved [SP]")
    assert [c.text for c in achieved.cells] == ["35", None, None]
    assert achieved.total.text == "35"


def test_provenance_tags_name_each_source() -> None:
    blocks = _blocks(table_lines(_data(), planning_block(_data()), provenance=True))
    assert [(b.title, b.tags) for b in blocks] == [
        ("Forecast", [("Live · change since the plan was saved", "blue")]),
        ("PI Planning", [("Saved 02.11.2026 · PI started · by alice", "green")]),
        ("Done", [("Live · last CSV import 08.12.2026 14:32 UTC", "blue")]),
    ]


def test_without_provenance_only_the_facts_stay() -> None:
    data = _data(teams=[], baseline=None, pi_state="closed")
    blocks = _blocks(table_lines(data, planning_block(data), provenance=False))
    assert [(b.title, b.tags) for b in blocks] == [
        ("Forecast", [("No team serves this project", "gray")]),
        ("PI Planning", [("No plan saved", "gray")]),
        ("Done", []),
    ]


def test_one_forecast_block_per_team() -> None:
    first = _data().teams[0]
    second = first.model_copy(update={"team_id": "t2", "team_name": "Core"})
    data = _data(teams=[first, second], pi_state="draft")
    titles = [b.title for b in _blocks(table_lines(data, planning_block(data), provenance=True))]
    assert titles == ["Forecast · ISK", "Forecast · Core", "PI Planning", "Done"]


# ── the image ────────────────────────────────────────────────────────────────


def _size(png: bytes) -> tuple[int, int]:
    import io

    from PIL import Image

    image = Image.open(io.BytesIO(png))
    return image.size


def test_the_summary_panel_widens_the_image() -> None:
    plain = render_forecast_png(_data(), "PI 09")
    with_panel = render_forecast_png(_data(), "PI 09", show_summary=True)
    assert plain.startswith(b"\x89PNG")
    assert _size(with_panel)[0] > _size(plain)[0]


def test_the_export_date_adds_a_footer() -> None:
    plain = render_forecast_png(_data(), "PI 09")
    dated = render_forecast_png(_data(), "PI 09", show_export_date=True)
    assert _size(dated)[1] > _size(plain)[1]


def test_provenance_changes_the_image() -> None:
    assert render_forecast_png(_data(), "PI 09") != render_forecast_png(_data(), "PI 09", show_provenance=False)


def test_a_pi_with_nothing_known_still_renders() -> None:
    data = _data(teams=[], baseline=None, pi_state="draft", plan=[None] * 3, achieved=[None] * 3,
                 last_csv_import_at=None)
    assert render_forecast_png(data, "PI 09", show_summary=True).startswith(b"\x89PNG")


def test_the_planning_block_is_named_by_the_projects_term() -> None:
    from app.services.increment_term import IncrementTerm

    lines = table_lines(_data(), planning_block(_data()), provenance=True, term=IncrementTerm("Quarter", "Quarters"))
    assert "Quarter Planning" in [b.title for b in _blocks(lines)]
