"""A project's cadence meeting the features that existed before it (plan-test-cadence.md §3.1).

Each cadence rule is tested where it was written (ADR 0026, `test_add_remove_sprint.py`,
`test_sprint_length.py`, …). These tests watch the seams: an increment of 6 or 11
sprints, or one that just gained or lost a sprint, going through CSV placement, the
team calendar and push, the edit lock, the snapshot diff, Achievement, the export file
names and the saved plan.
"""
import html
from datetime import date, timedelta
from typing import Any

import pytest
from httpx import AsyncClient

from tests.integration.test_team_achievement import Board, _achievement, _row

_TEAMS = "/api/v1/teams"
QUARTER = "Planner\\Q1"


# ── helpers ───────────────────────────────────────────────────────────────────

async def _project(client: AsyncClient, name: str, **body: Any) -> dict[str, Any]:
    resp = await client.post("/api/v1/projects/", json={"name": name, **body})
    assert resp.status_code == 201, resp.text
    return dict(resp.json())


async def _pi(client: AsyncClient, project_id: str, name: str, **body: Any) -> dict[str, Any]:
    resp = await client.post(f"/api/v1/projects/{project_id}/pis", json={"name": name, **body})
    assert resp.status_code == 201, resp.text
    return dict(resp.json())


async def _sprints(client: AsyncClient, pi_id: str) -> list[dict[str, Any]]:
    sprints = (await client.get(f"/api/v1/pis/{pi_id}/sprints")).json()
    return sorted(sprints, key=lambda s: s["sprint_index"])


async def _date_sprints(client: AsyncClient, pi_id: str, dates: list[tuple[date, date]]) -> None:
    for sprint, (start, end) in zip(await _sprints(client, pi_id), dates, strict=True):
        resp = await client.patch(
            f"/api/v1/sprints/{sprint['system_id']}",
            json={"start_date": start.isoformat(), "end_date": end.isoformat()},
        )
        assert resp.status_code == 200, resp.text


async def _set_state(client: AsyncClient, pi_id: str, state: str) -> None:
    resp = await client.patch(f"/api/v1/pis/{pi_id}", json={"state": state})
    assert resp.status_code == 200, resp.text


def _fortnights(first: date, count: int) -> list[tuple[date, date]]:
    """Back-to-back two-week sprints, Monday to Friday of the second week."""
    return [(first + timedelta(weeks=2 * k), first + timedelta(weeks=2 * k, days=11)) for k in range(count)]


async def _team(client: AsyncClient, name: str = "Platform") -> str:
    team = (await client.post(_TEAMS, json={"name": name})).json()
    resp = await client.post(
        f"{_TEAMS}/{team['system_id']}/members",
        json={"name": "Anna", "pattern": {"effective_from": "2026-01-01"}},
    )
    assert resp.status_code == 201, resp.text
    return str(team["system_id"])


async def _assign(client: AsyncClient, team_id: str, project_id: str, **fields: Any) -> None:
    resp = await client.post(f"{_TEAMS}/{team_id}/projects", json={"project_id": project_id, **fields})
    assert resp.status_code == 201, resp.text


async def _status(client: AsyncClient, project_id: str) -> dict[str, Any]:
    rows = (await client.get("/api/v1/team-capacity/status")).json()
    return dict(next(r for r in rows if r["project_id"] == project_id))


@pytest.fixture
async def quarterly(client) -> dict[str, Any]:
    """A project of 6-sprint increments, with a 6-sprint draft and a 5-sprint draft."""
    project = await _project(client, "Quarterly", sprints_per_increment=6)
    six = await _pi(client, project["system_id"], "Q1")
    five = await _pi(client, project["system_id"], "Q2", sprint_count=5)
    return {"project": project, "six": six, "five": five}


# ── B1, B2: CSV placement by iteration path ───────────────────────────────────

def _csv_row(n: int, item_type: str, title: str, **kw: Any) -> dict[str, Any]:
    if item_type == "feature":
        kw.setdefault("parent_id", 900)  # every feature needs an Epic (ADR 0017)
    return {"row_number": n, "item_type": item_type, "title": title, **kw}


async def _import(client: AsyncClient, project_id: str, rows: list[dict[str, Any]]) -> dict[str, Any]:
    body = {"rows": rows, "has_iteration_column": True, "apply_iterations": True}
    resp = await client.post(f"/api/v1/projects/{project_id}/import/csv", json=body)
    assert resp.status_code == 200, resp.text
    return dict(resp.json())


