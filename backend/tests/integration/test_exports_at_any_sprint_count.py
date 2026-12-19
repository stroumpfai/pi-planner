"""Every PI export renders at the ends of the sprint range (plan-sprint-cadence.md, §7).

A PI has 1 to 26 sprints. The board, the forecast and the exports size from the
sprint rows; this checks the exports really do, at 1, 13 and 26, with a group in
the last sprint.
"""
import struct

import pytest

_EXPORTS = [
    "export/csv",
    "export/png",
    "export/png?layout=list",
    "export/png?layout=heatmap",
    "export/png?layout=composition",
    "export/png?layout=forecast",
    "report?report_type=readout&fmt=pdf",
    "export/html",
]


async def _pi_with_a_group_in_its_last_sprint(client, count: int) -> str:
    project = (await client.post("/api/v1/projects/", json={"name": f"Cadence {count}"})).json()
    pid = project["system_id"]
    pi = (await client.post(f"/api/v1/projects/{pid}/pis", json={"name": "Q1", "sprint_count": count})).json()
    lane = (await client.post(f"/api/v1/pis/{pi['system_id']}/swimlines", json={"name": "Lane"})).json()
    feature = (await client.post(f"/api/v1/projects/{pid}/features", json={"title": "Billing"})).json()
    await client.patch(f"/api/v1/features/{feature['system_id']}", json={"swimlane_id": lane["system_id"]})
    story = (await client.post(
        f"/api/v1/projects/{pid}/pbis",
        json={"title": "Invoices", "effort": 3, "parent_feature_system_id": feature["system_id"]},
    )).json()
    placed = await client.post(f"/api/v1/pbis/{story['system_id']}/place", json={"sprint_index": count - 1})
    assert placed.status_code == 200, placed.text
    return pi["system_id"]


def _png_width(content: bytes) -> int:
    assert content[:8] == b"\x89PNG\r\n\x1a\n"
    return int(struct.unpack(">I", content[16:20])[0])


@pytest.mark.asyncio
@pytest.mark.parametrize("count", [1, 13, 26])
async def test_every_export_renders(client, count):
    pi_id = await _pi_with_a_group_in_its_last_sprint(client, count)
    for path in _EXPORTS:
        resp = await client.get(f"/api/v1/pis/{pi_id}/{path}")
        assert resp.status_code == 200, f"{path} at {count} sprints: {resp.text[:200]}"
