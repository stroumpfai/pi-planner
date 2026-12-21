"""The PI forecast as a PNG: the chart and table of the forecast modal (spec/png-export.md §3).

Drawn from the same `pi_forecast_response` the modal reads, with the modal's own rules
ported from ``frontend/src/utils/piForecast.ts`` and ``src/utils/format.ts`` — keep the
two in step. Null is never zero: a sum over nothing known is None, and a cell prints "—".

The figures (`planning_block`, `change`, …) are pure, so they are tested without a
canvas; `render_forecast_png` lays them out; `export_forecast_png` reads and renders.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.pi import PI
from app.schemas.pi_forecast import PIForecastResponse, PIForecastTeam, PIForecastTeamSprint
from app.services.clock import utc_today
from app.services.date_format import fmt_date, fmt_sprint_range, fmt_stamp
from app.services.increment_term import DEFAULT_TERM, IncrementTerm, project_term
from app.services.pi_forecast import pi_forecast_response
from app.services.rendering import Canvas, DataAxes, HAlign, text_width_in

Figures = Sequence[PIForecastTeamSprint | None]
PlanningSource = Literal["saved", "live", "none"]

# ── the modal's figures ──────────────────────────────────────────────────────


def half_up(value: float, decimals: int) -> str:
    """``value`` to ``decimals`` places, a written .5 going up (format.ts ``halfUp``)."""
    scale = 10.0**decimals
    return f"{math.floor(value * scale + 1e-9 + 0.5) / scale:.{decimals}f}"


def fmt_pd(value: float) -> str:
    return half_up(value, 1)


def fmt_whole(value: float) -> str:
    return half_up(value, 0)


def fmt_factor(value: float) -> str:
    return half_up(value, 2)


def fmt_percent(ratio: float) -> str:
    return f"{half_up(ratio * 100, 0)}%"


def sum_known(values: Sequence[float | None]) -> float | None:
    """The sum of the known values; None when none is known."""
    known = [v for v in values if v is not None]
    return sum(known) if known else None


def _at(figures: Figures | None, index: int) -> PIForecastTeamSprint | None:
    return figures[index] if figures is not None and index < len(figures) else None


def planning_source(data: PIForecastResponse) -> PlanningSource:
    """A draft always reads live, even with a plan saved before it went back to draft."""
    if data.pi_state == "draft":
        return "live"
    if data.baseline is not None:
        return "saved"
    return "none" if data.pi_state == "closed" else "live"


@dataclass(frozen=True)
class TeamFigures:
    team_id: str
    team_name: str
    figures: Figures


@dataclass(frozen=True)
class PlanningBlock:
    source: PlanningSource
    teams: list[TeamFigures]
    plan: list[float | None]
    # Σ over the teams per sprint: what the plan is loaded against.
    forecast: list[float | None]
    available: list[float | None]


def _team_total(teams: Sequence[TeamFigures], index: int, which: Literal["forecast", "available_pd"]) -> float | None:
    values: list[float | None] = []
    for team in teams:
        figures = _at(team.figures, index)
        values.append(getattr(figures, which) if figures is not None else None)
    return sum_known(values)


def _live_teams(data: PIForecastResponse) -> list[TeamFigures]:
    return [TeamFigures(t.team_id, t.team_name, t.live) for t in data.teams]


def planning_block(data: PIForecastResponse) -> PlanningBlock:
    """The PI Planning block: saved, live or empty, by `planning_source`."""
    source = planning_source(data)
    teams: list[TeamFigures]
    plan: list[float | None]
    if source == "saved" and data.baseline is not None:
        teams = [TeamFigures(t.team_id, t.team_name, t.sprints) for t in data.baseline.teams]
        plan = list(data.baseline.plan)
    elif source == "live":
        teams = _live_teams(data)
        plan = list(data.plan)
    else:
        teams = []
        plan = [None] * len(data.sprints)
    indices = range(len(data.sprints))
    return PlanningBlock(
        source=source,
        teams=teams,
        plan=plan,
        forecast=[_team_total(teams, i, "forecast") for i in indices],
        available=[_team_total(teams, i, "available_pd") for i in indices],
    )


def live_totals(data: PIForecastResponse) -> tuple[list[float | None], list[float | None]]:
    """The live forecast and available PD per sprint, Σ over the teams."""
    teams = _live_teams(data)
    indices = range(len(data.sprints))
    return (
        [_team_total(teams, i, "forecast") for i in indices],
        [_team_total(teams, i, "available_pd") for i in indices],
    )


def load(plan: float | None, forecast: float | None) -> float | None:
    """Plan ÷ Forecast; None when either is unknown or the forecast is not above 0."""
    if plan is None or forecast is None or forecast <= 0:
        return None
    return plan / forecast


def _round(value: float, decimals: int) -> float:
    scale = 10.0**decimals
    return math.floor(value * scale + 1e-9 + 0.5) / scale


def change(live: float | None, saved: float | None, decimals: int) -> float | None:
    """A live figure's change since the save, in its displayed precision: a difference
    that rounds to nothing is no change. None when either side is unknown."""
    if live is None or saved is None:
        return None
    delta = _round(live, decimals) - _round(saved, decimals)
    rounded = _round(delta, decimals)
    return None if rounded == 0 else rounded


def share_text(figures: PIForecastTeamSprint | None) -> str | None:
    """A team's share as a cell reads it: ``80``, ``2 d`` or ``rest``."""
    if figures is None:
        return None
    if figures.remaining:
        return "rest"
    if figures.share_days is not None:
        return f"{figures.share_days:g} d"
    return str(figures.share_pct)