async def _set_paths(client: AsyncClient, pi_id: str, root: str) -> None:
    await client.patch(f"/api/v1/pis/{pi_id}", json={"iteration_path": root})
    for sprint in await _sprints(client, pi_id):
        resp = await client.patch(
            f"/api/v1/sprints/{sprint['system_id']}",
            json={"iteration_path": f"{root}\\Sprint {sprint['sprint_index'] + 1}"},
        )
        assert resp.status_code == 200, resp.text


async def _sprint_of_story(client: AsyncClient, project_id: str, user_id: int) -> int | None:
    pbis = (await client.get(f"/api/v1/projects/{project_id}/pbis")).json()
    story = next(p for p in pbis if p["id"] == user_id)
    if story["group_id"] is None:
        return None
    group = (await client.get(f"/api/v1/groups/{story['group_id']}")).json()
    return group["sprint_index"]


@pytest.mark.asyncio
async def test_a_csv_path_places_into_sprint_6_and_a_removed_sprints_path_places_nothing(client, quarterly):
    pid, six = quarterly["project"]["system_id"], quarterly["six"]["system_id"]
    await _set_paths(client, six, QUARTER)
    data = await _import(client, pid, [
        _csv_row(2, "feature", "Auth", user_id=101, iteration=QUARTER),
        _csv_row(3, "story", "Login", user_id=201, parent_id=101, iteration=QUARTER + "\\Sprint 6"),
    ])
    assert data["items_placed"] == 2
    assert await _sprint_of_story(client, pid, 201) == 5

    # The path dies with its sprint: the same file now places the story nowhere, and says so.
    resp = await client.delete(f"/api/v1/pis/{six}/sprints/last")
    assert resp.status_code == 200, resp.text
    again = await _import(client, pid, [
        _csv_row(2, "feature", "Auth", user_id=101, iteration=QUARTER),
        _csv_row(4, "story", "Reset", user_id=202, parent_id=101, iteration=QUARTER + "\\Sprint 6"),
    ])
    assert await _sprint_of_story(client, pid, 202) is None
    assert {"path": QUARTER + "\\Sprint 6", "rows": 1} in again["unmatched_iterations"]


@pytest.mark.asyncio
async def test_an_added_sprint_given_a_path_receives_csv_placements(client, quarterly):
    pid, five = quarterly["project"]["system_id"], quarterly["five"]["system_id"]
    await _set_paths(client, five, QUARTER)
    added = (await client.post(f"/api/v1/pis/{five}/sprints")).json()
    assert added["iteration_path"] is None
    resp = await client.patch(f"/api/v1/sprints/{added['system_id']}", json={"iteration_path": QUARTER + "\\Sprint 6"})
    assert resp.status_code == 200, resp.text

    data = await _import(client, pid, [
        _csv_row(2, "feature", "Auth", user_id=101, iteration=QUARTER),
        _csv_row(3, "story", "Late", user_id=201, parent_id=101, iteration=QUARTER + "\\Sprint 6"),
    ])
    assert data["items_placed"] == 2
    assert await _sprint_of_story(client, pid, 201) == 5


# ── B3: the PI forecast at any count ──────────────────────────────────────────

@pytest.mark.asyncio
@pytest.mark.parametrize("count", [1, 6, 26])
async def test_the_forecast_has_a_row_per_sprint(client, db, count):
    team_id = await _team(client)
    project = await _project(client, f"Every {count}", sprints_per_increment=count)
    pid = project["system_id"]
    await _assign(client, team_id, pid, share_pct=100, available_source="factor", units_per_pd=1.0)
    board = Board(db, pid)
    pi, lane, sprints = await board.pi("Long", list(_fortnights(date(2030, 1, 7), count)))
    for k in range(count):  # sprint k holds k + 1 points
        await board.item(f"Story {k}", effort=k + 1, placed=(lane, k))
    await db.commit()

    resp = await client.get(f"/api/v1/pis/{pi.system_id}/forecast")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert [s["sprint_id"] for s in body["sprints"]] == [s.system_id for s in sprints]
    assert [s["sprint_number"] for s in body["sprints"]] == list(range(1, count + 1))
    assert body["plan"] == [float(k + 1) for k in range(count)]
    assert sum(body["plan"]) == count * (count + 1) / 2
    assert body["achieved"] == [None] * count
    [team] = body["teams"]
    assert [s["available_pd"] for s in team["live"]] == [pytest.approx(10.0)] * count


