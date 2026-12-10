"""PI export service: generates CSV and PNG exports for a planned PI."""

import csv
import io
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from typing import TypedDict

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models.feature import Feature
from app.models.group import Group
from app.models.pbi import PBI
from app.models.pi import PI
from app.models.pi_event import DEFAULT_EVENT_COLOR, PIEvent
from app.models.project import Project
from app.models.project_state import ProjectState
from app.models.sprint import Sprint
from app.models.swimline import Swimline
from app.schemas.holiday import SprintHoliday
from app.services.clock import utc_today
from app.services.date_format import fmt_date, fmt_sprint_range
from app.services.effort import (
    pi_effort_and_available,
    sprint_efforts_for_pi,
    sprint_swimline_efforts,
    sprint_swimline_item_counts,
    sprint_utilization,
    swimline_efforts,
)
from app.services.pi_forecast_png import export_forecast_png
from app.services.pi_holidays import pi_sprint_holidays
from app.services.rendering import Canvas, DataAxes, HAlign, text_width_in
from app.services.work_item_url import build_work_item_url


@dataclass
class PNGExportOptions:
    layout: str = "roadmap"  # "roadmap" | "list" | "heatmap" | "composition" | "forecast"
    show_pi_effort: bool = False
    show_sprint_effort: bool = False
    show_swimlane_effort: bool = False  # roadmap only
    show_events: bool = False  # roadmap + list: the timeline band under the sprint header
    show_event_lines: bool = True  # with show_events: a dashed line from each event down the chart
    swimlane_text_center: bool = False  # roadmap only
    show_export_date: bool = False
    split_by_swimline: bool = False  # list only
    show_id: bool = False  # list only
    show_forecast_summary: bool = False  # forecast only: the modal's left panel beside the chart
    show_provenance: bool = True  # forecast only: each block header names its source



def _event_x(
    event_date: date,
    dated_sprints: list[tuple[int, date, date]],
    num_sprints: int,
) -> float | None:
    """Map an event date to an x-axis coordinate. Returns None if no sprint dates."""
    if not dated_sprints:
        return None
    sorted_sprints = sorted(dated_sprints)
    for sprint_index, start, end in sorted_sprints:
        if start <= event_date <= end:
            span = (end - start).days or 1
            frac = (event_date - start).days / span
            return sprint_index + frac
    first_start = min(s for _, s, _ in sorted_sprints)
    if event_date < first_start:
        return 0.0
    return float(num_sprints)


def _csv_safe(value: str) -> str:
    """Guard against spreadsheet formula injection (OWASP): a leading =, +, -, @,
    tab, or CR would be executed as a formula when the CSV is opened in Excel."""
    if value and value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{value}"
    return value


async def export_pi_csv(db: AsyncSession, pi: PI) -> str:
    """Return a CSV string of all PBIs whose parent feature is in this PI."""
    pbi_state = aliased(ProjectState)
    feature_state = aliased(ProjectState)
    result = await db.execute(
        select(
            PBI.user_id.label("pbi_user_id"),
            PBI.title.label("pbi_title"),
            pbi_state.value.label("pbi_state"),
            Feature.user_id.label("feature_user_id"),
            Feature.title.label("feature_title"),
            feature_state.value.label("feature_state"),
            Group.sprint_index.label("sprint_index"),
            Swimline.name.label("swimlane_name"),
            Swimline.order_index.label("swimlane_order"),
        )
        .join(Feature, PBI.parent_feature_system_id == Feature.system_id)
        .outerjoin(pbi_state, PBI.state_id == pbi_state.system_id)
        .outerjoin(feature_state, Feature.state_id == feature_state.system_id)
        .outerjoin(Group, PBI.group_id == Group.system_id)
        .outerjoin(Swimline, Group.swimline_id == Swimline.system_id)
        .where(Feature.pi_id == pi.system_id)
        .order_by(
            Swimline.order_index.asc().nullslast(),
            Feature.title.asc(),
            PBI.title.asc(),
        )
    )
    rows = result.all()

    # Work-item deep links are derived from the project's link config; the url
    # columns stay blank when the project is unconfigured or the item has no id.
    project = await db.get(Project, pi.project_id)
    base_url = project.azure_devops_url if project else None
    template = project.work_item_path_template if project else None

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "pbi_id", "pbi_name", "pbi_url", "pbi_state",
        "feature_id", "feature_name", "feature_url", "feature_state",
        "pi_name", "sprint_number", "swimlane_name",
    ])
    for row in rows:
        sprint_num = "" if row.sprint_index is None else str(row.sprint_index + 1)
        writer.writerow([
            row.pbi_user_id if row.pbi_user_id is not None else "",
            _csv_safe(row.pbi_title),
            _csv_safe(build_work_item_url(base_url, template, row.pbi_user_id) or ""),
            _csv_safe(row.pbi_state or ""),
            row.feature_user_id if row.feature_user_id is not None else "",
            _csv_safe(row.feature_title),
            _csv_safe(build_work_item_url(base_url, template, row.feature_user_id) or ""),
            _csv_safe(row.feature_state or ""),
            _csv_safe(pi.name),
            sprint_num,
            _csv_safe(row.swimlane_name or ""),
        ])

    return buf.getvalue()


def _fmt_date(d: date | None) -> str:
    return fmt_date(d, "?")


def _swimlane_bar_color(ratio: float) -> tuple[str, str]:
    """Return (bar_color, text_color) interpolated from gray-200 (low) to gray-600 (high)."""
    lo = (0xe5, 0xe7, 0xeb)  # gray-200
    hi = (0x4b, 0x55, 0x63)  # gray-600
    r = round(lo[0] + (hi[0] - lo[0]) * ratio)
    g = round(lo[1] + (hi[1] - lo[1]) * ratio)
    b = round(lo[2] + (hi[2] - lo[2]) * ratio)
    bar = f"#{r:02x}{g:02x}{b:02x}"
    text = "white" if ratio >= 0.5 else "#1f2937"
    return bar, text


_UTIL_COLORS: dict[str, str] = {
    "no_capacity": "#9ca3af",
    "over": "#ef4444",
    "warn": "#f59e0b",
    "ok": "#3b82f6",
}


def _capacity_bar_color(used: float, available: int) -> str:
    _, status = sprint_utilization(used, available)
    return _UTIL_COLORS[status]


