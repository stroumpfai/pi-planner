"""The PI Team report over a seeded team (spec/teams.md §7.7).

The helpers are unit-tested in `tests/unit/test_team_report.py`. These tests watch
the assembly and the two promises the report makes: an absence's label never
reaches either format, and its numbers are the Capacity view's.

Everything goes through the API, so alignment, holidays and capacity are the
real ones. Sprints 1 and 2 of the PI are dated; the other three stay undated, so
every test also sees "—" columns.
"""
import base64
import re
import zlib

import pytest
from httpx import AsyncClient

from app.models.pi import PI
from app.services.team_report import build_pi_team_report_model

_TEAMS = "/api/v1/teams"
_CALENDARS = "/api/v1/holiday-calendars"
SECRET = "SECRET-LABEL"
PDF_SIGNATURE = b"%PDF-"

S1 = ("2026-10-05", "2026-10-16")
S2 = ("2026-10-19", "2026-10-30")


def _report(pi_id: str, fmt: str = "markdown") -> str:
    return f"/api/v1/pis/{pi_id}/report?report_type=team&fmt={fmt}"


def _pdf_text(content: bytes) -> str:
    """Every content stream, decoded: ReportLab writes them ASCII85 over Flate."""
    chunks: list[str] = []
    for raw in re.findall(rb"stream\r?\n(.*?)endstream", content, re.S):
        data = raw.strip()
        try:
            if data.endswith(b"~>"):
                data = base64.a85decode(data[:-2])
            chunks.append(zlib.decompress(data).decode("latin-1"))
        except (ValueError, zlib.error):
            chunks.append(raw.decode("latin-1"))
    return "\n".join(chunks)


async def _project_with_pi(client: AsyncClient, name: str = "Portal", dated: bool = True) -> tuple[dict, dict]:
    project = (await client.post("/api/v1/projects/", json={"name": name})).json()
    resp = await client.post(f"/api/v1/projects/{project['system_id']}/pis", json={"name": "PI 26.4"})
    assert resp.status_code == 201, resp.text
    pi = resp.json()
    if dated:
        sprints = (await client.get(f"/api/v1/pis/{pi['system_id']}/sprints")).json()
        by_index = {s["sprint_index"]: s for s in sprints}
        for index, (start, end) in enumerate((S1, S2)):
            patched = await client.patch(
                f"/api/v1/sprints/{by_index[index]['system_id']}",
                json={"start_date": start, "end_date": end},
            )
            assert patched.status_code == 200, patched.text
    return project, pi


async def _team(client: AsyncClient, project_id: str, name: str = "Platform") -> dict:
    team = (await client.post(_TEAMS, json={"name": name})).json()
    resp = await client.post(f"{_TEAMS}/{team['system_id']}/projects", json={"project_id": project_id})
    assert resp.status_code == 201, resp.text
    return team