@pytest.mark.asyncio
async def test_a_sprint_added_after_the_plan_was_saved_reads_null_in_it(client, db):
    project = await _project(client, "Grown")
    board = Board(db, project["system_id"])
    pi, lane, _ = await board.pi("PI 1", list(_fortnights(date(2030, 1, 7), 5)))
    for k in range(5):
        await board.item(f"Story {k}", effort=2, placed=(lane, k))
    await db.commit()
    await _set_state(client, pi.system_id, "in_progress")  # saves the plan over five sprints

    added = await client.post(f"/api/v1/pis/{pi.system_id}/sprints")
    assert added.status_code == 201, added.text
    body = (await client.get(f"/api/v1/pis/{pi.system_id}/forecast")).json()
    assert len(body["sprints"]) == 6
    assert body["plan"] == [2.0] * 5 + [None]
    saved = body["baseline"]
    assert saved["plan"] == [2.0] * 5 + [None]
    assert (saved["sprints_added"], saved["sprints_removed"]) == (1, 0)


# ── B4, B5, B6: the team calendar and push at mixed counts ────────────────────

@pytest.mark.asyncio
async def test_a_quarter_and_a_pi_on_the_same_fortnights_share_one_calendar(client):
    """6 sprints beside 5 on the same rhythm align (ADR 0025): one column per fortnight."""
    team_id = await _team(client)
    fortnights = _fortnights(date(2027, 1, 4), 6)
    quarter = await _project(client, "Quarterly", sprints_per_increment=6)
    safe = await _project(client, "SAFe")
    q1 = await _pi(client, quarter["system_id"], "Q1")
    pi1 = await _pi(client, safe["system_id"], "PI 1")
    await _date_sprints(client, q1["system_id"], fortnights)
    await _date_sprints(client, pi1["system_id"], fortnights[:5])
    for project in (quarter, safe):
        await _assign(client, team_id, project["system_id"], share_pct=50, available_source="factor", units_per_pd=1.0)

    capacity = (await client.get(f"{_TEAMS}/{team_id}/capacity")).json()
    assert [(s["start_date"], s["end_date"]) for s in capacity["sprints"]] == [
        (start.isoformat(), end.isoformat()) for start, end in fortnights
    ]

    for project in (quarter, safe):
        resp = await client.post(f"/api/v1/projects/{project['system_id']}/team-capacity/apply")
        assert resp.status_code == 200, resp.text
    # One full-timer, 10 PD a fortnight, half of it to each project.
    assert [s["available"] for s in await _sprints(client, q1["system_id"])] == [5] * 6
    assert [s["available"] for s in await _sprints(client, pi1["system_id"])] == [5] * 5


@pytest.mark.asyncio
async def test_an_added_sprint_of_a_derived_project_is_stale_until_the_next_push(client):
    team_id = await _team(client)
    project = await _project(client, "Derived", sprints_per_increment=2, sprint_length_weeks=2)
    pid = project["system_id"]
    pi = await _pi(client, pid, "Q1", start_date="2027-01-04")
    await _assign(client, team_id, pid, share_pct=100, available_source="factor", units_per_pd=1.0)
    await client.post(f"/api/v1/projects/{pid}/team-capacity/apply")
    assert (await _status(client, pid))["stale_sprints"] == 0

    added = (await client.post(f"/api/v1/pis/{pi['system_id']}/sprints")).json()
    assert added["available"] == 0
    assert added["start_date"] is not None  # dated from the sprint length (D5)
    assert (await _status(client, pid))["stale_sprints"] == 1

    await client.post(f"/api/v1/projects/{pid}/team-capacity/apply")
    assert [s["available"] for s in await _sprints(client, pi["system_id"])] == [10, 10, 10]
    assert (await _status(client, pid))["stale_sprints"] == 0


@pytest.mark.asyncio
async def test_a_sprint_added_with_dates_that_clash_with_a_sibling_is_refused(client):
    team_id = await _team(client)
    portal = await _project(client, "Portal", sprints_per_increment=2)
    portal_pi = await _pi(client, portal["system_id"], "PI 1")
    await _date_sprints(client, portal_pi["system_id"], _fortnights(date(2027, 1, 4), 2))
    exchange = await _project(client, "Exchange", sprints_per_increment=1, sprint_length_weeks=2)
    exchange_pi = await _pi(client, exchange["system_id"], "Q1", start_date="2027-01-04", generate_sprint_dates=False)
    await _date_sprints(client, exchange_pi["system_id"], _fortnights(date(2027, 1, 4), 1))
    for project in (portal, exchange):
        await _assign(client, team_id, project["system_id"])

    # The generated sprint runs from the day after Friday the 15th: it overlaps Portal's
    # second sprint without matching it.
    resp = await client.post(f"/api/v1/pis/{exchange_pi['system_id']}/sprints")
    assert resp.status_code == 409, resp.text
    assert resp.json()["detail"]["error"] == "SPRINT_DATES_MISALIGNED"
    # The refusal says how to get past it: nothing in Add sprint can be unticked.
    assert "clear the last sprint's end date" in resp.json()["detail"]["message"]
    assert len(await _sprints(client, exchange_pi["system_id"])) == 1