def _draw_sprint_header(
    ax: DataAxes,
    sprints: Sequence[Sprint],
    sprint_efforts: dict[int, float],
    effort_unit: str,
    num_sprints: int,
    show_effort: bool = False,
) -> None:
    ax.set_xlim(0.0, float(num_sprints))
    ax.set_ylim(0.0, 1.0)
    ax.axis_off()

    for i in range(num_sprints):
        matching = [s for s in sprints if s.sprint_index == i]
        sprint = matching[0] if matching else None
        cap = (sprint.available or 0) if sprint else 0
        used = sprint_efforts.get(i, 0.0)
        pct = used / cap if cap > 0 else 0.0

        ax.rect(i + 0.02, 0.02, 0.96, 0.96, facecolor="#f8fafc", edgecolor="#e2e8f0", linewidth=0.5)

        name_y = 0.88 if show_effort else 0.78
        ax.text(i + 0.5, name_y, f"Sprint {i + 1}",
                ha="center", va="top", fontsize=8, bold=True, color="#374151")

        if sprint and (sprint.start_date or sprint.end_date):
            date_y = 0.67 if show_effort else 0.52
            date_str = fmt_sprint_range(sprint.start_date, sprint.end_date)
            ax.text(i + 0.5, date_y, date_str,
                    ha="center", va="top", fontsize=7, color="#6b7280")

        if show_effort:
            cap_text = f"{used:g}/{cap} {effort_unit} – {round(pct * 100)}%"
            ax.text(i + 0.5, 0.47, cap_text,
                    ha="center", va="top", fontsize=7, color="#6b7280")

            bx, by, bw, bh = i + 0.08, 0.14, 0.84, 0.13
            ax.rect(bx, by, bw, bh, facecolor="#e2e8f0")
            fill_w = min(pct, 1.0) * bw
            if fill_w > 0:
                ax.rect(bx, by, fill_w, bh, facecolor=_capacity_bar_color(used, cap))


# ── Timeline band (the board's Timeline row) ────────────────────────────────
#
# Positions and stacking follow frontend/src/utils/timeline.ts, so a marker sits
# under the same sprint, at the same point through it, as on the board: a date is
# its sprint's column plus how far through that sprint it falls (sprints may differ
# in length; columns don't). x is in sprint-column units, 0 … num_sprints.

# Each event colour's diamond and line (Tailwind 500), and its label chip (100 / 800),
# as EVENT_COLOR_CONFIG in frontend/src/utils/piEvents.ts.
_EVENT_STYLE: dict[str, tuple[str, str, str]] = {
    "blue":   ("#3b82f6", "#dbeafe", "#1e40af"),
    "green":  ("#22c55e", "#dcfce7", "#166534"),
    "orange": ("#f97316", "#ffedd5", "#9a3412"),
    "red":    ("#ef4444", "#fee2e2", "#991b1b"),
    "purple": ("#a855f7", "#f3e8ff", "#6b21a8"),
    "gray":   ("#6b7280", "#f3f4f6", "#374151"),
}


def event_dot_color(color: str) -> str:
    """The hex an event of this colour draws its marker in."""
    return _EVENT_STYLE.get(color, _EVENT_STYLE[DEFAULT_EVENT_COLOR])[0]
_HOLIDAY_FILL = "#fef3c7"  # amber-100
_HOLIDAY_EDGE = "#fbbf24"  # amber-400
_HOLIDAY_INK = "#92400e"   # amber-800

_TL_ROW_H = 0.2       # inches per row of markers
_TL_PAD = 0.04        # inches above and below the rows
_TL_FONT = 7.0
_TL_DATE_FONT = 6.5
_TL_DIAMOND = 0.07    # inches, the diamond's width and height
_TL_DIAMOND_GAP = 0.03
_TL_CHIP_PAD = 0.035  # inches either side of the chip's text
_TL_TEXT_GAP = 0.04   # between the name and the date
_TL_MARKER_GAP = 0.06  # inches kept clear between two markers on a row
_TL_LABEL_ROW_H = 0.13  # the strip at the band's foot where holidays are named


def _date_x(day: date, sprints: Sequence[tuple[date, date] | None], at: float = 0.5) -> float | None:
    """Where ``day`` falls on the sprint axis. ``at`` is the point of the day: 0 its
    start, 0.5 its middle (a marker), 1 its end (the far edge of a span).

    ``sprints`` is one (start, end) per column, None for an undated sprint. A day
    between two sprints sits on the boundary after the earlier one; a day before or
    after every sprint clamps to that edge. None when no sprint is dated.
    """
    dated = [(col, span) for col, span in enumerate(sprints) if span is not None]
    if not dated:
        return None
    for col, (start, end) in dated:
        if start <= day <= end:
            days = (end - start).days + 1
            return col + ((day - start).days + at) / days
    if day < dated[0][1][0]:
        return float(dated[0][0])
    previous = dated[0][0]
    for col, (_, end) in dated:
        if end < day:
            previous = col
    return float(previous + 1)


@dataclass(frozen=True)
class MarkerPlacement:
    row: int
    left: float  # left edge of the marker, same unit as the input
    flip: bool   # the label runs to the left of its diamond


def stack_markers(
    boxes: Sequence[tuple[float, float]], container_width: float, *, gap: float, anchor: float,
) -> tuple[list[MarkerPlacement], int]:
    """Lay out markers ``(x, width)`` without overlaps: each goes on the first row
    where it clears the marker before it by ``gap``; one whose label would run past
    the right edge flips its label to the left of the diamond. ``anchor`` is how far
    the diamond's centre sits from the marker's leading edge. Returns the placements
    in input order and the number of rows (at least 1). Port of ``stackMarkers``.
    """
    order = sorted(range(len(boxes)), key=lambda i: boxes[i][0])
    row_ends: list[float] = []
    placements: list[MarkerPlacement | None] = [None] * len(boxes)
    for i in order:
        x, width = boxes[i]
        left, flip = x - anchor, False
        if left + width > container_width:
            left, flip = x + anchor - width, True
        left = max(0.0, left)
        row = 0
        while row < len(row_ends) and row_ends[row] + gap > left:
            row += 1
        if row == len(row_ends):
            row_ends.append(0.0)
        row_ends[row] = left + width
        placements[i] = MarkerPlacement(row, left, flip)
    return [p for p in placements if p is not None], max(1, len(row_ends))