def share_range(figures: Figures) -> str | None:
    """The PI column of a share row: one value, or the range the sprints span."""
    known = [f for f in figures if f is not None]
    if not known:
        return None
    if all(not f.remaining and f.share_days is None for f in known):
        low = min(f.share_pct for f in known)
        high = max(f.share_pct for f in known)
        return str(low) if low == high else f"{low}–{high}"
    return ", ".join(dict.fromkeys(t for t in (share_text(f) for f in known) if t is not None))


def sprint_label(pi_name: str, sprint_number: int, max_pi_chars: int = 12) -> str:
    """``PI 09.2``: the PI part truncates, the sprint number never does (sprintLabels.ts)."""
    pi = pi_name if len(pi_name) <= max_pi_chars else f"{pi_name[: max(1, max_pi_chars - 1)]}…"
    return f"{pi}.{sprint_number}"


# ── the table, as rows of text ───────────────────────────────────────────────

Tone = Literal["blue", "green", "gray"]


@dataclass(frozen=True)
class Cell:
    """One figure: None prints "—"; ``change`` is the signed change since the save."""

    text: str | None
    change: float | None = None
    change_decimals: int = 0
    # Drawn on an orange pill: a load over 100 %, a share changed since the save.
    over: bool = False


@dataclass(frozen=True)
class Row:
    label: str
    cells: list[Cell]
    total: Cell
    strong: bool = False
    swatch: str | None = None


@dataclass(frozen=True)
class Block:
    """A block header: its title and the tags beside it."""

    title: str
    tags: list[tuple[str, Tone]] = field(default_factory=list)


TableLine = Block | Row


def _num(value: float | None, fmt: str) -> Cell:
    if value is None:
        return Cell(None)
    return Cell(fmt_pd(value) if fmt == "pd" else fmt_whole(value))


def team_rows(figures: Figures, unit: str, saved: Figures | None = None) -> list[Row]:
    """A team's share, available and forecast rows, with the change since the save when
    ``saved`` is given (the Forecast block), without it in the PI Planning block."""
    n = len(figures)
    available = sum_known([f.available_pd if f else None for f in figures])
    forecast = sum_known([f.forecast if f else None for f in figures])

    share_cells: list[Cell] = []
    for i, f in enumerate(figures):
        text = share_text(f)
        before = share_text(_at(saved, i)) if saved is not None else None
        share_cells.append(Cell(text, over=text is not None and before is not None and before != text))

    def with_change(live: float | None, was: float | None, decimals: int) -> Cell:
        if live is None:
            return Cell(None)
        text = fmt_pd(live) if decimals == 1 else fmt_whole(live)
        moved = change(live, was, decimals) if saved is not None else None
        return Cell(text, change=moved, change_decimals=decimals)

    saved_available = sum_known([_field(_at(saved, i), "available_pd") for i in range(n)]) \
        if saved is not None else None
    saved_forecast = sum_known([_field(_at(saved, i), "forecast") for i in range(n)]) \
        if saved is not None else None

    return [
        Row("Share of team [%]", share_cells, Cell(share_range(figures))),
        Row(
            "Available [PD]",
            [with_change(f.available_pd if f else None, _field(_at(saved, i), "available_pd"), 1)
             for i, f in enumerate(figures)],
            with_change(available, saved_available, 1),
        ),
        Row(
            f"Forecast [{unit}]",
            [with_change(f.forecast if f else None, _field(_at(saved, i), "forecast"), 0)
             for i, f in enumerate(figures)],
            with_change(forecast, saved_forecast, 0),
            strong=saved is not None,
        ),
    ]