# ── B7: the edit lock ─────────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_adding_or_removing_a_sprint_waits_for_the_lock_holder(client, editor_client, quarterly):
    pid, six = quarterly["project"]["system_id"], quarterly["six"]["system_id"]
    assert (await client.post(f"/api/v1/projects/{pid}/edit-lock/acquire")).status_code == 200

    added = await editor_client.post(f"/api/v1/pis/{six}/sprints")
    assert added.status_code == 409, added.text
    assert added.json()["detail"]["locked_by"] == "testuser"
    removed = await editor_client.delete(f"/api/v1/pis/{six}/sprints/last")
    assert removed.status_code == 409, removed.text
    assert len(await _sprints(client, six)) == 6
    # The preview is a read: it does not wait.
    assert (await editor_client.get(f"/api/v1/pis/{six}/sprints/last/removal-preview")).status_code == 200


# ── B8: the snapshot diff ─────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_the_snapshot_diff_names_an_added_and_a_removed_sprint(client, quarterly):
    pid, five = quarterly["project"]["system_id"], quarterly["five"]["system_id"]
    diff_url = f"/api/v1/projects/{pid}/snapshots/diff"
    await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "Five"})
    await client.post(f"/api/v1/pis/{five}/sprints")

    added = (await client.get(diff_url)).json()
    assert (added["summary"]["sprints"]["added"], added["summary"]["sprints"]["removed"]) == (1, 0)
    assert "Sprint 6" in added["narrative"]

    await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "Six"})
    await client.delete(f"/api/v1/pis/{five}/sprints/last")
    removed = (await client.get(diff_url)).json()
    assert (removed["summary"]["sprints"]["added"], removed["summary"]["sprints"]["removed"]) == (0, 1)
    assert "Sprint 6" in removed["narrative"]


# ── B9: Achievement across increments of different lengths ────────────────────

@pytest.mark.asyncio
async def test_achievement_averages_over_sprints_not_increments(client, db):
    """A closed 6-sprint increment, then a closed 5-sprint one: the forecast window
    counts the team calendar's last sprints, across the boundary between them."""
    team_id = await _team(client)
    project = await _project(client, "Alpha")
    await _assign(client, team_id, project["system_id"], share_pct=100, available_source="factor", units_per_pd=1.0)
    fortnights = _fortnights(date(2026, 1, 5), 11)
    board = Board(db, project["system_id"])
    await board.pi("Q1", list(fortnights[:6]))
    await board.pi("Q2", list(fortnights[6:]))
    done = await board.state("story", "Done", "done")
    for k, (start, _) in enumerate(fortnights):  # sprint k achieves k + 1 points
        await board.item(f"Done {k}", effort=k + 1, state=done, completed_on=start + timedelta(days=2))
    await db.commit()

    body = await _achievement(client, team_id)
    assert [(s["pi_name"], s["sprint_number"]) for s in body["sprints"]] == (
        [("Q1", n) for n in range(1, 7)] + [("Q2", n) for n in range(1, 6)]
    )
    alpha = _row(body, "Alpha")
    assert alpha["achieved"] == [float(k + 1) for k in range(11)]
    # Q2's first sprint averages the five sprints up to it: Q1's sprints 3–6 and itself.
    assert alpha["avg_velocity"][6] == pytest.approx((3 + 4 + 5 + 6 + 7) / 5)
    assert alpha["avg_velocity"][10] == pytest.approx((7 + 8 + 9 + 10 + 11) / 5)


# ── B10: a term with markup ───────────────────────────────────────────────────

MARKUP_ONE, MARKUP_MANY = '"><script>', "<b>Qs</b>"