@dataclass(frozen=True)
class _TimelineMarker:
    event: PIEvent
    x: float          # sprint-axis units
    name_w: float     # inches
    date_w: float     # inches
    placement: MarkerPlacement  # left in inches

    @property
    def chip_w(self) -> float:
        return 2 * _TL_CHIP_PAD + self.name_w + _TL_TEXT_GAP + self.date_w


@dataclass(frozen=True)
class _Timeline:
    markers: list[_TimelineMarker]
    # left, right (axis units), the holiday, and whether its name fits under it
    holidays: list[tuple[float, float, SprintHoliday, bool]]
    rows: int

    @property
    def label_row(self) -> bool:
        """A picture has no tooltip, so holidays are named in a strip of their own
        at the band's foot (markers never cover it) — when any name fits its band."""
        return any(named for *_, named in self.holidays)

    @property
    def height(self) -> float:
        return self.rows * _TL_ROW_H + 2 * _TL_PAD + (_TL_LABEL_ROW_H if self.label_row else 0.0)


def _sprint_spans(ctx: "_RenderContext") -> list[tuple[date, date] | None]:
    spans: list[tuple[date, date] | None] = [None] * ctx.num_sprints
    for s in ctx.sprints:
        if s.sprint_index is not None and 0 <= s.sprint_index < ctx.num_sprints \
                and s.start_date and s.end_date:
            spans[s.sprint_index] = (s.start_date, s.end_date)
    return spans


def _layout_timeline(ctx: "_RenderContext", fig_width: float) -> _Timeline | None:
    """The timeline band's content, stacked for a chart ``fig_width`` inches wide —
    or None when it is off or has nothing to show (no dated sprint, or no event and
    no holiday)."""
    if not ctx.opts.show_events:
        return None
    spans = _sprint_spans(ctx)
    if all(span is None for span in spans):
        return None
    unit_in = fig_width / ctx.num_sprints

    holidays: list[tuple[float, float, SprintHoliday, bool]] = []
    for h in ctx.holidays:
        left = _date_x(h.start_date, spans, at=0.0)
        right = _date_x(h.end_date, spans, at=1.0)
        if left is not None and right is not None and right > left:
            fits = text_width_in(h.label, _TL_DATE_FONT) + 0.04 <= (right - left) * unit_in
            holidays.append((left, right, h, fits))

    placed: list[tuple[PIEvent, float, float, float]] = []
    for ev in ctx.events:
        x = _date_x(ev.event_date, spans)
        if x is not None:
            placed.append((ev, x, text_width_in(ev.name, _TL_FONT),
                           text_width_in(_fmt_date(ev.event_date), _TL_DATE_FONT)))
    if not placed and not holidays:
        return None

    marker_lead = _TL_DIAMOND + _TL_DIAMOND_GAP
    boxes = [
        (x * unit_in, marker_lead + 2 * _TL_CHIP_PAD + name_w + _TL_TEXT_GAP + date_w)
        for _, x, name_w, date_w in placed
    ]
    placements, rows = stack_markers(boxes, fig_width, gap=_TL_MARKER_GAP, anchor=_TL_DIAMOND / 2)
    markers = [
        _TimelineMarker(ev, x, name_w, date_w, p)
        for (ev, x, name_w, date_w), p in zip(placed, placements, strict=True)
    ]
    return _Timeline(markers, holidays, rows)


def _draw_timeline(ax: DataAxes, timeline: _Timeline, fig_width: float, num_sprints: int) -> None:
    """The band under the sprint header: holidays as amber spans over their days, and
    each event as a diamond with a label chip at its date, stacked onto rows."""
    h = timeline.height
    ax.set_xlim(0.0, float(num_sprints))
    ax.set_ylim(0.0, h)
    to_x = num_sprints / fig_width  # inches → axis units

    for i in range(num_sprints):
        ax.rect(i + 0.02, 0.0, 0.96, h, facecolor="#ffffff", edgecolor="#e2e8f0",
                linewidth=0.5, zorder=0)

    for left, right, holiday, named in timeline.holidays:
        ax.rect(left, 0.025, right - left, h - 0.05,
                facecolor=_HOLIDAY_FILL, edgecolor=_HOLIDAY_EDGE, linewidth=0.5, zorder=1)
        if named:
            ax.text((left + right) / 2, 0.025 + _TL_LABEL_ROW_H / 2, holiday.label,
                    ha="center", va="center", fontsize=_TL_DATE_FONT, color=_HOLIDAY_INK, zorder=1.5)

    for m in timeline.markers:
        dot, chip, ink = _EVENT_STYLE.get(m.event.color, _EVENT_STYLE[DEFAULT_EVENT_COLOR])
        p = m.placement
        y = h - _TL_PAD - (p.row + 0.5) * _TL_ROW_H
        lead = _TL_DIAMOND + _TL_DIAMOND_GAP
        if p.flip:
            chip_left, dia_left = p.left, p.left + m.chip_w + _TL_DIAMOND_GAP
        else:
            dia_left, chip_left = p.left, p.left + lead
        cx, r = (dia_left + _TL_DIAMOND / 2) * to_x, _TL_DIAMOND / 2
        ax.polygon([(cx, y + r), (cx + r * to_x, y), (cx, y - r), (cx - r * to_x, y)],
                   facecolor=dot, zorder=3)
        chip_h = _TL_ROW_H * 0.75
        ax.rect(chip_left * to_x, y - chip_h / 2, m.chip_w * to_x, chip_h, facecolor=chip, zorder=2)
        name_x = chip_left + _TL_CHIP_PAD
        ax.text(name_x * to_x, y, m.event.name, ha="left", va="center",
                fontsize=_TL_FONT, color=ink, zorder=3)
        ax.text((name_x + m.name_w + _TL_TEXT_GAP) * to_x, y, _fmt_date(m.event.event_date),
                ha="left", va="center", fontsize=_TL_DATE_FONT, color="#6b7280", zorder=3)


