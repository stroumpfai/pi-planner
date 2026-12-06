"""Dated allocations and assignment periods (spec/teams.md §6.2, ADR 0020).

One full-time member, so every working day is 1 PD and each two-week sprint
below is 10 PD. Sprints: S1 06.04–17.04, S2 20.04–01.05, S3 04.05–15.05 (2026).
"""
import pytest

_TEAMS = "/api/v1/teams"
S1 = ("2026-04-06", "2026-04-17")
S2 = ("2026-04-20", "2026-05-01")
S3 = ("2026-05-04", "2026-05-15")


def _url(team_id: str, *parts: str) -> str:
    return "/".join([f"{_TEAMS}/{team_id}/projects", *parts])


async def _project(client, name: str, sprints: tuple[tuple[str, str], ...] = (S1, S2, S3)) -> dict:
    resp = await client.post("/api/v1/projects/", json={"name": name, "effort_unit": "pts"})
    assert resp.status_code == 201, resp.text
    project = resp.json()
    pi = await client.post(
        f"/api/v1/projects/{project['system_id']}/pis",
        json={"name": f"{name}-PI", "start_date": sprints[0][0]},
    )
    assert pi.status_code == 201, pi.text
    existing = (await client.get(f"/api/v1/pis/{pi.json()['system_id']}/sprints")).json()
    by_index = {s["sprint_index"]: s for s in existing}
    for index, (start, end) in enumerate(sprints):
        patched = await client.patch(
            f"/api/v1/sprints/{by_index[index]['system_id']}",
            json={"start_date": start, "end_date": end},
        )
        assert patched.status_code == 200, patched.text
    return project