def _field(figures: PIForecastTeamSprint | None, name: Literal["available_pd", "forecast"]) -> float | None:
    return getattr(figures, name) if figures is not None else None


def _planning_tags(
    data: PIForecastResponse, block: PlanningBlock, provenance: bool, term: IncrementTerm,
) -> list[tuple[str, Tone]]:
    if block.source == "none":
        return [("No plan saved", "gray")]  # a fact, not provenance: always shown
    if not provenance:
        return []
    if block.source == "live":
        live = f"Live · saved when the {term.lower_one} starts" if data.pi_state == "draft" else "Live · no plan saved"
        return [(live, "gray")]
    baseline = data.baseline
    if baseline is None:
        return []
    how = f"{term.one} started" if baseline.trigger == "pi_started" else "saved again"
    by = f" · by {baseline.saved_by}" if baseline.saved_by else ""
    return [(f"Saved {fmt_date(baseline.saved_at.date())} · {how}{by}", "green")]


def table_lines(
    data: PIForecastResponse, block: PlanningBlock, *, provenance: bool, term: IncrementTerm = DEFAULT_TERM,
) -> list[TableLine]:
    """The table under the chart, block by block, as the modal lays it out."""
    unit = data.effort_unit
    saved = block.source == "saved"
    lines: list[TableLine] = []

    for team in data.teams:
        title = f"Forecast · {team.team_name}" if len(data.teams) > 1 else "Forecast"
        tag = "Live · change since the plan was saved" if saved else "Live"
        lines.append(Block(title, [(tag, "blue")] if provenance else []))
        saved_figures = next((t.figures for t in block.teams if t.team_id == team.team_id), []) if saved else None
        lines.extend(team_rows(team.live, unit, saved_figures))
    if not data.teams:
        lines.append(Block("Forecast", [("No team serves this project", "gray")]))

    lines.append(Block(f"{term.one} Planning", _planning_tags(data, block, provenance, term)))
    for planned_team in block.teams:
        lines.extend(team_rows(planned_team.figures, unit))
    planned_total = sum_known(block.plan)
    lines.append(Row(
        f"Plan [{unit}]", [_num(v, "whole") for v in block.plan], _num(planned_total, "whole"), strong=True,
    ))

    def load_cell(value: float | None) -> Cell:
        return Cell(None) if value is None else Cell(fmt_percent(value), over=value > 1)

    lines.append(Row(
        "Load [%]",
        [load_cell(load(p, block.forecast[i] if i < len(block.forecast) else None)) for i, p in enumerate(block.plan)],
        load_cell(load(planned_total, sum_known(block.forecast))),
    ))

    if data.last_csv_import_at is not None:
        done_tag = f"Live · last CSV import {fmt_stamp(data.last_csv_import_at)}"
    else:
        done_tag = "Live · no CSV import yet"
    lines.append(Block("Done", [(done_tag, "blue")] if provenance else []))
    achieved = data.achieved
    for label, attr, strong, swatch in (
        (f"Achieved [{unit}]", "achieved", True, None),
        (f"Committed [{unit}]", "committed", False, _COMMITTED),
        (f"Uncommitted [{unit}]", "uncommitted", False, _UNCOMMITTED),
    ):
        values: list[float | None] = [getattr(a, attr) if a is not None else None for a in achieved]
        lines.append(Row(label, [_num(v, "whole") for v in values], _num(sum_known(values), "whole"),
                         strong=strong, swatch=swatch))
    return lines


# ── drawing ──────────────────────────────────────────────────────────────────

_DPI = 150
_EDGE_PAD_IN = 0.1   # the even white border every PNG export has once trimmed
_TITLE_H = 0.35      # the band Canvas.title draws in
_LEGEND_H = 0.32
_HEAD_H = 0.62       # sprint header: label, dates, status
_CHART_H = 1.7
_BLOCK_H = 0.36
_ROW_H = 0.24
_FOOTER_H = 0.3
_LABEL_W = 1.9
_SPRINT_W = 1.2
_PI_W = 1.0
_PANEL_W = 2.3
_PANEL_GAP = 0.3
_INSET = 0.08        # text inset from a column's edge