def _draw_event_lines(ax: DataAxes, timeline: _Timeline | None, opts: PNGExportOptions) -> None:
    """A dashed line from each event straight down the chart, under its marker."""
    if timeline is None or not opts.show_event_lines:
        return
    for m in timeline.markers:
        dot = event_dot_color(m.event.color)
        ax.vline(m.x, color=dot, linestyle="--", linewidth=0.8, zorder=2.5, alpha=0.8)


def _apply_title(canvas: Canvas, pi: PI, opts: PNGExportOptions,
                 effort: float, available: int, effort_unit: str) -> None:
    if opts.show_pi_effort:
        pct = round(effort / available * 100) if available > 0 else 0
        title = f"{pi.name}  ·  Total: {effort:g} / {available} {effort_unit}  ({pct}%)"
    else:
        title = pi.name
    canvas.title(title, fontsize=10, bold=True)


def _apply_footer(ax_footer: DataAxes) -> None:
    date_str = fmt_date(utc_today())
    ax_footer.text(
        1.0, 0.5, f"Exported {date_str}",
        ha="right", va="center", fontsize=7, color="#9ca3af",
    )


# Even white border around every PNG export once its empty margins are trimmed
# (matplotlib's default ``pad_inches`` for ``bbox_inches="tight"``).
_EDGE_PAD_IN = 0.1
# Band above the sprint header that holds the PI title (``Canvas.title``).
_TITLE_H = 0.35


@dataclass
class _Scaffold:
    canvas: Canvas
    header: DataAxes
    main: DataAxes
    footer: DataAxes | None
    timeline: DataAxes | None


def _make_canvas(fig_width: float, header_h: float, main_h: float, show_export_date: bool,
                 timeline_h: float = 0.0) -> _Scaffold:
    """Build the standard title / header (/ timeline) / main (/ footer) canvas scaffold.

    The canvas is sized to the rows *including* the gaps ``Canvas.rows`` leaves
    between them, so the last row is never cut off at the bottom edge.
    """
    footer_h = 0.25 if show_export_date else 0.0
    heights = [header_h]
    if timeline_h > 0:
        heights.append(timeline_h)
    heights.append(main_h)
    if show_export_date:
        heights.append(footer_h)
    canvas = Canvas(fig_width, _TITLE_H + Canvas.rows_height(heights), dpi=150)
    axes = canvas.rows(heights, y0_in=_TITLE_H)
    ax_timeline = axes[1] if timeline_h > 0 else None
    ax = axes[2] if timeline_h > 0 else axes[1]
    ax_footer = axes[-1] if show_export_date else None
    if ax_footer is not None:
        ax_footer.set_xlim(0.0, 1.0)
        ax_footer.set_ylim(0.0, 1.0)
    return _Scaffold(canvas, axes[0], ax, ax_footer, ax_timeline)


def _truncate_to_width(text: str, max_width_in: float, fontsize: float, bold: bool = False) -> str:
    """Truncate `text`, appending "…", until it fits `max_width_in` at `fontsize`
    — measured against the actual rendered glyph widths rather than an
    approximate chars-per-inch heuristic."""
    if max_width_in <= 0 or text_width_in(text, fontsize, bold=bold) <= max_width_in:
        return text
    while text and text_width_in(text + "…", fontsize, bold=bold) > max_width_in:
        text = text[:-1]
    return (text.rstrip() + "…") if text else "…"


async def _placed_pbis_for_pi(
    db: AsyncSession, swimline_ids: list[str]
) -> list[tuple[int | None, str, int, str]]:
    """Return (user_id, title, sprint_index, swimline_id) for every PBI placed in a sprint."""
    if not swimline_ids:
        return []
    result = await db.execute(
        select(PBI.user_id, PBI.title, Group.sprint_index, Group.swimline_id)
        .join(Group, PBI.group_id == Group.system_id)
        .join(Feature, PBI.parent_feature_system_id == Feature.system_id)
        .where(Group.swimline_id.in_(swimline_ids), Group.sprint_index.is_not(None))
        .order_by(Group.sprint_index.asc(), Feature.title.asc(), PBI.title.asc())
    )
    return [(r.user_id, r.title, int(r.sprint_index), r.swimline_id) for r in result.all()]


async def _pi_holidays(db: AsyncSession, pi: PI) -> list[SprintHoliday]:
    """The PI's holidays once each: one that straddles two sprints is listed by both."""
    seen: dict[tuple[str, date, date], SprintHoliday] = {}
    for sprint in (await pi_sprint_holidays(db, pi)).sprints:
        for h in sprint.holidays:
            seen.setdefault((h.label, h.start_date, h.end_date), h)
    return list(seen.values())


def _pbi_label(user_id: int | None, title: str, show_id: bool) -> str:
    if show_id and user_id is not None:
        return f"[{user_id}] {title}"
    return title


async def export_pi_png(db: AsyncSession, pi: PI, opts: PNGExportOptions | None = None) -> bytes:
    """Return PNG bytes for the PI in the layout ``opts`` names (spec/png-export.md)."""
    if opts is None:
        opts = PNGExportOptions()

    if opts.layout == "forecast":
        # The forecast modal's chart and table: no swimlane, effort or event read here.
        return await export_forecast_png(
            db, pi,
            show_summary=opts.show_forecast_summary,
            show_provenance=opts.show_provenance,
            show_export_date=opts.show_export_date,
        )

    effort, available = await pi_effort_and_available(db, pi.system_id)
    sprint_efforts = await sprint_efforts_for_pi(db, pi.system_id)

    project = await db.get(Project, pi.project_id)
    effort_unit = (project.effort_unit if project and project.effort_unit else "pts")

    sprints_result = await db.execute(
        select(Sprint).where(Sprint.pi_id == pi.system_id).order_by(Sprint.sprint_index.asc())
    )
    sprints = sprints_result.scalars().all()
    num_sprints = len(sprints) or 5

    swimlines_result = await db.execute(
        select(Swimline)
        .where(Swimline.pi_id == pi.system_id)
        .order_by(Swimline.order_index.asc().nullslast())
    )
    swimlines = swimlines_result.scalars().all()

    events_result = await db.execute(
        select(PIEvent)
        .where(PIEvent.pi_id == pi.system_id)
        .order_by(PIEvent.event_date.asc())
    )
    events = events_result.scalars().all()

    dated_sprints = [
        (s.sprint_index, s.start_date, s.end_date)
        for s in sprints
        if s.sprint_index is not None and s.start_date and s.end_date
    ]

    ctx = _RenderContext(
        pi=pi, opts=opts, effort=effort, available=available, effort_unit=effort_unit,
        sprints=sprints, num_sprints=num_sprints, swimlines=swimlines,
        events=events, dated_sprints=dated_sprints, sprint_efforts=sprint_efforts,
        holidays=await _pi_holidays(db, pi) if opts.show_events and opts.layout in ("roadmap", "list") else (),
    )

    if opts.layout == "list":
        placed = await _placed_pbis_for_pi(db, [s.system_id for s in swimlines])
        return _build_list_figure(ctx, placed)

    if opts.layout == "heatmap":
        cell_efforts = await sprint_swimline_efforts(db, pi.system_id)
        return _build_heatmap_figure(ctx, cell_efforts)

    if opts.layout == "composition":
        cell_counts = await sprint_swimline_item_counts(db, pi.system_id)
        return _build_composition_figure(ctx, cell_counts)

    sl_efforts = await swimline_efforts(db, [s.system_id for s in swimlines]) if swimlines else {}
    return await _build_roadmap_figure(db, ctx, sl_efforts)