async def _member(client: AsyncClient, team_id: str, name: str, pattern: dict | None = None, **fields) -> dict:
    resp = await client.post(
        f"{_TEAMS}/{team_id}/members",
        json={"name": name, "pattern": {"effective_from": "2026-01-01", **(pattern or {})}, **fields},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.fixture
async def team_pi(client: AsyncClient) -> dict:
    """A PI with two dated sprints and a team of three serving its project.

    - Ana: full time, a range absence labelled SECRET-LABEL.
    - Ben: Mon–Thu, every Wednesday afternoon off, Mon–Wed from 19 Oct, and works
      the company holiday.
    - Cleo: not counted, active from sprint 2 only.
    - A company holiday on Monday 12 Oct, enabled for the team.
    """
    project, pi = await _project_with_pi(client)
    team = await _team(client, project["system_id"])
    tid = team["system_id"]
    ana = await _member(client, tid, "Ana", role="Developer", organisation="ACME")
    ben = await _member(client, tid, "Ben", {"fri_am": False, "fri_pm": False, "focus": 0.8})
    cleo = await _member(client, tid, "Cleo", counts_towards_capacity=False, active_from="2026-10-19")

    resp = await client.post(
        f"{_TEAMS}/{tid}/members/{ben['system_id']}/working-days",
        json={"effective_from": "2026-10-19", "thu_am": False, "thu_pm": False,
              "fri_am": False, "fri_pm": False, "hours_per_day": 6, "focus": 0.8},
    )
    assert resp.status_code == 201, resp.text

    for body in (
        {"member_ids": [ana["system_id"]], "kind": "range", "label": SECRET,
         "start_date": "2026-10-07", "end_date": "2026-10-09"},
        {"member_ids": [ben["system_id"]], "kind": "weekly", "label": "Kids " + SECRET,
         "start_date": "2026-01-07", "weekday": 2, "halves": ["pm"]},
    ):
        resp = await client.post(f"{_TEAMS}/{tid}/absences", json=body)
        assert resp.status_code == 201, resp.text

    calendar = (await client.post(_CALENDARS, json={"name": "Company"})).json()
    entry = (await client.post(
        f"{_CALENDARS}/{calendar['system_id']}/entries",
        json={"label": "Founders Day", "start_date": "2026-10-12"},
    )).json()
    assert (await client.put(f"{_TEAMS}/{tid}/holiday-calendars/{calendar['system_id']}")).status_code == 204
    resp = await client.put(
        f"{_TEAMS}/{tid}/members/{ben['system_id']}/holiday-exceptions/{entry['system_id']}/2026-10-12"
    )
    assert resp.status_code == 204, resp.text
    return {"pi_id": pi["system_id"], "team_id": tid, "members": [ana, ben, cleo]}


# ── structure ────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_markdown_structure(client: AsyncClient, team_pi: dict) -> None:
    resp = await client.get(_report(team_pi["pi_id"]))
    assert resp.status_code == 200, resp.text
    assert resp.headers["content-type"].startswith("text/markdown")
    assert "PI 26.4 - Team.md" in resp.headers["Content-Disposition"]
    text = resp.text
    assert text.startswith("# Team Report — PI 26.4")
    assert "- **Team:** Platform" in text
    assert "- **Dates:** 05.10.2026 → 30.10.2026" in text
    for heading in ("## Roster", "## Working days", "## Absences"):
        assert heading in text
    roster = text.split("## Roster")[1].split("## Working days")[0]
    assert roster.index("Ana") < roster.index("Ben") < roster.index("Cleo")
    assert "| Ana | Developer | ACME | always | yes | 8 | 100% |" in roster
    assert "| Ben |  |  | always | yes | 8 | 80% |" in roster
    assert "| PI 26.4.1 | PI 26.4.2 | PI 26.4.3 |" in text


@pytest.mark.asyncio
async def test_an_absence_label_never_leaks(client: AsyncClient, team_pi: dict) -> None:
    markdown = (await client.get(_report(team_pi["pi_id"]))).text
    assert SECRET not in markdown
    assert "Absent: 07.10.2026 – 09.10.2026" in markdown
    assert "Absent: every Wednesday pm, from 07.01.2026, ongoing" in markdown

    pdf = _pdf_text((await client.get(_report(team_pi["pi_id"], "pdf"))).content)
    assert SECRET not in pdf
    # The positive control: text is searchable, so the absence above means something.
    assert "Absent: 07.10.2026" in pdf
    assert "Ana" in pdf


@pytest.mark.asyncio
async def test_public_holidays_show_their_label_and_who_works_them(
    client: AsyncClient, team_pi: dict
) -> None:
    text = (await client.get(_report(team_pi["pi_id"]))).text
    assert "- 12.10.2026 — Public holiday: Founders Day (Company) — working: Ben" in text


@pytest.mark.asyncio
async def test_every_member_is_listed_and_the_uncounted_sit_below_the_total(
    client: AsyncClient, team_pi: dict
) -> None:
    text = (await client.get(_report(team_pi["pi_id"]))).text
    absences = text.split("## Absences")[1]
    # Ana: 3 days leave + the holiday; sprint 2 untouched.
    assert "| Ana | 3 + 1 PH / 10 | 0 / 10 | — | — | — |" in absences
    # Ben works the holiday; his Wednesday afternoons cost half a day each.
    assert "| Ben | 1 / 8 | 1 / 6 |" in absences
    assert "| **Team** | 4 + 1 PH / 18 | 1 / 16 |" in absences
    assert "| Cleo (not counted) | not active | 0 / 10 |" in absences
    assert absences.index("**Team**") < absences.index("Cleo (not counted)")


@pytest.mark.asyncio
async def test_a_pattern_change_inside_the_pi_is_listed(client: AsyncClient, team_pi: dict) -> None:
    text = (await client.get(_report(team_pi["pi_id"]))).text
    working = text.split("## Working days")[1].split("## Absences")[0]
    assert "| Ben | ✓ | ✓ | ✓ | ✓ | – |" in working
    assert "### Changes during this PI" in working
    assert "| Ben | 19.10.2026 | ✓ | ✓ | ✓ | – | – | 6 | 80% |" in working
    assert "Sat" not in working


@pytest.mark.asyncio
async def test_the_numbers_are_the_capacity_views(client: AsyncClient, db, team_pi: dict) -> None:
    capacity = (await client.get(f"{_TEAMS}/{team_pi['team_id']}/capacity")).json()
    pi = await db.get(PI, team_pi["pi_id"])
    model = await build_pi_team_report_model(db, pi)

    labels = [c.label for c in model.columns]
    assert labels == [s["label"] for s in capacity["sprints"]]
    by_name = {row.name: row for row in model.members}
    compared = 0
    for member in capacity["members"]:
        row = by_name[member["name"]]
        for cell, view in zip(row.sprints, member["cells"], strict=True):
            if view is None:
                assert cell is None
                continue
            assert cell is not None
            if not cell.active:
                assert view["contracted_half_days"] == 0
                continue
            assert cell.absent_days == view["absent_half_days"] / 2
            assert cell.holiday_days == view["holiday_half_days"] / 2
            assert cell.working_days == view["contracted_half_days"] / 2
            compared += 1
    assert compared == 5


# ── PDF ──────────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_pdf(client: AsyncClient, team_pi: dict) -> None:
    resp = await client.get(_report(team_pi["pi_id"], "pdf"))
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "application/pdf"
    assert "PI 26.4 - Team.pdf" in resp.headers["Content-Disposition"]
    assert resp.content[:5] == PDF_SIGNATURE
    text = _pdf_text(resp.content)
    for expected in ("Roster", "Working days", "Absences", "Changes during this PI", "Founders Day"):
        assert expected in text


# ── degrading ────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
@pytest.mark.parametrize("fmt", ["markdown", "pdf"])
async def test_no_team_assigned(client: AsyncClient, fmt: str) -> None:
    _, pi = await _project_with_pi(client, "Lonely")
    resp = await client.get(_report(pi["system_id"], fmt))
    assert resp.status_code == 200
    text = resp.text if fmt == "markdown" else _pdf_text(resp.content)
    assert "No team is assigned to project Lonely." in text


@pytest.mark.asyncio
async def test_an_undated_pi_still_lists_the_roster(client: AsyncClient) -> None:
    project, pi = await _project_with_pi(client, dated=False)
    team = await _team(client, project["system_id"])
    await _member(client, team["system_id"], "Ana")
    text = (await client.get(_report(pi["system_id"]))).text
    assert "| Ana |" in text.split("## Roster")[1]
    assert "No sprint of PI 26.4 has dates" in text
    assert "| Ana | — | — | — | — | — |" in text
    assert "Absent:" not in text


@pytest.mark.asyncio
async def test_a_team_with_no_members(client: AsyncClient) -> None:
    project, pi = await _project_with_pi(client)
    await _team(client, project["system_id"])
    for fmt in ("markdown", "pdf"):
        resp = await client.get(_report(pi["system_id"], fmt))
        assert resp.status_code == 200
        text = resp.text if fmt == "markdown" else _pdf_text(resp.content)
        assert "No members." in text
        assert "Working days" not in text


@pytest.mark.asyncio
async def test_a_member_inactive_for_the_whole_pi_reads_not_active(client: AsyncClient) -> None:
    project, pi = await _project_with_pi(client)
    team = await _team(client, project["system_id"])
    await _member(client, team["system_id"], "Gone", active_to="2026-06-30")
    text = (await client.get(_report(pi["system_id"]))).text
    assert "(not active during this PI)" in text
    assert "| Gone | not active |  |  |  |  |" in text
    assert "| Gone | not active | not active | — |" in text


# ── access ───────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_reader_allowed(reader_client: AsyncClient, team_pi: dict) -> None:
    for fmt in ("markdown", "pdf"):
        assert (await reader_client.get(_report(team_pi["pi_id"], fmt))).status_code == 200


@pytest.mark.asyncio
async def test_unknown_pi_is_404(client: AsyncClient) -> None:
    assert (await client.get(_report("does-not-exist"))).status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize("report_type", ["readiness", "readout", "breakdown"])
async def test_other_reports_are_unchanged_by_a_team(
    client: AsyncClient, report_type: str
) -> None:
    project, pi = await _project_with_pi(client)
    url = f"/api/v1/pis/{pi['system_id']}/report?report_type={report_type}"
    strip = re.compile(r"_Generated .*?_")
    before = strip.sub("", (await client.get(url)).text)
    team = await _team(client, project["system_id"])
    await _member(client, team["system_id"], "Ana")
    after = strip.sub("", (await client.get(url)).text)
    assert before == after
    assert "Team Report" not in after