# Tailwind's palette, as the modal uses it.
_INK = "#111827"
_TEXT = "#374151"
_MUTED = "#6b7280"
_FAINT = "#9ca3af"
_DASH_COLOR = "#d1d5db"
_RULE = "#e5e7eb"
_PI_FILL = "#f9fafb"
_COMMITTED = "#1d4ed8"
_UNCOMMITTED = "#fb923c"
_UNCOMMITTED_LIGHT = "#fed7aa"
_PLANNED_EDGE = "#1d4ed8"
_PLANNED_FILL = "#dbeafe"
_OVER_EDGE = "#ea580c"
_OVER_FILL = "#ffedd5"
_OVER_TEXT = "#9a3412"
_UP = "#15803d"
_DOWN = "#c2410c"
_TONES: dict[Tone, tuple[str, str]] = {  # fill, text
    "blue": ("#dbeafe", "#1e3a8a"),
    "green": ("#dcfce7", "#166534"),
    "gray": ("#f3f4f6", "#4b5563"),
}
_STATUS = {
    "closed": ("Closed", "#15803d"),
    "running": ("Running", "#1d4ed8"),
    "future": ("Not started", _MUTED),
}


class _Sheet:
    """The whole canvas in inches, y growing downwards as a page is read."""

    def __init__(self, canvas: Canvas, width: float, height: float) -> None:
        self.ax: DataAxes = canvas.sub(0.0, 0.0, width, height)
        self.ax.set_xlim(0.0, width)
        self.ax.set_ylim(0.0, height)
        self.height = height

    def rect(self, x: float, top: float, w: float, h: float, *, fill: str | None = None,
             edge: str | None = None, linewidth: float = 1.0, zorder: float = 1.0) -> None:
        if w <= 0 or h <= 0:
            return
        self.ax.rect(x, self.height - top - h, w, h, facecolor=fill, edgecolor=edge,
                     linewidth=linewidth, zorder=zorder)

    def line(self, x0: float, y0: float, x1: float, y1: float, *, color: str, linewidth: float = 1.0,
             dashed: bool = False, zorder: float = 2.0) -> None:
        self.ax.line(x0, self.height - y0, x1, self.height - y1, color=color, linewidth=linewidth,
                     linestyle="dashed" if dashed else "solid", zorder=zorder)

    def text(self, x: float, y: float, s: str, *, size: float = 7.5, bold: bool = False,
             color: str = _INK, ha: HAlign = "left", zorder: float = 3.0) -> None:
        """``s`` centred vertically on ``y``."""
        self.ax.text(x, self.height - y, s, ha=ha, va="center", fontsize=size, bold=bold,
                     color=color, zorder=zorder)

    def dashed_box(self, x: float, top: float, w: float, h: float, *, edge: str, linewidth: float) -> None:
        for x0, y0, x1, y1 in ((x, top, x + w, top), (x + w, top, x + w, top + h),
                               (x, top + h, x + w, top + h), (x, top, x, top + h)):
            self.line(x0, y0, x1, y1, color=edge, linewidth=linewidth, dashed=True, zorder=2.5)

    def striped(self, x: float, top: float, w: float, h: float) -> None:
        """The uncommitted fill: orange stripes at 45° over a light orange box."""
        self.rect(x, top, w, h, fill=_UNCOMMITTED_LIGHT, zorder=2.0)
        step = 0.05
        # Lines y = top + h - (u - x) + c: walk c along the box's left and bottom edges.
        offset = -h
        while offset < w:
            # The segment of the 45° line through (x + offset, top + h) inside the box.
            start_u = max(0.0, offset)
            end_u = min(w, offset + h)
            if end_u > start_u:
                self.line(x + start_u, top + h - (start_u - offset), x + end_u, top + h - (end_u - offset),
                          color=_UNCOMMITTED, linewidth=1.2, zorder=2.1)
            offset += step


def _width(text: str, size: float, bold: bool = False) -> float:
    return text_width_in(text, size, bold=bold, dpi=_DPI)


def _fit(text: str, max_w: float, size: float, bold: bool = False) -> str:
    if _width(text, size, bold) <= max_w:
        return text
    while text and _width(text + "…", size, bold) > max_w:
        text = text[:-1]
    return text.rstrip() + "…"


def _wrap(text: str, max_w: float, size: float) -> list[str]:
    lines: list[str] = []
    current = ""
    for word in text.split():
        candidate = f"{current} {word}".strip()
        if current and _width(candidate, size) > max_w:
            lines.append(current)
            current = word
        else:
            current = candidate
    if current:
        lines.append(current)
    return lines