class _ListBand(TypedDict):
    """One swimline band in the "list" layout: a header plus per-sprint columns."""

    name: str
    columns: list[list[str]]
    height: int


@dataclass
class _RenderContext:
    pi: PI
    opts: PNGExportOptions
    effort: float
    available: int
    effort_unit: str
    sprints: Sequence[Sprint]
    num_sprints: int
    swimlines: Sequence[Swimline]
    events: Sequence[PIEvent]
    dated_sprints: list[tuple[int, date, date]]
    sprint_efforts: dict[int, float]
    # Holidays that cost the serving team time in this PI (the sprint headers' chips),
    # loaded only when the timeline band is drawn.
    holidays: Sequence[SprintHoliday] = ()


async def _build_roadmap_figure(
    db: AsyncSession, ctx: _RenderContext, sl_efforts: dict[str, float]
) -> bytes:
    """Roadmap layout: swimlanes as horizontal bars across a sprint x-axis."""
    opts, num_sprints, available, effort_unit = (
        ctx.opts, ctx.num_sprints, ctx.available, ctx.effort_unit,
    )

    spans: dict[str, tuple[int, int]] = {}
    swimline_ids = [s.system_id for s in ctx.swimlines]
    if swimline_ids:
        spans_result = await db.execute(
            select(
                Group.swimline_id,
                func.min(Group.sprint_index).label("min_sprint"),
                func.max(Group.sprint_index).label("max_sprint"),
            )
            .where(Group.swimline_id.in_(swimline_ids), Group.sprint_index.is_not(None))
            .group_by(Group.swimline_id)
        )
        spans = {r.swimline_id: (int(r.min_sprint), int(r.max_sprint)) for r in spans_result.all()}

    swimlines = [s for s in ctx.swimlines if s.system_id in spans]

    n = max(len(swimlines), 1)
    HEADER_H = 1.0  # inches — fixed height for the sprint header row
    main_h = max(1.5, n * 0.35 + 1.0)
    fig_width = max(10.0, num_sprints * 2.2)

    timeline = _layout_timeline(ctx, fig_width)
    sc = _make_canvas(fig_width, HEADER_H, main_h, opts.show_export_date,
                      timeline_h=timeline.height if timeline else 0.0)
    canvas, ax = sc.canvas, sc.main

    _draw_sprint_header(sc.header, ctx.sprints, ctx.sprint_efforts, effort_unit, num_sprints,
                        show_effort=opts.show_sprint_effort)
    if timeline is not None and sc.timeline is not None:
        _draw_timeline(sc.timeline, timeline, fig_width, num_sprints)

    BAR_HEIGHT = 0.5
    ROW_SPACING = 0.65  # center-to-center distance between bars (data units)

    # y = 0 is bottom; place first swimline at top
    y_positions = [i * ROW_SPACING for i in range(n - 1, -1, -1)]
    bottom_y = -BAR_HEIGHT / 2 - 0.1
    top_y = (n - 1) * ROW_SPACING + BAR_HEIGHT / 2 + 0.05

    # Limits before any drawing: DataAxes maps data to pixels as each shape is
    # added (unlike matplotlib, which resolved them at save time).
    ax.set_xlim(0.0, float(num_sprints))
    ax.set_ylim(bottom_y, top_y)

    for i, swimline in enumerate(swimlines):
        y = y_positions[i]
        sl_effort = sl_efforts.get(swimline.system_id, 0.0)
        ratio = min(sl_effort / available, 1.0) if available > 0 else 0.3
        bar_color, text_color = _swimlane_bar_color(ratio)

        span = spans[swimline.system_id]
        left = float(span[0])
        width = float(span[1] - span[0] + 1)
        ax.barh(y, width, left=left, color=bar_color,
                height=BAR_HEIGHT, edgecolor="white", linewidth=0.5)

        if opts.show_swimlane_effort:
            label = f"{swimline.name} – {sl_effort:g} {effort_unit}"
        else:
            label = swimline.name

        ha: HAlign
        if opts.swimlane_text_center:
            text_x = left + width / 2.0
            ha = "center"
        else:
            text_x = left + 0.1
            ha = "left"

        ax.text(text_x, y, label,
                va="center", ha=ha, fontsize=8, color=text_color, bold=True)

    _draw_event_lines(ax, timeline, opts)

    for i in range(1, num_sprints):
        ax.vline(float(i), color="#e2e8f0", linewidth=0.8, zorder=0)

    _apply_title(canvas, ctx.pi, opts, ctx.effort, available, effort_unit)

    if sc.footer is not None:
        _apply_footer(sc.footer)

    return canvas.to_png(trim_pad_in=_EDGE_PAD_IN)