async def _assign(client, team_id: str, project_id: str, **fields) -> dict:
    resp = await client.post(
        _url(team_id), json={"project_id": project_id, "available_source": "factor", **fields}
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _versions(client, team_id: str, project_id: str) -> list[dict]:
    resp = await client.get(_url(team_id, project_id, "allocations"))
    assert resp.status_code == 200, resp.text
    return resp.json()


async def _row(client, team_id: str, name: str) -> dict:
    """One project's row over the dated columns only (a PI also has undated sprints)."""
    body = (await client.get(f"{_TEAMS}/{team_id}/capacity")).json()
    dated = [i for i, s in enumerate(body["sprints"]) if s["computable"]]
    row = next(p for p in body["projects"] if p["name"] == name)
    picked = {
        key: [row[key][i] for i in dated]
        for key in ("person_days", "coverage", "allocation_counts", "proposed_available")
    }
    labels = [body["sprints"][i]["label"] for i in dated]
    return {**row, **picked, "labels": labels, "unserved": body["unserved"]}


@pytest.fixture
async def team(client) -> dict:
    resp = await client.post(_TEAMS, json={"name": "Platform"})
    assert resp.status_code == 201
    team = resp.json()
    member = await client.post(
        f"{_TEAMS}/{team['system_id']}/members",
        json={"name": "Anna", "pattern": {"effective_from": "2026-01-01"}},
    )
    assert member.status_code == 201, member.text
    return team


# ── versions ──────────────────────────────────────────────────────────────────

async def test_a_sprint_across_a_new_version_counts_each_part_with_its_allocation(client, team):
    isk = await _project(client, "ISK")
    await _assign(client, team["system_id"], isk["system_id"], active_from="2026-01-01")

    resp = await client.post(
        _url(team["system_id"], isk["system_id"], "allocations"),
        json={"effective_from": "2026-04-13", "share_pct": 50, "note": "Billing ramps up"},
    )
    assert resp.status_code == 201, resp.text

    row = await _row(client, team["system_id"], "ISK")
    # 5 days at 100% and 5 at 50%, then whole sprints at 50%.
    assert row["person_days"] == [7.5, 5.0, 5.0]
    assert row["allocation_counts"] == [2, 1, 1]
    assert row["coverage"] == ["full", "full", "full"]
    versions = await _versions(client, team["system_id"], isk["system_id"])
    assert [(v["effective_from"], v["share_pct"], v["note"]) for v in versions] == [
        ("2026-01-01", 100, None), ("2026-04-13", 50, "Billing ramps up"),
    ]


def _shares(row: dict) -> list[tuple]:
    return [
        (s["from_date"], s["share_pct"], s["share_days"], s["remaining"]) for s in row["shares_shown"]
    ]


async def test_the_shares_shown_are_those_of_the_shown_sprints_not_of_today(client, team):
    # The row's share fields describe today; a label built from them contradicts
    # the columns as soon as a version starts later. shares_shown names the
    # shares the shown sprints use, from the first shown day each holds.
    isk = await _project(client, "ISK")
    await _assign(client, team["system_id"], isk["system_id"], active_from="2026-01-01")
    for start, pct in (("2026-04-20", 60), ("2026-05-04", 60)):
        resp = await client.post(
            _url(team["system_id"], isk["system_id"], "allocations"),
            json={"effective_from": start, "share_pct": pct, "note": start},
        )
        assert resp.status_code == 201, resp.text

    row = await _row(client, team["system_id"], "ISK")
    # The 04.05 version repeats 60%: one label entry, not two.
    assert _shares(row) == [("2026-04-06", 100, None, False), ("2026-04-20", 60, None, False)]

    narrowed = (
        await client.get(f"{_TEAMS}/{team['system_id']}/capacity", params={"from": "2026-05-04"})
    ).json()
    only = next(p for p in narrowed["projects"] if p["name"] == "ISK")
    assert _shares(only) == [("2026-05-04", 60, None, False)]


async def test_the_shares_shown_name_a_remaining_project_as_remaining(client, team):
    isk = await _project(client, "ISK")
    billing = await _project(client, "Billing")
    await _assign(client, team["system_id"], isk["system_id"], share_pct=60)
    await _assign(client, team["system_id"], billing["system_id"], remaining=True)

    row = await _row(client, team["system_id"], "Billing")
    assert _shares(row) == [("2026-04-06", 100, None, True)]


async def test_the_achievement_report_carries_the_same_shares_shown(client, team):
    isk = await _project(client, "ISK")
    await _assign(client, team["system_id"], isk["system_id"], active_from="2026-01-01")
    resp = await client.post(
        _url(team["system_id"], isk["system_id"], "allocations"),
        json={"effective_from": "2026-04-20", "share_pct": 60},
    )
    assert resp.status_code == 201, resp.text

    body = (await client.get(f"{_TEAMS}/{team['system_id']}/achievement")).json()
    row = next(p for p in body["projects"] if p["name"] == "ISK")
    assert _shares(row) == [("2026-04-06", 100, None, False), ("2026-04-20", 60, None, False)]


async def test_a_pause_is_a_zero_percent_version_inside_the_period(client, team):
    isk = await _project(client, "ISK")
    await _assign(client, team["system_id"], isk["system_id"])
    for start, pct in (("2026-04-20", 0), ("2026-05-04", 100)):
        resp = await client.post(
            _url(team["system_id"], isk["system_id"], "allocations"),
            json={"effective_from": start, "share_pct": pct},
        )
        assert resp.status_code == 201, resp.text

    row = await _row(client, team["system_id"], "ISK")
    # Served, and fed nothing: 0, not "not assigned".
    assert row["person_days"] == [10.0, 0.0, 10.0]
    assert row["coverage"] == ["full", "full", "full"]


async def test_the_earliest_version_cannot_be_deleted(client, team):
    isk = await _project(client, "ISK")
    await _assign(client, team["system_id"], isk["system_id"])
    first = (await _versions(client, team["system_id"], isk["system_id"]))[0]

    resp = await client.delete(
        _url(team["system_id"], isk["system_id"], "allocations", first["system_id"]),
        headers={"If-Match": first["etag"]},
    )
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "EARLIEST_VERSION_NOT_DELETABLE"


async def test_deleting_a_version_hands_its_days_to_the_one_before(client, team):
    isk = await _project(client, "ISK")
    await _assign(client, team["system_id"], isk["system_id"])
    added = (
        await client.post(
            _url(team["system_id"], isk["system_id"], "allocations"),
            json={"effective_from": "2026-04-20", "share_pct": 40},
        )
    ).json()

    resp = await client.delete(
        _url(team["system_id"], isk["system_id"], "allocations", added["system_id"]),
        headers={"If-Match": added["etag"]},
    )
    assert resp.status_code == 204, resp.text
    assert (await _row(client, team["system_id"], "ISK"))["person_days"] == [10.0, 10.0, 10.0]


async def test_a_version_repeating_the_one_before_is_marked_not_merged(client, team):
    isk = await _project(client, "ISK")
    await _assign(client, team["system_id"], isk["system_id"], share_pct=60)
    await client.post(
        _url(team["system_id"], isk["system_id"], "allocations"),
        json={"effective_from": "2026-04-20", "share_pct": 60},
    )

    versions = await _versions(client, team["system_id"], isk["system_id"])
    assert [v["same_as_previous"] for v in versions] == [False, True]


async def test_posting_onto_a_taken_date_replaces_that_version_and_needs_if_match(client, team):
    isk = await _project(client, "ISK")
    await _assign(client, team["system_id"], isk["system_id"])
    url = _url(team["system_id"], isk["system_id"], "allocations")
    added = (await client.post(url, json={"effective_from": "2026-04-20", "share_pct": 40})).json()

    blind = await client.post(url, json={"effective_from": "2026-04-20", "share_pct": 30})
    assert blind.status_code == 428
    resp = await client.post(
        url, json={"effective_from": "2026-04-20", "share_pct": 30},
        headers={"If-Match": added["etag"]},
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["system_id"] == added["system_id"]
    assert len(await _versions(client, team["system_id"], isk["system_id"])) == 2


async def test_redating_a_version_moves_its_days(client, team):
    isk = await _project(client, "ISK")
    await _assign(client, team["system_id"], isk["system_id"])
    added = (
        await client.post(
            _url(team["system_id"], isk["system_id"], "allocations"),
            json={"effective_from": "2026-05-04", "share_pct": 50},
        )
    ).json()

    resp = await client.patch(
        _url(team["system_id"], isk["system_id"], "allocations", added["system_id"]),
        json={"effective_from": "2026-04-20"},
        headers={"If-Match": added["etag"]},
    )
    assert resp.status_code == 200, resp.text
    assert (await _row(client, team["system_id"], "ISK"))["person_days"] == [10.0, 5.0, 5.0]


async def test_the_edit_changes_the_version_in_force_on_the_as_of_date(client, team):
    isk = await _project(client, "ISK")
    assigned = await _assign(client, team["system_id"], isk["system_id"], active_from="2026-01-01")
    await client.post(
        _url(team["system_id"], isk["system_id"], "allocations"),
        json={"effective_from": "2026-04-20", "share_pct": 50},
    )
    current = (await client.get(_url(team["system_id"]), params={"as_of": "2026-03-01"})).json()[0]
    assert current["share_pct"] == 100 and current["allocation_from"] == "2026-01-01"

    resp = await client.patch(
        _url(team["system_id"], isk["system_id"]),
        json={"as_of": "2026-03-01", "share_pct": 80},
        headers={"If-Match": current["etag"]},
    )
    assert resp.status_code == 200, resp.text
    versions = await _versions(client, team["system_id"], isk["system_id"])
    # The earlier version changed; the later one is untouched.
    assert [v["share_pct"] for v in versions] == [80, 50]
    assert assigned["allocation_count"] == 1


# ── periods ───────────────────────────────────────────────────────────────────

async def test_after_the_end_the_project_is_not_fed_and_a_straddling_sprint_counts_its_part(
    client, team
):
    isk = await _project(client, "ISK")
    billing = await _project(client, "Billing")
    await _assign(client, team["system_id"], isk["system_id"], active_to="2026-04-24")
    # Billing keeps S3 in the calendar once ISK has ended.
    await _assign(client, team["system_id"], billing["system_id"], share_pct=10)

    row = await _row(client, team["system_id"], "ISK")
    assert row["coverage"] == ["full", "part", "none"]
    assert row["person_days"] == [10.0, 5.0, None]

    preview = (await client.get(f"/api/v1/projects/{isk['system_id']}/team-capacity/preview")).json()
    # The push leaves S3 alone and writes S2's part only.
    dated = [s for s in preview["sprints"] if s["start_date"]]
    assert [(s["label"], s["proposed_available"], s["coverage"]) for s in dated] == [
        ("ISK-PI.1", 10, "full"), ("ISK-PI.2", 5, "part"),
    ]


async def test_a_version_outside_the_period_is_refused(client, team):
    isk = await _project(client, "ISK")
    await _assign(client, team["system_id"], isk["system_id"], active_to="2026-04-24")

    resp = await client.post(
        _url(team["system_id"], isk["system_id"], "allocations"),
        json={"effective_from": "2026-05-04", "share_pct": 50},
    )
    assert resp.status_code == 409
    assert resp.json()["detail"]["error"] == "ALLOCATION_OUTSIDE_PERIOD"


async def test_ending_before_a_later_version_deletes_it_after_a_preview_says_so(client, team):
    isk = await _project(client, "ISK")
    billing = await _project(client, "Billing")
    assigned = await _assign(client, team["system_id"], isk["system_id"], active_from="2026-01-01")
    await _assign(client, team["system_id"], billing["system_id"], share_pct=10)
    later = (
        await client.post(
            _url(team["system_id"], isk["system_id"], "allocations"),
            json={"effective_from": "2026-05-04", "share_pct": 40},
        )
    ).json()

    preview = await client.post(
        _url(team["system_id"], isk["system_id"], "allocations", "preview"),
        json={"action": "period", "active_from": "2026-01-01", "active_to": "2026-04-24"},
    )
    assert preview.status_code == 200, preview.text
    body = preview.json()
    assert body["deletes_version_ids"] == [later["system_id"]]
    assert body["affected_from"] == "2026-04-25" and body["affected_to"] is None
    moved = {(s["project_name"], s["start_date"], s["after_coverage"]) for s in body["sprints"]}
    assert moved == {("ISK", S2[0], "part"), ("ISK", S3[0], "none")}

    listed = (await client.get(_url(team["system_id"]))).json()
    current = next(r for r in listed if r["project_id"] == isk["system_id"])
    resp = await client.put(
        _url(team["system_id"], isk["system_id"], "period"),
        json={"active_from": "2026-01-01", "active_to": "2026-04-24"},
        headers={"If-Match": current["etag"]},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["active_to"] == "2026-04-24"
    assert [v["system_id"] for v in await _versions(client, team["system_id"], isk["system_id"])] == [
        assigned["allocation_id"]
    ]


async def test_a_later_start_moves_the_version_in_force_onto_it(client, team):
    isk = await _project(client, "ISK")
    await _assign(client, team["system_id"], isk["system_id"], active_from="2026-01-01")
    await client.post(
        _url(team["system_id"], isk["system_id"], "allocations"),
        json={"effective_from": "2026-03-01", "share_pct": 60},
    )
    current = (await client.get(_url(team["system_id"]))).json()[0]

    resp = await client.put(
        _url(team["system_id"], isk["system_id"], "period"),
        json={"active_from": "2026-04-01"},
        headers={"If-Match": current["etag"]},
    )
    assert resp.status_code == 200, resp.text
    versions = await _versions(client, team["system_id"], isk["system_id"])
    assert [(v["effective_from"], v["share_pct"]) for v in versions] == [("2026-04-01", 60)]


async def test_no_project_for_a_while_is_reported_as_an_unserved_span(client, team):
    isk = await _project(client, "ISK", (S1, S2))
    search = await _project(client, "Search", (S3,))
    await _assign(client, team["system_id"], isk["system_id"], active_to="2026-04-17")
    await _assign(client, team["system_id"], search["system_id"], active_from="2026-05-04")

    row = await _row(client, team["system_id"], "ISK")
    # ISK-PI.2 falls after ISK's period: no column of its own.
    assert row["labels"] == ["ISK-PI.1", "Search-PI.1"]
    assert row["unserved"] == [{"start_date": "2026-04-18", "end_date": "2026-05-03"}]


# ── end and continue ──────────────────────────────────────────────────────────

async def test_end_and_continue_hands_the_team_to_the_next_project(client, team):
    isk = await _project(client, "ISK")
    search = await _project(client, "Search")
    await _assign(client, team["system_id"], isk["system_id"], active_from="2026-01-01", share_pct=60)
    current = (await client.get(_url(team["system_id"]))).json()[0]
    body = {
        "ends_on": "2026-04-24", "project_id": search["system_id"], "starts_on": "2026-04-25",
        "share_pct": 60, "available_source": "factor",
    }

    preview = await client.post(
        _url(team["system_id"], isk["system_id"], "allocations", "preview"),
        json={"action": "continue", **body},
    )
    assert preview.status_code == 200, preview.text
    rows = {(s["project_name"], s["start_date"]): s for s in preview.json()["sprints"]}
    assert rows[("Search", S2[0])]["before_coverage"] == "none"
    assert rows[("Search", S2[0])]["after_pd"] == pytest.approx(3.0)
    assert rows[("ISK", S3[0])]["after_coverage"] == "none"
    assert rows[("ISK", S2[0])]["after_pd"] == pytest.approx(3.0)

    resp = await client.post(
        _url(team["system_id"], isk["system_id"], "end-and-continue"),
        json=body, headers={"If-Match": current["etag"]},
    )
    assert resp.status_code == 201, resp.text
    ended, started = resp.json()
    assert ended["active_to"] == "2026-04-24"
    assert started["project_id"] == search["system_id"]
    assert started["active_from"] == "2026-04-25" and started["share_pct"] == 60

    # One calendar across the handover: aligned sprints are one column each.
    search_row = await _row(client, team["system_id"], "Search")
    assert search_row["person_days"] == [None, 3.0, 6.0]
    assert search_row["coverage"] == ["none", "part", "full"]


async def test_the_remaining_capacity_can_pass_from_one_project_to_the_next(client, team):
    isk = await _project(client, "ISK")
    search = await _project(client, "Search")
    await _assign(client, team["system_id"], isk["system_id"], remaining=True, active_to="2026-04-24")

    resp = await _assign(
        client, team["system_id"], search["system_id"], remaining=True, active_from="2026-04-25"
    )
    assert resp["remaining"] is True


async def test_two_projects_taking_the_remainder_at_once_are_refused_with_the_date(client, team):
    isk = await _project(client, "ISK")
    search = await _project(client, "Search")
    await _assign(client, team["system_id"], isk["system_id"], remaining=True, active_to="2026-04-24")

    resp = await client.post(
        _url(team["system_id"]),
        json={"project_id": search["system_id"], "remaining": True, "active_from": "2026-04-20"},
    )
    assert resp.status_code == 409
    detail = resp.json()["detail"]
    assert detail["error"] == "REMAINING_TAKEN"
    assert detail["project_id"] == isk["system_id"]
    assert "20.04.2026" in detail["message"]


async def test_sprints_outside_the_periods_need_not_align(client, team):
    # Search ran on another cadence before it came to the team in June.
    isk = await _project(client, "ISK", (S1, S2, S3))
    search = await _project(client, "Search", (("2026-04-08", "2026-04-21"),))
    await _assign(client, team["system_id"], isk["system_id"])

    clash = await client.post(_url(team["system_id"]), json={"project_id": search["system_id"]})
    assert clash.status_code == 409
    assert clash.json()["detail"]["error"] == "SPRINT_DATES_MISALIGNED"

    await _assign(client, team["system_id"], search["system_id"], active_from="2026-06-01")


async def test_a_handover_need_not_align_with_a_pi_running_on_past_the_end(client, team):
    # ISK's PI runs on after ISK ends on 17.04; Search's starts on 20.04 with its
    # own numbering. The two PIs overlap, but never on a day both are served.
    isk = await _project(client, "ISK", (S1, S2, S3))
    search = await _project(client, "Search", (S2, S3))
    await _assign(client, team["system_id"], isk["system_id"])
    current = (await client.get(_url(team["system_id"]))).json()[0]

    resp = await client.post(
        _url(team["system_id"], isk["system_id"], "end-and-continue"),
        json={"ends_on": S1[1], "project_id": search["system_id"], "starts_on": "2026-04-18"},
        headers={"If-Match": current["etag"]},
    )
    assert resp.status_code == 201, resp.text
    assert (await _row(client, team["system_id"], "Search"))["person_days"] == [None, 10.0, 10.0]


# ── loads ─────────────────────────────────────────────────────────────────────

async def test_an_overload_ahead_of_time_is_named_with_its_date(client, team):
    isk = await _project(client, "ISK")
    search = await _project(client, "Search")
    await _assign(client, team["system_id"], isk["system_id"])
    await _assign(
        client, team["system_id"], search["system_id"], share_pct=20, active_from="2099-03-01"
    )

    body = (await client.get(f"{_TEAMS}/{team['system_id']}")).json()
    assert [load["share_pct"] for load in body["member_loads"]] == [100.0]
    assert body["upcoming_overloads"] == [
        {"member_id": body["member_loads"][0]["member_id"], "name": "Anna",
         "from_date": "2099-03-01", "share_pct": 120.0}
    ]


async def test_the_team_reads_its_loads_on_any_date(client, team):
    isk = await _project(client, "ISK")
    search = await _project(client, "Search")
    await _assign(client, team["system_id"], isk["system_id"])
    await _assign(
        client, team["system_id"], search["system_id"], share_pct=20, active_from="2099-03-01"
    )

    body = (
        await client.get(f"{_TEAMS}/{team['system_id']}", params={"as_of": "2099-03-01"})
    ).json()
    assert [load["share_pct"] for load in body["member_loads"]] == [120.0]
    # Nothing changes after that date, so nothing more is coming.
    assert body["upcoming_overloads"] == []