def _tag(sheet: _Sheet, x: float, y: float, text: str, tone: Tone) -> float:
    """A tag pill starting at ``x``, centred on ``y``; returns where it ends."""
    fill, ink = _TONES[tone]
    # Measured glyphs run a little wider once rendered: pad generously.
    w = _width(text, 6) * 1.04 + 0.14
    sheet.rect(x, y - 0.08, w, 0.16, fill=fill, zorder=1.5)
    sheet.text(x + 0.06, y, text, size=6, color=ink)
    return x + w


def _draw_cell(sheet: _Sheet, right: float, y: float, cell: Cell, bold: bool) -> None:
    x = right
    if cell.change is not None:
        up = cell.change > 0
        magnitude = abs(cell.change)
        label = ("+" if up else "−") + (fmt_pd(magnitude) if cell.change_decimals == 1 else fmt_whole(magnitude))
        sheet.text(x, y, label, size=6, bold=True, color=_UP if up else _DOWN, ha="right")
        x -= _width(label, 6, True) + 0.04
    if cell.text is None:
        sheet.text(x, y, "—", color=_DASH_COLOR, ha="right")
        return
    if cell.over:
        w = _width(cell.text, 7.5, True)
        sheet.rect(x - w - 0.03, y - 0.08, w + 0.06, 0.16, fill=_OVER_FILL, zorder=1.5)
        sheet.text(x, y, cell.text, bold=True, color=_OVER_TEXT, ha="right")
        return
    sheet.text(x, y, cell.text, bold=bold, ha="right")


def _legend(sheet: _Sheet, x: float, y: float) -> None:
    for label, kind in (("Planned", "planned"), ("Done committed", "committed"),
                        ("Done uncommitted", "uncommitted"), ("Forecast", "forecast"),
                        ("Forecast when saved", "saved")):
        if kind == "planned":
            sheet.rect(x, y - 0.06, 0.12, 0.12, fill=_PLANNED_FILL)
            sheet.dashed_box(x, y - 0.06, 0.12, 0.12, edge=_PLANNED_EDGE, linewidth=0.8)
            mark_w = 0.12
        elif kind == "committed":
            sheet.rect(x, y - 0.06, 0.12, 0.12, fill=_COMMITTED)
            mark_w = 0.12
        elif kind == "uncommitted":
            sheet.striped(x, y - 0.06, 0.12, 0.12)
            mark_w = 0.12
        else:
            mark_w = 0.22
            sheet.line(x, y, x + mark_w, y, color=_INK if kind == "forecast" else _MUTED,
                       linewidth=2.2 if kind == "forecast" else 1.4, dashed=kind == "saved")
        sheet.text(x + mark_w + 0.05, y, label, size=7, color=_TEXT)
        x += mark_w + 0.05 + _width(label, 7) + 0.25


@dataclass(frozen=True)
class _Columns:
    x0: float
    n: int

    @property
    def label_right(self) -> float:
        return self.x0 + _LABEL_W

    def sprint(self, i: int) -> float:
        return self.label_right + i * _SPRINT_W

    @property
    def pi(self) -> float:
        return self.sprint(self.n)

    @property
    def right(self) -> float:
        return self.pi + _PI_W


def _sprint_header(
    sheet: _Sheet, cols: _Columns, top: float, data: PIForecastResponse, pi_name: str, term: IncrementTerm,
) -> None:
    sheet.text(cols.x0 + _INSET, top + 0.14, _fit(pi_name, _LABEL_W - 2 * _INSET, 6.5), size=6.5, color=_MUTED)
    for i, sprint in enumerate(data.sprints):
        x = cols.sprint(i) + _INSET
        inner = _SPRINT_W - 2 * _INSET
        sheet.text(x, top + 0.14, _fit(sprint_label(pi_name, sprint.sprint_number), inner, 8, True), size=8, bold=True)
        sheet.text(x, top + 0.32, fmt_sprint_range(sprint.start_date, sprint.end_date), size=6.5, color=_MUTED)
        status, color = _STATUS[sprint.status]
        sheet.text(x, top + 0.5, status, size=6.5, bold=True, color=color)
    right = cols.right - _INSET
    sheet.text(right, top + 0.14, _fit(term.one, _SPRINT_W, 8, True), size=8, bold=True, ha="right")
    sheet.text(right, top + 0.32, f"Σ {len(data.sprints)} sprints", size=6.5, color=_MUTED, ha="right")