def _build_list_figure(
    ctx: _RenderContext, placed: list[tuple[int | None, str, int, str]]
) -> bytes:
    """List layout: each sprint column lists the PBIs placed in it.

    With ``split_by_swimline`` the body is banded by swimline (rows) × sprint (columns),
    reconstructing the on-screen grid; otherwise each column is a single flat PBI list.
    """
    opts, num_sprints = ctx.opts, ctx.num_sprints
    fig_width = max(10.0, num_sprints * 2.2)
    col_width_in = fig_width / num_sprints
    # available width for a PBI label within a column, after left/right padding
    max_width_in = max(0.5, col_width_in - 0.16)

    LINE_H = 0.22  # inches per PBI text line
    HEADER_H = 1.0

    if opts.split_by_swimline:
        bands = _list_bands_by_swimline(ctx, placed, max_width_in)
        main_h = max(1.5, HEADER_H + sum(b["height"] for b in bands) * LINE_H)
    else:
        columns = _list_flat_columns(ctx, placed, max_width_in)
        max_lines = max((len(c) for c in columns), default=0)
        main_h = max(1.5, (max_lines + 1) * LINE_H + 0.5)

    timeline = _layout_timeline(ctx, fig_width)
    sc = _make_canvas(fig_width, HEADER_H, main_h, opts.show_export_date,
                      timeline_h=timeline.height if timeline else 0.0)
    canvas, ax = sc.canvas, sc.main

    _draw_sprint_header(sc.header, ctx.sprints, ctx.sprint_efforts, ctx.effort_unit, num_sprints,
                        show_effort=opts.show_sprint_effort)
    if timeline is not None and sc.timeline is not None:
        _draw_timeline(sc.timeline, timeline, fig_width, num_sprints)

    ax.set_xlim(0.0, float(num_sprints))
    ax.set_ylim(0.0, 1.0)

    if opts.split_by_swimline:
        _draw_list_bands(ax, bands)
    else:
        _draw_list_flat(ax, columns)

    # vertical sprint separators (drawn on top of the body, matching the roadmap look)
    for i in range(1, num_sprints):
        ax.vline(float(i), color="#e2e8f0", linewidth=0.8, zorder=1)

    _draw_event_lines(ax, timeline, opts)

    _apply_title(canvas, ctx.pi, opts, ctx.effort, ctx.available, ctx.effort_unit)

    if sc.footer is not None:
        _apply_footer(sc.footer)

    return canvas.to_png(trim_pad_in=_EDGE_PAD_IN)


def _list_flat_columns(
    ctx: _RenderContext, placed: list[tuple[int | None, str, int, str]], max_width_in: float
) -> list[list[str]]:
    """Return, per sprint index, the ordered list of PBI labels (flat, no swimline split)."""
    order = {s.system_id: (s.order_index if s.order_index is not None else 1_000_000)
             for s in ctx.swimlines}
    columns: list[list[tuple[int, str]]] = [[] for _ in range(ctx.num_sprints)]
    for user_id, title, sprint_index, swimline_id in placed:
        if 0 <= sprint_index < ctx.num_sprints:
            label = _truncate_to_width(
                _pbi_label(user_id, title, ctx.opts.show_id), max_width_in, fontsize=7.5
            )
            columns[sprint_index].append((order.get(swimline_id, 1_000_000), label))
    return [[label for _, label in sorted(col, key=lambda t: t[0])] for col in columns]


def _list_bands_by_swimline(
    ctx: _RenderContext, placed: list[tuple[int | None, str, int, str]], max_width_in: float
) -> list[_ListBand]:
    """Return one band per swimline that has placed PBIs, each with per-sprint label lists."""
    by_swimline: dict[str, list[list[str]]] = {}
    for user_id, title, sprint_index, swimline_id in placed:
        if not (0 <= sprint_index < ctx.num_sprints):
            continue
        cols = by_swimline.setdefault(swimline_id, [[] for _ in range(ctx.num_sprints)])
        cols[sprint_index].append(
            _truncate_to_width(_pbi_label(user_id, title, ctx.opts.show_id), max_width_in, fontsize=7.5)
        )

    bands: list[_ListBand] = []
    for swimline in ctx.swimlines:  # already ordered by order_index
        band_cols = by_swimline.get(swimline.system_id)
        if band_cols is None:
            continue
        max_lines = max((len(c) for c in band_cols), default=0)
        bands.append({
            "name": swimline.name,
            "columns": band_cols,
            "height": 1 + max_lines,  # header line + tallest column
        })
    return bands


def _draw_list_flat(ax: DataAxes, columns: list[list[str]]) -> None:
    max_lines = max((len(c) for c in columns), default=1)
    step = 0.9 / max(1, max_lines)
    for i, col in enumerate(columns):
        y = 0.95
        for label in col:
            ax.text(
                i + 0.08, y, label, va="top", ha="left", fontsize=7.5,
                color="#374151", clip_on=True,
            )
            y -= step


def _draw_list_bands(ax: DataAxes, bands: list[_ListBand]) -> None:
    total_lines = sum(b["height"] for b in bands) or 1
    step = 1.0 / total_lines
    y = 1.0
    for b in bands:
        # swimline band header spanning the full width
        ax.text(
            0.06, y - step * 0.5, b["name"], va="center", ha="left",
            fontsize=8, bold=True, color="#1f2937", clip_on=True,
        )
        first_line_y = y - step  # first PBI line, below the header
        for sprint_index, col in enumerate(b["columns"]):
            cy = first_line_y
            for label in col:
                ax.text(
                    sprint_index + 0.08, cy, label, va="top", ha="left",
                    fontsize=7.5, color="#374151", clip_on=True,
                )
                cy -= step
        y -= step * b["height"]
        # horizontal separator between bands
        if b is not bands[-1]:
            ax.hline(y, color="#e2e8f0", linewidth=0.8, zorder=0)


# Text colour per utilization status, chosen for contrast against the _UTIL_COLORS fill.
_HEATMAP_TEXT_COLORS: dict[str, str] = {
    "no_capacity": "#1f2937",  # gray fill  -> dark text
    "over": "white",           # red fill   -> white text
    "warn": "#1f2937",         # amber fill -> dark text
    "ok": "white",             # blue fill  -> white text
}