@pytest.mark.asyncio
async def test_a_term_with_markup_comes_out_as_text(client):
    """The term is free text reaching three renderers: the dashboard and the snapshot
    diff (HTML) and the reports (Markdown, and PDF through ReportLab's markup)."""
    project = await _project(
        client, "Markup", increment_term=MARKUP_ONE, increment_term_plural=MARKUP_MANY,
    )
    assert (project["increment_term"], project["increment_term_plural"]) == (MARKUP_ONE, MARKUP_MANY)
    pid = project["system_id"]
    team_id = await _team(client)
    await _assign(client, team_id, pid, share_pct=100, available_source="factor", units_per_pd=1.0)
    pi_id = (await _pi(client, pid, "Q1"))["system_id"]
    await _date_sprints(client, pi_id, _fortnights(date(2030, 1, 7), 5))
    base = f"/api/v1/pis/{pi_id}"

    dashboard = (await client.get(f"{base}/export/html", params={"refresh_seconds": 0})).text
    assert MARKUP_ONE not in dashboard
    assert html.escape(MARKUP_ONE) in dashboard

    await client.post(f"/api/v1/projects/{pid}/snapshots/", json={"name": "Before"})
    await client.patch(base, json={"name": "Q1 renamed"})
    diff_url = f"/api/v1/projects/{pid}/snapshots/diff/html"
    whole = (await client.get(diff_url)).text  # the PIs section is headed by the plural
    scoped = (await client.get(diff_url, params={"pi_id": pi_id})).text  # the scope by the singular
    for page, word in ((whole, MARKUP_MANY), (scoped, MARKUP_ONE)):
        assert word not in page
        assert html.escape(word) in page

    readout = (await client.get(f"{base}/report", params={"report_type": "readout"})).text
    assert readout.startswith(f"# {MARKUP_ONE} Planning Readout")  # text; the preview sanitises it
    for report_type in ("readiness", "readout", "breakdown", "team"):
        pdf = await client.get(f"{base}/report", params={"report_type": report_type, "fmt": "pdf"})
        assert pdf.status_code == 200, (report_type, pdf.text)
        assert pdf.content.startswith(b"%PDF")


# ── B11: export file names ────────────────────────────────────────────────────

@pytest.mark.asyncio
async def test_export_file_names_stay_safe_and_name_the_pi_not_the_term(client):
    """The term is display text (ADR 0026): a file is named after the project and the PI,
    whose characters are made safe, whatever the term holds."""
    project = await _project(
        client, "Plan/ning", increment_term="Q/Y", increment_term_plural="Q/Ys",
    )
    pi = await _pi(client, project["system_id"], "Program Increment 1")
    base = f"/api/v1/pis/{pi['system_id']}"
    exports = {
        f"{base}/export/csv": "PBIs.csv",
        f"{base}/export/png": "Roadmap.png",
        f"{base}/report?report_type=readout": "Planning readout.md",
        f"{base}/export/html": "Dashboard.html",
    }
    for url, kind in exports.items():
        resp = await client.get(url)
        assert resp.status_code == 200, (url, resp.text)
        disposition = resp.headers["Content-Disposition"]
        assert f'filename="Plan_ning - Program Increment 1 - {kind}"' in disposition, disposition
        assert "Q_Y" not in disposition and "Q%2FY" not in disposition


# ── B12: shortening a running increment the documented way ────────────────────

@pytest.mark.asyncio
async def test_a_running_increment_is_shortened_by_going_back_to_draft(client):
    project = await _project(client, "Running")
    pid = project["system_id"]
    pi_id = (await _pi(client, pid, "Q1"))["system_id"]
    lane = (await client.post(f"/api/v1/pis/{pi_id}/swimlines", json={"name": "Lane"})).json()
    feature = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Billing"})).json()
    await client.patch(f"/api/v1/features/{feature['system_id']}", json={"swimlane_id": lane["system_id"]})
    story = (await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Invoice", "parent_feature_system_id": feature["system_id"]},
    )).json()
    group = (await client.post(
        f"/api/v1/swimlines/{lane['system_id']}/groups",
        json={"name": "Last", "feature_system_id": feature["system_id"], "sprint_index": 4,
              "pbi_ids": [story["system_id"]]},
    )).json()
    forecast_url = f"/api/v1/pis/{pi_id}/forecast"

    await _set_state(client, pi_id, "in_progress")
    assert (await client.delete(f"/api/v1/pis/{pi_id}/sprints/last")).status_code == 409

    await _set_state(client, pi_id, "draft")
    removed = await client.delete(f"/api/v1/pis/{pi_id}/sprints/last")
    assert removed.status_code == 200, removed.text
    # Back in Draft the saved plan is kept; the removed sprint drops out of it.
    kept = (await client.get(forecast_url)).json()["baseline"]
    assert kept is not None
    assert (len(kept["plan"]), kept["sprints_removed"]) == (4, 1)
    assert (await client.get(f"/api/v1/groups/{group['system_id']}")).json()["sprint_index"] is None

    # Starting it again saves the plan afresh, over the four sprints it now has.
    await _set_state(client, pi_id, "in_progress")
    again = (await client.get(forecast_url)).json()["baseline"]
    assert (len(again["plan"]), again["sprints_removed"], again["sprints_added"]) == (4, 0, 0)