def _chart(sheet: _Sheet, cols: _Columns, top: float, data: PIForecastResponse, block: PlanningBlock) -> None:
    live_forecast, _ = live_totals(data)
    saved = block.forecast if block.source == "saved" else None
    heights: list[float] = []
    for i in range(len(data.sprints)):
        achieved = data.achieved[i] if i < len(data.achieved) else None
        heights += [data.plan[i] or 0.0, (achieved.achieved if achieved else None) or 0.0,
                    live_forecast[i] or 0.0, (saved[i] if saved else None) or 0.0]
    peak = max([1.0, *heights]) * 1.1
    base = top + _CHART_H - 0.06
    room = _CHART_H - 0.3  # head room for the forecast's value

    def up(value: float) -> float:
        return value / peak * room

    for i, sprint in enumerate(data.sprints):
        x0 = cols.sprint(i) + _INSET
        inner = _SPRINT_W - 2 * _INSET
        bar_w = inner * 0.55
        bar_x = x0 + (inner - bar_w) / 2
        forecast = live_forecast[i]
        plan = data.plan[i] if i < len(data.plan) else None
        sheet.line(x0, base, x0 + inner, base, color=_DASH_COLOR, linewidth=1.0)
        if sprint.status == "closed":
            done = data.achieved[i] if i < len(data.achieved) else None
            committed = up((done.committed if done else None) or 0.0)
            uncommitted = up((done.uncommitted if done else None) or 0.0)
            sheet.rect(bar_x, base - committed, bar_w, committed, fill=_COMMITTED, zorder=2.0)
            if uncommitted > 0:
                sheet.striped(bar_x, base - committed - uncommitted, bar_w, uncommitted)
        elif plan is not None and plan > 0:
            over = forecast is not None and plan > forecast
            h = up(plan)
            sheet.rect(bar_x, base - h, bar_w, h, fill=_OVER_FILL if over else _PLANNED_FILL, zorder=2.0)
            sheet.dashed_box(bar_x, base - h, bar_w, h, edge=_OVER_EDGE if over else _PLANNED_EDGE, linewidth=1.1)
        saved_forecast = saved[i] if saved is not None else None
        saved_y: float | None = None
        if saved_forecast is not None and forecast is not None and change(forecast, saved_forecast, 0) is not None:
            saved_y = base - up(saved_forecast)
            sheet.line(x0 + 0.04, saved_y, x0 + inner - 0.04, saved_y, color=_MUTED, linewidth=1.4,
                       dashed=True, zorder=3.0)
        if forecast is not None:
            y = base - up(forecast)
            sheet.line(x0 + 0.04, y, x0 + inner - 0.04, y, color=_INK, linewidth=2.2, zorder=3.1)
            # The value sits above its line, or under it when the saved line is just above.
            crowded = saved_y is not None and 0 <= y - saved_y < 0.2
            sheet.text(x0 + inner, y + 0.1 if crowded else y - 0.09, fmt_whole(forecast), size=7, bold=True,
                       ha="right", zorder=3.2)


def _lines_height(lines: Sequence[TableLine]) -> float:
    return sum(_BLOCK_H if isinstance(line, Block) else _ROW_H for line in lines)


def _table(sheet: _Sheet, cols: _Columns, top: float, lines: Sequence[TableLine]) -> float:
    y = top
    for line in lines:
        if isinstance(line, Block):
            sheet.line(cols.x0, y + 0.04, cols.right, y + 0.04, color=_RULE, linewidth=0.8, zorder=1.8)
            mid = y + 0.22
            title = line.title.upper()
            sheet.text(cols.x0 + _INSET, mid, title, size=6.5, bold=True, color="#4b5563")
            x = cols.x0 + _INSET + _width(title, 6.5, True) + 0.1
            for text, tone in line.tags:
                x = _tag(sheet, x, mid, text, tone) + 0.06
            y += _BLOCK_H
            continue
        mid = y + _ROW_H / 2
        x = cols.x0 + 0.22
        if line.swatch:
            sheet.rect(x, mid - 0.035, 0.07, 0.07, fill=line.swatch)
            x += 0.11
        label = _fit(line.label, cols.label_right - x - _INSET, 7.5, line.strong)
        sheet.text(x, mid, label, bold=line.strong, color=_INK if line.strong else "#4b5563")
        for i, cell in enumerate(line.cells[: cols.n]):
            _draw_cell(sheet, cols.sprint(i + 1) - _INSET, mid, cell, line.strong)
        _draw_cell(sheet, cols.right - _INSET, mid, line.total, line.strong)
        y += _ROW_H
    return y


@dataclass(frozen=True)
class _Summary:
    """The summary panel's figures (the modal's left panel).

    For the one team serving the project, or — ``team`` is None — for all of
    ``teams`` together: the figures are the project's either way, so several
    teams never stand under one team's name.
    """

    team: PIForecastTeam | None
    teams: Sequence[PIForecastTeam]
    forecast: float | None
    available: float | None
    saved_forecast: float | None
    saved_available: float | None
    planned: float | None