def _draw_grid_header(
    ax_header: DataAxes, sprints: Sequence[Sprint], num_sprints: int, x_lo: float, x_hi: float
) -> None:
    """Sprint-name column headers (+ dates) and the right "Total" header for a grid layout."""
    ax_header.set_xlim(x_lo, x_hi)
    ax_header.set_ylim(0.0, 1.0)
    ax_header.axis_off()
    for j in range(num_sprints):
        ax_header.text(j + 0.5, 0.62, f"Sprint {j + 1}", ha="center", va="center",
                       fontsize=8, bold=True, color="#374151")
        sprint = next((s for s in sprints if s.sprint_index == j), None)
        if sprint and (sprint.start_date or sprint.end_date):
            ax_header.text(j + 0.5, 0.26,
                           fmt_sprint_range(sprint.start_date, sprint.end_date),
                           ha="center", va="center", fontsize=6.5, color="#6b7280")
    ax_header.text(num_sprints + 0.5, 0.62, "Total", ha="center", va="center",
                   fontsize=8, bold=True, color="#374151")


_GRID_COL_W_IN = 1.4   # preferred inches per grid column
_GRID_MIN_W_IN = 10.0  # grids never render narrower than this
_GRID_NAME_MAX_IN = 1.9  # team names longer than this are truncated with "…"
_GRID_LABEL_GAP = 0.12   # names end this many columns left of the first cell


def _grid_geometry(names: Sequence[str], n_cols: int) -> tuple[float, float]:
    """Figure width (inches) and left gutter (column units) for a team × sprint grid.

    The gutter fits the longest team name (and the "Total" row label), rather than a
    fixed width that left a wide empty margin beside short names. It is solved
    exactly, because the 10-inch minimum can stretch the columns past
    ``_GRID_COL_W_IN``: with ``w`` inches spread over ``L + n`` columns, the space
    left of the names, ``(L - gap) · w / (L + n)``, must equal the name width ``a``.
    """
    longest = max((text_width_in(n, 8, bold=True) for n in [*names, "Total"]), default=0.0)
    a = min(longest, _GRID_NAME_MAX_IN) + 0.1  # + a little air before the image edge
    fig_width = max(_GRID_MIN_W_IN, a + (n_cols + _GRID_LABEL_GAP) * _GRID_COL_W_IN)
    label_w = (a * n_cols + _GRID_LABEL_GAP * fig_width) / (fig_width - a)
    return fig_width, label_w


def _build_heatmap_figure(
    ctx: _RenderContext, cell_efforts: dict[tuple[int, str], float]
) -> bytes:
    """Heatmap layout: swimlane (team) × sprint grid coloured by Available utilization.

    Each cell shows a team's placed load / that sprint's Available, coloured by the
    shared utilization thresholds (``sprint_utilization`` / ``_UTIL_COLORS``). A right-hand
    column totals per team; a bottom row totals per sprint (load vs. Available — the real
    over-commit check). Cell Available is the *whole sprint's* Available, since the model
    holds a single Available per sprint, not one per team.
    """
    opts = ctx.opts
    num_sprints = ctx.num_sprints
    swimlines = ctx.swimlines
    n_lanes = len(swimlines)
    n_rows = n_lanes + 1  # team rows + a bottom totals row

    cap_by_index = {s.sprint_index: (s.available or 0) for s in ctx.sprints}

    ROW_H_IN = 0.5  # inches per row
    HEADER_H = 0.6  # inches for the sprint-name header strip

    n_cols_total = num_sprints + 1  # sprint columns + a totals column
    fig_width, LABEL_W = _grid_geometry([sl.name for sl in swimlines], n_cols_total)
    main_h = max(1.5, n_rows * ROW_H_IN + 0.4)

    sc = _make_canvas(fig_width, HEADER_H, main_h, opts.show_export_date)
    canvas, ax_header, ax, ax_footer = sc.canvas, sc.header, sc.main, sc.footer

    x_lo = -LABEL_W
    x_hi = float(num_sprints + 1)

    # header strip: sprint names (+ dates) and the "Total" column header
    _draw_grid_header(ax_header, ctx.sprints, num_sprints, x_lo, x_hi)

    # main grid
    ax.set_xlim(x_lo, x_hi)
    ax.set_ylim(0.0, float(n_rows))
    ax.axis_off()

    def draw_cell(col: int, row_top: int, facecolor: str, text: str, text_color: str,
                  bold: bool = False, edgecolor: str = "white") -> None:
        # row_top counts from the top (0 = first lane); each row band spans one unit
        y0 = n_rows - 1 - row_top
        ax.rect(col + 0.03, y0 + 0.06, 0.94, 0.88, facecolor=facecolor, edgecolor=edgecolor, linewidth=1.0)
        if text:
            ax.text(col + 0.5, y0 + 0.5, text, ha="center", va="center",
                    fontsize=7.5, color=text_color, bold=bold)

    for row, swimline in enumerate(swimlines):
        name = _truncate_to_width(swimline.name, _GRID_NAME_MAX_IN, fontsize=8, bold=True)
        ax.text(-_GRID_LABEL_GAP, n_rows - 1 - row + 0.5, name,
                ha="right", va="center", fontsize=8, bold=True,
                color="#1f2937", clip_on=False)
        team_total = 0.0
        for j in range(num_sprints):
            load = cell_efforts.get((j, swimline.system_id), 0.0)
            team_total += load
            if load > 0:
                # colour by utilization; the number is just the load (Available is
                # implied by the column and shown in the bottom Total row)
                _, status = sprint_utilization(load, cap_by_index.get(j, 0))
                draw_cell(j, row, _UTIL_COLORS[status], f"{load:g}",
                          _HEATMAP_TEXT_COLORS[status])
            else:
                # empty cell: a faint outlined box, no number, so it recedes
                draw_cell(j, row, "#f8fafc", "", "#1f2937", edgecolor="#e2e8f0")
        # per-team total (no single sprint Available to compare against)
        draw_cell(num_sprints, row, "#f1f5f9", f"{team_total:g}", "#1f2937", bold=True)

    # bottom totals row: per-sprint load vs Available (the real over-commit check)
    ax.text(-_GRID_LABEL_GAP, 0.5, "Total", ha="right", va="center", fontsize=8,
            bold=True, color="#1f2937", clip_on=False)
    for j in range(num_sprints):
        sprint_total = sum(cell_efforts.get((j, s.system_id), 0.0) for s in swimlines)
        cap = cap_by_index.get(j, 0)
        _, status = sprint_utilization(sprint_total, cap)
        draw_cell(j, n_lanes, _UTIL_COLORS[status], f"{sprint_total:g}/{cap}",
                  _HEATMAP_TEXT_COLORS[status], bold=True)
    # grand-total corner cell
    _, gstatus = sprint_utilization(ctx.effort, ctx.available)
    draw_cell(num_sprints, n_lanes, _UTIL_COLORS[gstatus],
              f"{ctx.effort:g}/{ctx.available}", _HEATMAP_TEXT_COLORS[gstatus], bold=True)

    _apply_title(canvas, ctx.pi, opts, ctx.effort, ctx.available, ctx.effort_unit)

    if ax_footer is not None:
        _apply_footer(ax_footer)

    return canvas.to_png(trim_pad_in=_EDGE_PAD_IN)