def _summaries(data: PIForecastResponse, block: PlanningBlock) -> list[_Summary]:
    """The panel's one summary: the team's, or "All teams" when several serve the
    project — as the modal shows it. None for a project no team serves."""
    if not data.teams:
        return []
    forecast, available = live_totals(data)
    saved = block.source == "saved"
    return [
        _Summary(
            team=data.teams[0] if len(data.teams) == 1 else None,
            teams=data.teams,
            forecast=sum_known(forecast),
            available=sum_known(available),
            saved_forecast=sum_known(block.forecast) if saved else None,
            saved_available=sum_known(block.available) if saved else None,
            planned=sum_known(data.plan),
        )
    ]


_NO_TEAM = "No team serves this project, so there is no forecast. Plan and Done still read from the board."


def _panel_height(summaries: Sequence[_Summary]) -> float:
    if not summaries:
        return 0.2 + 0.17 * len(_wrap(_NO_TEAM, _PANEL_W - 0.2, 7.5))
    return sum(_summary_height(s) for s in summaries)


def _summary_height(summary: _Summary) -> float:
    """One team's basis box is three lines; All teams lists a line per team."""
    return 3.35 if summary.team is not None else 2.1 + _basis_list_height(summary) + 0.5


def _basis_list_height(summary: _Summary) -> float:
    return 0.3 + 0.17 * len(summary.teams)


def _panel(sheet: _Sheet, top: float, unit: str, summaries: Sequence[_Summary], term: IncrementTerm) -> None:
    x = 0.1
    w = _PANEL_W - 0.2
    if not summaries:
        for i, line in enumerate(_wrap(_NO_TEAM, w, 7.5)):
            sheet.text(x, top + 0.15 + 0.17 * i, line, color="#4b5563")
        return
    y = top
    dash = "—"
    for s in summaries:
        name = s.team.team_name if s.team is not None else "All teams"
        sheet.text(x, y + 0.15, _fit(name, w, 11, True), size=11, bold=True)
        whose = (
            f"{share_range(s.team.live) or dash}% of the team" if s.team is not None
            else f"{len(s.teams)} teams"
        )
        sheet.text(x, y + 0.36, f"{whose} · unit {unit}", size=6.5, color=_MUTED)

        sheet.text(x, y + 0.66, _fit(f"{term.one} forecast".upper(), w, 6, True), size=6, bold=True, color=_MUTED)
        figure = fmt_whole(s.forecast) if s.forecast is not None else dash
        sheet.text(x, y + 0.92, figure, size=20, bold=True)
        sheet.text(x + _width(figure, 20, True) + 0.06, y + 0.97, unit, size=8, color=_MUTED)
        available = fmt_pd(s.available) if s.available is not None else dash
        sheet.text(x, y + 1.2, f"from {available} PD available", size=7, color=_TEXT)
        if s.saved_forecast is not None or s.saved_available is not None:
            was_f = fmt_whole(s.saved_forecast) if s.saved_forecast is not None else dash
            was_a = fmt_pd(s.saved_available) if s.saved_available is not None else dash
            sheet.text(x, y + 1.37, _fit(f"{was_f} {unit} from {was_a} PD when saved", w, 6.5), size=6.5, color=_MUTED)

        room = s.forecast - (s.planned or 0.0) if s.forecast is not None else None
        planned = f"{fmt_whole(s.planned)} {unit}" if s.planned is not None else dash
        sheet.text(x, y + 1.65, "Planned", size=7.5, color="#4b5563")
        sheet.text(x + w, y + 1.65, planned, size=7.5, bold=True, ha="right")
        over = room is not None and room < 0
        room_label = "Over the forecast" if over else _fit(f"Room left in {term.lower_one}", w * 0.6, 7.5)
        sheet.text(x, y + 1.85, room_label, size=7.5, color="#4b5563")
        room_text = f"{fmt_whole(abs(room))} {unit}" if room is not None else dash
        sheet.text(x + w, y + 1.85, room_text, size=7.5, bold=True, color=_DOWN if over else _UP, ha="right")

        box_top = y + 2.1
        ink = "#1e3a8a"
        if s.team is None:
            sheet.rect(x, box_top, w, _basis_list_height(s), fill="#eff6ff", zorder=1.0)
            sheet.text(x + 0.08, box_top + 0.16, "Basis · each team's own", size=6.5, bold=True, color=ink)
            for i, each in enumerate(s.teams):
                factor = each.basis.planning_factor if each.basis is not None else None
                figure = f"{fmt_factor(factor)} {unit}/PD" if factor is not None else "not measured"
                line_y = box_top + 0.36 + 0.17 * i
                room_for_name = w - 0.16 - _width(figure, 6.5, True) - 0.08
                sheet.text(x + 0.08, line_y, _fit(each.team_name, room_for_name, 6.5), size=6.5, color=ink)
                sheet.text(x + w - 0.08, line_y, figure, size=6.5, bold=True, color=ink, ha="right")
            y += _summary_height(s)
            continue
        sheet.rect(x, box_top, w, 0.75, fill="#eff6ff", zorder=1.0)
        n = s.team.forecast_sprints
        basis = s.team.basis
        sheet.text(x + 0.08, box_top + 0.16, f"Basis · forecast window {n} sprint{'' if n == 1 else 's'}",
                   size=6.5, bold=True, color=ink)
        if basis is not None and basis.planning_factor is not None:
            cap = fmt_pd(basis.avg_capacity) if basis.avg_capacity is not None else dash
            vel = fmt_whole(basis.avg_velocity) if basis.avg_velocity is not None else dash
            sheet.text(x + 0.08, box_top + 0.36, f"Ø {cap} PD → Ø {vel} {unit}", size=6.5, color=ink)
            sheet.text(x + 0.08, box_top + 0.55, f"= {fmt_factor(basis.planning_factor)} {unit}/PD",
                       size=6.5, bold=True, color=ink)
        else:
            sheet.text(x + 0.08, box_top + 0.36, "No closed sprint measured yet.", size=6.5, color=ink)
        y += _summary_height(s)


def render_forecast_png(
    data: PIForecastResponse,
    pi_name: str,
    *,
    show_summary: bool = False,
    show_provenance: bool = True,
    show_export_date: bool = False,
    term: IncrementTerm = DEFAULT_TERM,
) -> bytes:
    """The forecast modal's chart and table (and its left panel, with ``show_summary``)."""
    block = planning_block(data)
    lines = table_lines(data, block, provenance=show_provenance, term=term)
    summaries = _summaries(data, block)

    panel_w = _PANEL_W + _PANEL_GAP if show_summary else 0.0
    cols = _Columns(x0=panel_w, n=len(data.sprints))
    width = cols.right
    content_top = _TITLE_H + _LEGEND_H
    table_h = _HEAD_H + _CHART_H + _lines_height(lines)
    body_h = max(table_h, _panel_height(summaries)) if show_summary else table_h
    footer_h = _FOOTER_H if show_export_date else 0.0
    height = content_top + body_h + footer_h + 0.05

    canvas = Canvas(width, height, dpi=_DPI)
    canvas.title(f"{pi_name}: forecast vs plan", fontsize=10, bold=True)
    sheet = _Sheet(canvas, width, height)

    _legend(sheet, cols.x0 + _INSET, _TITLE_H + _LEGEND_H / 2)
    if show_summary:
        _panel(sheet, content_top, data.effort_unit, summaries, term)
        sheet.line(_PANEL_W + _PANEL_GAP / 2, content_top, _PANEL_W + _PANEL_GAP / 2, content_top + body_h,
                   color=_RULE, linewidth=0.8)

    # The PI column's shading, behind its header, chart and rows.
    sheet.rect(cols.pi, content_top, _PI_W, table_h, fill=_PI_FILL, zorder=0.5)
    sheet.line(cols.pi, content_top, cols.pi, content_top + table_h, color=_RULE, linewidth=0.8, zorder=0.6)

    _sprint_header(sheet, cols, content_top, data, pi_name, term)
    _chart(sheet, cols, content_top + _HEAD_H, data, block)
    _table(sheet, cols, content_top + _HEAD_H + _CHART_H, lines)

    if show_export_date:
        sheet.text(width, height - footer_h / 2, f"Exported {fmt_date(utc_today())}", size=7, color=_FAINT, ha="right")

    return canvas.to_png(trim_pad_in=_EDGE_PAD_IN)


async def export_forecast_png(
    db: AsyncSession,
    pi: PI,
    *,
    show_summary: bool = False,
    show_provenance: bool = True,
    show_export_date: bool = False,
) -> bytes:
    """The PI's forecast image, from the figures the forecast modal reads."""
    data = await pi_forecast_response(db, pi)
    return render_forecast_png(
        data, pi.name,
        show_summary=show_summary, show_provenance=show_provenance, show_export_date=show_export_date,
        term=await project_term(db, pi.project_id),
    )