# Backlog-composition palette: story-type items ("PBI") vs bug-type items.
_COMPOSITION_PBI_COLOR = "#1f2937"  # slate-800
_COMPOSITION_BUG_COLOR = "#ef4444"  # red-500 — matches the app's bug accent


def _draw_count_pair(ax: DataAxes, cx: float, cy: float, pbi: int, bug: int,
                     bold: bool = False) -> None:
    """Draw ``pbi · bug`` centred at (cx, cy): PBI count dark, Bug count red."""
    ax.text(cx - 0.11, cy, f"{pbi}", ha="right", va="center", fontsize=7.5,
            color=_COMPOSITION_PBI_COLOR, bold=bold)
    ax.text(cx, cy, "·", ha="center", va="center", fontsize=7.5, color="#9ca3af")
    ax.text(cx + 0.11, cy, f"{bug}", ha="left", va="center", fontsize=7.5,
            color=_COMPOSITION_BUG_COLOR, bold=bold)


def _build_composition_figure(
    ctx: _RenderContext, cell_counts: dict[tuple[int, str], tuple[int, int]]
) -> bytes:
    """Composition layout: swimlane (team) × sprint grid of PBI and Bug counts.

    Each cell shows ``pbi · bug`` — the number of story-type ("PBI") and bug-type items
    placed in that (sprint, swimlane) cell, PBIs in dark and Bugs in red. A right-hand
    column totals per team; a bottom row totals per sprint. Empty cells (no items) render
    as a faint box so they recede.
    """
    opts = ctx.opts
    num_sprints = ctx.num_sprints
    swimlines = ctx.swimlines
    n_lanes = len(swimlines)
    n_rows = n_lanes + 1  # team rows + a bottom totals row

    ROW_H_IN = 0.5  # inches per row
    HEADER_H = 0.6  # inches for the sprint-name header strip

    n_cols_total = num_sprints + 1  # sprint columns + a totals column
    fig_width, LABEL_W = _grid_geometry([sl.name for sl in swimlines], n_cols_total)
    main_h = max(1.5, n_rows * ROW_H_IN + 0.4)

    sc = _make_canvas(fig_width, HEADER_H, main_h, opts.show_export_date)
    canvas, ax_header, ax, ax_footer = sc.canvas, sc.header, sc.main, sc.footer

    x_lo = -LABEL_W
    x_hi = float(num_sprints + 1)

    _draw_grid_header(ax_header, ctx.sprints, num_sprints, x_lo, x_hi)
    # colour legend in the top-left gutter
    ax_header.text(x_lo + 0.05, 0.62, "PBIs", ha="left", va="center", fontsize=7,
                   bold=True, color=_COMPOSITION_PBI_COLOR)
    ax_header.text(x_lo + 0.05, 0.26, "Bugs", ha="left", va="center", fontsize=7,
                   bold=True, color=_COMPOSITION_BUG_COLOR)

    ax.set_xlim(x_lo, x_hi)
    ax.set_ylim(0.0, float(n_rows))
    ax.axis_off()

    def draw_box(col: int, row_top: int, facecolor: str, edgecolor: str) -> float:
        """Draw a cell rectangle; return its centre y."""
        y0 = n_rows - 1 - row_top
        ax.rect(col + 0.03, y0 + 0.06, 0.94, 0.88, facecolor=facecolor, edgecolor=edgecolor, linewidth=1.0)
        return y0 + 0.5

    def draw_count_cell(col: int, row_top: int, pbi: int, bug: int,
                        total: bool = False) -> None:
        if not total and pbi == 0 and bug == 0:
            draw_box(col, row_top, "#f8fafc", "#e2e8f0")  # empty → faint, no number
            return
        facecolor = "#f1f5f9" if total else "white"
        cy = draw_box(col, row_top, facecolor, "#e2e8f0")
        _draw_count_pair(ax, col + 0.5, cy, pbi, bug, bold=total)

    grand_pbi = grand_bug = 0
    for row, swimline in enumerate(swimlines):
        name = _truncate_to_width(swimline.name, _GRID_NAME_MAX_IN, fontsize=8, bold=True)
        ax.text(-_GRID_LABEL_GAP, n_rows - 1 - row + 0.5, name,
                ha="right", va="center", fontsize=8, bold=True,
                color="#1f2937", clip_on=False)
        team_pbi = team_bug = 0
        for j in range(num_sprints):
            pbi, bug = cell_counts.get((j, swimline.system_id), (0, 0))
            team_pbi += pbi
            team_bug += bug
            draw_count_cell(j, row, pbi, bug)
        draw_count_cell(num_sprints, row, team_pbi, team_bug, total=True)
        grand_pbi += team_pbi
        grand_bug += team_bug

    # bottom totals row: per-sprint PBI/Bug counts
    ax.text(-_GRID_LABEL_GAP, 0.5, "Total", ha="right", va="center", fontsize=8,
            bold=True, color="#1f2937", clip_on=False)
    for j in range(num_sprints):
        col_pbi = sum(cell_counts.get((j, s.system_id), (0, 0))[0] for s in swimlines)
        col_bug = sum(cell_counts.get((j, s.system_id), (0, 0))[1] for s in swimlines)
        draw_count_cell(j, n_lanes, col_pbi, col_bug, total=True)
    draw_count_cell(num_sprints, n_lanes, grand_pbi, grand_bug, total=True)

    _apply_title(canvas, ctx.pi, opts, ctx.effort, ctx.available, ctx.effort_unit)

    if ax_footer is not None:
        _apply_footer(ax_footer)

    return canvas.to_png(trim_pad_in=_EDGE_PAD_IN)
