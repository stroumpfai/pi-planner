"""The Team report: who is on the team, when they work, and when they are away.

A fourth PI report type, beside readiness, readout and breakdown (spec/teams.md
§7.7). It covers the team serving the PI's project, over the PI's own sprints,
in three sections — roster, working days, absences — and nothing else: no PD and
no meetings, which the Capacity view already answers.

Built on `(team, columns, window)` rather than on a PI, so that a team-scoped
report can reuse it with the team calendar's columns. The PI entry point is
`export_pi_team_report` at the bottom.

Three rules hold the report together:

**Leave is never described.** An absence shows as "Absent" and nothing more:
`Absence.label` is personal ("Dentist", "Chemo") and is never read here — the
rules go through `rule_from_row`, which does not carry it. A public holiday is not
personal and shows as "Public holiday: {label}".

**The numbers are the Capacity view's.** Per-sprint absent and working days are
`absent_half_days / 2` and `contracted_half_days / 2` from the same
`compute_member_capacity` call the view makes, with the same absence and holiday
lookups. Absences on a member's day off cost nothing and overlaps union, here as
there, by construction.

**Degrade, don't fail.** No team, no members or no dates each still produce a
report that says so (HTTP 200), because the reader asked a fair question.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.pi import PI
from app.models.project import Project
from app.models.sprint import Sprint
from app.models.team import Team, TeamMember, TeamProject
from app.services.absences import build_lookup, load_absences, rule_from_row
from app.services.clock import utc_today
from app.services.date_format import fmt_date, now_stamp
from app.services.holidays import (
    TeamHolidays,
    build_holiday_lookup,
    entry_half_days,
    load_team_holidays,
)
from app.services.increment_term import term_of
from app.services.occurrences import ScheduleRule, describe, half_days
from app.services.team_capacity import (
    HALVES,
    AbsenceLookup,
    Half,
    Member,
    PatternVersion,
    compute_member_capacity,
    days_in,
    no_absences,
    resolve_version,
)
from app.services.team_capacity_report import load_members

#: The pattern cell vocabulary, as tokens. Each renderer draws its own glyphs.
Cell = str
FULL, AM, PM, OFF = "full", "am", "pm", "off"

WEEKDAY_NAMES: tuple[str, ...] = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


# ── model ────────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class ReportColumn:
    """One sprint the report counts over. Undated means unknown, never empty."""

    label: str
    start_date: date | None = None
    end_date: date | None = None

    @property
    def computable(self) -> bool:
        return self.start_date is not None and self.end_date is not None


@dataclass(frozen=True)
class Span:
    """A run of consecutive half-days, from one half to another, inclusive."""

    start: date
    start_half: Half
    end: date
    end_half: Half

    def text(self) -> str:
        if self.start == self.end:
            if self.start_half == self.end_half:
                return f"{fmt_date(self.start)} ({self.start_half})"
            return fmt_date(self.start)
        first = fmt_date(self.start) + (" (pm)" if self.start_half == "pm" else "")
        last = fmt_date(self.end) + (" (am)" if self.end_half == "am" else "")
        return f"{first} – {last}"


@dataclass(frozen=True)
class SprintCell:
    """A member's (or the team's) days in one sprint, in half-days.

    ``absent_half_days`` includes holidays, as in `CapacityBreakdown`; leave is
    the rest (public-holidays.md §4.2).
    """

    absent_half_days: int = 0
    holiday_half_days: int = 0
    contracted_half_days: int = 0
    active: bool = True

    @property
    def absent_days(self) -> float:
        return self.absent_half_days / 2

    @property
    def holiday_days(self) -> float:
        return self.holiday_half_days / 2

    @property
    def leave_days(self) -> float:
        return (self.absent_half_days - self.holiday_half_days) / 2

    @property
    def working_days(self) -> float:
        return self.contracted_half_days / 2


@dataclass
class MemberReportRow:
    name: str
    role: str | None
    organisation: str | None
    active_from: date | None
    active_to: date | None
    counts_towards_capacity: bool
    # False when the member works no day of the window — listed, never zeroed.
    active_in_window: bool
    hours_per_day: float
    focus: float
    pattern: list[Cell]
    # One per column; None for an undated sprint.
    sprints: list[SprintCell | None] = field(default_factory=list)
    absences: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class PatternChange:
    """A pattern version taking effect inside the window."""

    name: str
    effective_from: date
    pattern: list[Cell]
    hours_per_day: float
    focus: float


@dataclass(frozen=True)
class HolidayLine:
    span: str
    label: str
    calendar: str
    # Members with a "works this holiday" exception on any of its days.
    working: list[str]


@dataclass
class TeamReportModel:
    subject: str                       # what the report is about, e.g. the PI's name
    project_name: str | None = None
    team_name: str | None = None       # None: no team serves the project
    window: tuple[date, date] | None = None
    # The day the roster and working days read the pattern on: the window's
    # first day, or today when nothing is dated.
    reference_day: date = field(default_factory=utc_today)
    columns: list[ReportColumn] = field(default_factory=list)
    members: list[MemberReportRow] = field(default_factory=list)
    totals: list[SprintCell | None] = field(default_factory=list)
    show_weekend: bool = False
    changes: list[PatternChange] = field(default_factory=list)
    holidays: list[HolidayLine] = field(default_factory=list)
    # The window in a sentence: "PI", or what the project calls its increments (D6).
    period: str = "PI"

    @property
    def counted(self) -> list[MemberReportRow]:
        return [m for m in self.members if m.counts_towards_capacity]

    @property
    def not_counted(self) -> list[MemberReportRow]:
        return [m for m in self.members if not m.counts_towards_capacity]

    @property
    def weekdays(self) -> range:
        return range(7 if self.show_weekend else 5)


# ── pure helpers ─────────────────────────────────────────────────────────────


def pattern_cells(version: PatternVersion) -> list[Cell]:
    """One token per weekday, Monday first: both halves, one half, or neither."""
    by_halves: dict[tuple[bool, bool], Cell] = {
        (True, True): FULL, (True, False): AM, (False, True): PM, (False, False): OFF,
    }
    return [
        by_halves[((weekday, "am") in version.worked, (weekday, "pm") in version.worked)]
        for weekday in range(7)
    ]


def weekend_needed(versions: Iterable[PatternVersion]) -> bool:
    """True when any of these versions works a Saturday or Sunday half."""
    return any(weekday >= 5 for version in versions for weekday, _ in version.worked)


def versions_changing_within(
    versions: Sequence[PatternVersion], start: date, end: date
) -> list[PatternVersion]:
    """Versions taking effect after the window's first day and by its last.

    One dated on the first day is the version *in effect* there, which the
    working-days table already shows, so it is not a change.
    """
    return [v for v in versions if start < v.effective_from <= end]


def _ordinal(day: date, half: Half) -> int:
    return day.toordinal() * 2 + HALVES.index(half)


def _from_ordinal(value: int) -> tuple[date, Half]:
    return date.fromordinal(value // 2), HALVES[value % 2]


def merge_spans(covered: Iterable[tuple[date, Half]]) -> list[Span]:
    """Consecutive half-days as spans: a Friday pm and the Monday am are two."""
    ordinals = sorted({_ordinal(day, half) for day, half in covered})
    spans: list[Span] = []
    run_start: int | None = None
    previous = 0
    for value in ordinals:
        if run_start is None:
            run_start = value
        elif value != previous + 1:
            spans.append(_span(run_start, previous))
            run_start = value
        previous = value
    if run_start is not None:
        spans.append(_span(run_start, previous))
    return spans


def _span(first: int, last: int) -> Span:
    start, start_half = _from_ordinal(first)
    end, end_half = _from_ordinal(last)
    return Span(start, start_half, end, end_half)


def absence_lines(rules: Iterable[ScheduleRule], window_start: date, window_end: date) -> list[str]:
    """A member's absences in the window, as "Absent: …" lines.

    Ranges are clipped to the window and merged, so overlapping or adjacent
    bookings read as one span. A recurring rule is shown as its sentence rather
    than its dates — a weekly afternoon would otherwise flood the list — and only
    when it occurs inside the window at all.
    """
    covered: set[tuple[date, Half]] = set()
    recurring: list[str] = []
    for rule in rules:
        if rule.kind == "range":
            covered.update(half_days(rule, window_start, window_end))
        elif next(iter(half_days(rule, window_start, window_end)), None) is not None:
            recurring.append(describe(rule))
    lines = [f"Absent: {span.text()}" for span in merge_spans(covered)]
    lines += [f"Absent: {sentence}" for sentence in recurring]
    return lines


def active_in(member: Member, start: date, end: date) -> bool:
    return any(member.is_active_on(day) for day in days_in(start, end))


def sprint_cell(
    member: Member,
    normal_day_hours: float,
    column: ReportColumn,
    absent: AbsenceLookup = no_absences,
    holiday: AbsenceLookup = no_absences,
) -> SprintCell | None:
    """A member's absent and working half-days in one sprint, from the engine.

    No meeting lookup: meetings never change ``absent_half_days`` or
    ``contracted_half_days``, and the report shows neither hours nor PD.
    """
    if column.start_date is None or column.end_date is None:
        return None
    if not active_in(member, column.start_date, column.end_date):
        return SprintCell(active=False)
    capacity = compute_member_capacity(
        member, normal_day_hours, column.start_date, column.end_date,
        absent=absent, holiday=holiday,
    )
    return SprintCell(
        absent_half_days=capacity.absent_half_days,
        holiday_half_days=capacity.holiday_half_days,
        contracted_half_days=capacity.contracted_half_days,
    )


def total_cell(cells: Iterable[SprintCell | None]) -> SprintCell:
    present = [c for c in cells if c is not None]
    return SprintCell(
        absent_half_days=sum(c.absent_half_days for c in present),
        holiday_half_days=sum(c.holiday_half_days for c in present),
        contracted_half_days=sum(c.contracted_half_days for c in present),
    )


def window_of(columns: Sequence[ReportColumn]) -> tuple[date, date] | None:
    starts = [c.start_date for c in columns if c.start_date is not None and c.end_date is not None]
    ends = [c.end_date for c in columns if c.start_date is not None and c.end_date is not None]
    return (min(starts), max(ends)) if starts and ends else None


# ── assembly ─────────────────────────────────────────────────────────────────


def _member_row(
    row: TeamMember,
    member: Member,
    model: TeamReportModel,
    normal_day_hours: float,
    absent: AbsenceLookup,
    holiday: AbsenceLookup,
    rules: Sequence[ScheduleRule],
) -> MemberReportRow:
    version = resolve_version(member.versions, model.reference_day)
    window = model.window
    return MemberReportRow(
        name=row.name,
        role=row.role,
        organisation=row.organisation,
        active_from=member.active_from,
        active_to=member.active_to,
        counts_towards_capacity=member.counts_towards_capacity,
        active_in_window=window is None or active_in(member, *window),
        hours_per_day=version.hours_per_day,
        focus=version.focus,
        pattern=pattern_cells(version),
        sprints=[
            sprint_cell(member, normal_day_hours, column, absent, holiday)
            for column in model.columns
        ],
        absences=absence_lines(rules, *window) if window is not None else [],
    )


def _holiday_lines(
    holidays: TeamHolidays, names: dict[str, str], window: tuple[date, date]
) -> list[HolidayLine]:
    """The enabled calendars' entries in the window, each with who works it."""
    lines: list[HolidayLine] = []
    for entry in holidays.entries:
        working = sorted({
            names[member_id] for member_id, entry_id, _ in holidays.exceptions
            if entry_id == entry.system_id and member_id in names
        })
        calendar = holidays.calendars.get(entry.calendar_id)
        lines += [
            HolidayLine(
                span=span.text(), label=entry.label,
                calendar=calendar.name if calendar is not None else "", working=working,
            )
            for span in merge_spans(entry_half_days(entry, *window))
        ]
    return lines


async def build_team_report_model(
    db: AsyncSession,
    team: Team | None,
    columns: Sequence[ReportColumn],
    *,
    subject: str,
    project_name: str | None = None,
    window: tuple[date, date] | None = None,
    period: str = "PI",
) -> TeamReportModel:
    """Everything the renderers draw, for *team* over *columns*.

    *window* defaults to the span the dated columns cover. Absences and holidays
    are expanded once over it, as the Capacity view expands them once over its
    columns, so a half-day is counted the same way in both.
    """
    window = window or window_of(columns)
    model = TeamReportModel(
        subject=subject,
        period=period,
        project_name=project_name,
        team_name=team.name if team is not None else None,
        window=window,
        reference_day=window[0] if window is not None else utc_today(),
        columns=list(columns),
    )
    if team is None:
        return model

    members = await load_members(db, team.system_id)
    absent: AbsenceLookup = no_absences
    holiday: AbsenceLookup = no_absences
    rules: dict[str, list[ScheduleRule]] = defaultdict(list)
    if window is not None:
        stored = await load_absences(db, team.system_id)
        absent = build_lookup(stored, *window)
        # The rule, never the row: the rule carries no label (see module doc).
        for absence in stored:
            rules[absence.member_id].append(rule_from_row(absence))
        holidays = await load_team_holidays(db, team.system_id, *window)
        holiday = build_holiday_lookup(holidays, *window)
        model.holidays = _holiday_lines(
            holidays, {row.system_id: row.name for row, _ in members}, window
        )

    in_window: list[PatternVersion] = []
    for row, member in members:
        model.members.append(_member_row(
            row, member, model, team.normal_day_hours, absent, holiday, rules[member.member_id],
        ))
        in_window.append(resolve_version(member.versions, model.reference_day))
        changing = versions_changing_within(member.versions, *window) if window else []
        in_window += changing
        model.changes += [
            PatternChange(
                name=row.name, effective_from=version.effective_from,
                pattern=pattern_cells(version),
                hours_per_day=version.hours_per_day, focus=version.focus,
            )
            for version in changing
        ]
    model.changes.sort(key=lambda change: change.effective_from)
    model.show_weekend = weekend_needed(in_window)
    # Counting members only, as the Capacity view's team row (§3.2).
    model.totals = [
        total_cell(m.sprints[index] for m in model.counted) if column.computable else None
        for index, column in enumerate(model.columns)
    ]
    return model


# ── formatting ───────────────────────────────────────────────────────────────


def _num(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else f"{value:g}"


def _iso(day: date | None) -> str:
    return fmt_date(day)


def _active_text(row: MemberReportRow) -> str:
    if row.active_from is None and row.active_to is None:
        return "always"
    start = fmt_date(row.active_from, "…")
    end = fmt_date(row.active_to, "…")
    return f"{start} – {end}"


def _focus(value: float) -> str:
    return f"{value * 100:.0f}%"


def sprint_text(cell: SprintCell | None) -> str:
    """``absent / working`` days; holidays split out as ``+ n PH`` when present."""
    if cell is None:
        return "—"
    if not cell.active:
        return "not active"
    absent = _num(cell.leave_days)
    if cell.holiday_half_days:
        absent += f" + {_num(cell.holiday_days)} PH"
    return f"{absent} / {_num(cell.working_days)}"


def _now_str() -> str:
    return now_stamp()


_TITLE = "Team Report"
_ROSTER_HEADER = ["Name", "Role", "Organisation", "Active", "Counts", "h/day", "Focus"]
_PER_DAY = ("h/day", "Focus")
_LEGEND = (
    "Each cell is days absent / days the contract owes in that sprint. "
    "Leave is shown first; public holidays (PH) are added after it. "
    "Absences on days someone does not work cost nothing."
)


def _no_team_line(model: TeamReportModel) -> str:
    project = model.project_name or "this project"
    return f"No team is assigned to project {project}."


def _undated_note(model: TeamReportModel) -> str:
    return (
        f"No sprint of {model.subject} has dates, so working days show the pattern in "
        f"effect today ({fmt_date(model.reference_day)}) and absences cannot be counted."
    )


# ── Markdown ─────────────────────────────────────────────────────────────────

_MD_CELL: dict[Cell, str] = {FULL: "✓", AM: "am", PM: "pm", OFF: "–"}


def _md(text: str) -> str:
    return text.replace("|", "\\|")


def _md_table(header: list[str], rows: list[list[str]]) -> list[str]:
    lines = ["| " + " | ".join(header) + " |", "|" + "|".join("---" for _ in header) + "|"]
    lines += ["| " + " | ".join(_md(cell) for cell in row) + " |" for row in rows]
    return lines


def _pattern_row(model: TeamReportModel, row: MemberReportRow, glyphs: dict[Cell, str]) -> list[str]:
    days = list(model.weekdays)
    if not row.active_in_window:
        return ["not active"] + [""] * (len(days) - 1)
    return [glyphs[row.pattern[d]] for d in days]


def _marked(row: MemberReportRow) -> str:
    return row.name if row.counts_towards_capacity else f"{row.name} (not counted)"


def render_team_markdown(model: TeamReportModel) -> str:
    lines = [f"# {_TITLE} — {model.subject}", "", f"_Generated {_now_str()}_", ""]
    if model.team_name is None:
        lines += [_no_team_line(model)]
        return "\n".join(lines).rstrip() + "\n"

    lines += [f"- **Team:** {model.team_name}"]
    if model.window is not None:
        lines += [f"- **Dates:** {fmt_date(model.window[0])} → {fmt_date(model.window[1])}"]
    lines += ["", "## Roster", ""]
    if not model.members:
        lines += ["No members."]
        return "\n".join(lines).rstrip() + "\n"

    lines += _md_table(
        _ROSTER_HEADER,
        [
            [
                row.name, row.role or "", row.organisation or "",
                _active_text(row) + ("" if row.active_in_window else f" (not active during this {model.period})"),
                "yes" if row.counts_towards_capacity else "no",
                _num(row.hours_per_day), _focus(row.focus),
            ]
            for row in model.members
        ],
    )

    lines += ["", "## Working days", ""]
    if model.window is None:
        lines += [f"_{_undated_note(model)}_", ""]
    else:
        lines += [f"_Pattern in effect on {fmt_date(model.reference_day)}._", ""]
    day_names = [WEEKDAY_NAMES[d] for d in model.weekdays]
    lines += _md_table(
        ["Name", *day_names],
        [[row.name, *_pattern_row(model, row, _MD_CELL)] for row in model.members],
    )
    if model.changes:
        lines += ["", f"### Changes during this {model.period}", ""]
        lines += _md_table(
            ["Name", "From", *day_names, *_PER_DAY],
            [
                [
                    change.name, fmt_date(change.effective_from),
                    *[_MD_CELL[change.pattern[d]] for d in model.weekdays],
                    _num(change.hours_per_day), _focus(change.focus),
                ]
                for change in model.changes
            ],
        )

    lines += ["", "## Absences", "", f"_{_LEGEND}_", ""]
    labels = [c.label for c in model.columns]
    rows = [[row.name, *map(sprint_text, row.sprints)] for row in model.counted]
    rows.append(["**Team**", *map(sprint_text, model.totals)])
    rows += [[_marked(row), *map(sprint_text, row.sprints)] for row in model.not_counted]
    lines += _md_table(["Name", *labels], rows)

    if model.holidays:
        lines += ["", "### Public holidays", ""]
        lines += [f"- {_holiday_text(h)}" for h in model.holidays]
    listed = [row for row in model.members if row.absences]
    if listed:
        lines += ["", "### By member", ""]
        for row in listed:
            lines += [f"**{row.name}**", ""]
            lines += [f"- {entry}" for entry in row.absences]
            lines += [""]
    elif model.window is not None:
        lines += ["", f"_No absences in this {model.period}._"]
    return "\n".join(lines).rstrip() + "\n"


def _holiday_text(line: HolidayLine) -> str:
    text = f"{line.span} — Public holiday: {line.label}"
    if line.calendar:
        text += f" ({line.calendar})"
    if line.working:
        text += f" — working: {', '.join(line.working)}"
    return text


# ── PDF ──────────────────────────────────────────────────────────────────────

# Helvetica has no check mark; ZapfDingbats' "4" is one, and both fonts are
# built into every PDF reader, so no font is embedded and text stays searchable.
_PDF_CELL: dict[Cell, str] = {FULL: '<font name="ZapfDingbats">4</font>', AM: "am", PM: "pm", OFF: "–"}


#: The most sprint columns one Absences table of the PDF carries. A landscape A4
#: page holds a name and about eight "<PI name>.<n>" headers side by side; a
#: 26-sprint increment in one table left the headers overlapping.
MAX_SPRINT_COLUMNS = 8


def sprint_column_slices(count: int) -> list[slice]:
    """The sprint columns of each Absences table of the PDF, in order."""
    if count <= 0:
        return [slice(0, 0)]
    return [slice(i, min(i + MAX_SPRINT_COLUMNS, count)) for i in range(0, count, MAX_SPRINT_COLUMNS)]


def render_team_pdf(model: TeamReportModel) -> bytes:
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import getSampleStyleSheet
    from reportlab.platypus import Paragraph, Spacer, Table

    from app.services.pi_report import _build_pdf, _esc, _grid

    styles = getSampleStyleSheet()
    body = styles["Normal"]

    def para(text: str) -> object:
        return Paragraph(text, body)

    def table(rows: list[list[object]]) -> object:
        return _grid(Table(rows, hAlign="LEFT", repeatRows=1))

    story: list[object] = [
        Paragraph(f"{_TITLE} — {_esc(model.subject)}", styles["Title"]),
        Paragraph(f"Generated {_now_str()}", styles["Italic"]),
        Spacer(1, 12),
    ]
    # Landscape: a PI of six sprints is seven columns wide.
    pagesize = landscape(A4)
    if model.team_name is None:
        story.append(para(_esc(_no_team_line(model))))
        return _build_pdf(story, pagesize=pagesize)

    story.append(para(f"<b>Team:</b> {_esc(model.team_name)}"))
    if model.window is not None:
        story.append(para(
            f"<b>Dates:</b> {fmt_date(model.window[0])} – {fmt_date(model.window[1])}"
        ))
    story += [Spacer(1, 12), Paragraph("Roster", styles["Heading2"])]
    if not model.members:
        story.append(para("No members."))
        return _build_pdf(story, pagesize=pagesize)

    roster: list[list[object]] = [list(_ROSTER_HEADER)]
    roster += [
        [
            para(_esc(row.name)), para(_esc(row.role or "")), para(_esc(row.organisation or "")),
            para(_esc(_active_text(row))
                 + ("" if row.active_in_window else f"<br/><i>not active during this {_esc(model.period)}</i>")),
            "yes" if row.counts_towards_capacity else "no",
            _num(row.hours_per_day), _focus(row.focus),
        ]
        for row in model.members
    ]
    story.append(table(roster))

    story += [Spacer(1, 12), Paragraph("Working days", styles["Heading2"])]
    note = (
        _undated_note(model) if model.window is None
        else f"Pattern in effect on {fmt_date(model.reference_day)}."
    )
    story.append(Paragraph(_esc(note), styles["Italic"]))
    day_names = [WEEKDAY_NAMES[d] for d in model.weekdays]
    week: list[list[object]] = [["Name", *day_names]]
    week += [
        [para(_esc(row.name)), *[para(c) for c in _pattern_row(model, row, _PDF_CELL)]]
        for row in model.members
    ]
    story.append(table(week))
    if model.changes:
        story += [Spacer(1, 8), Paragraph(f"Changes during this {_esc(model.period)}", styles["Heading3"])]
        changes: list[list[object]] = [["Name", "From", *day_names, *_PER_DAY]]
        changes += [
            [
                para(_esc(change.name)), fmt_date(change.effective_from),
                *[para(_PDF_CELL[change.pattern[d]]) for d in model.weekdays],
                _num(change.hours_per_day), _focus(change.focus),
            ]
            for change in model.changes
        ]
        story.append(table(changes))

    story += [Spacer(1, 12), Paragraph("Absences", styles["Heading2"]),
              Paragraph(_esc(_LEGEND), styles["Italic"]), Spacer(1, 4)]
    for part in sprint_column_slices(len(model.columns)):
        per_sprint: list[list[object]] = [["Name", *[_esc(c.label) for c in model.columns[part]]]]
        per_sprint += [
            [para(_esc(row.name)), *map(sprint_text, row.sprints[part])] for row in model.counted
        ]
        per_sprint.append([para("<b>Team</b>"), *map(sprint_text, model.totals[part])])
        per_sprint += [
            [para(_esc(_marked(row))), *map(sprint_text, row.sprints[part])]
            for row in model.not_counted
        ]
        if part.start:
            story.append(Spacer(1, 8))
        story.append(table(per_sprint))

    if model.holidays:
        story += [Spacer(1, 8), Paragraph("Public holidays", styles["Heading3"])]
        story += [para(_esc(_holiday_text(h))) for h in model.holidays]
    listed = [row for row in model.members if row.absences]
    if listed:
        story += [Spacer(1, 8), Paragraph("By member", styles["Heading3"])]
        for row in listed:
            story.append(para(f"<b>{_esc(row.name)}</b>"))
            story += [para("• " + _esc(entry)) for entry in row.absences]
            story.append(Spacer(1, 4))
    elif model.window is not None:
        story.append(Paragraph(f"No absences in this {_esc(model.period)}.", styles["Italic"]))
    return _build_pdf(story, pagesize=pagesize)


# ── the PI entry point ───────────────────────────────────────────────────────


async def pi_columns(db: AsyncSession, pi: PI) -> list[ReportColumn]:
    """The PI's own sprints, labelled ``{PI}.{n}`` as the team views label them.

    The PI's sprints rather than the team's calendar: the report is
    about this PI, and alignment (§6.8) already makes the dates agree.
    """
    sprints = (await db.execute(
        select(Sprint).where(Sprint.pi_id == pi.system_id).order_by(Sprint.sprint_index.asc())
    )).scalars().all()
    return [
        ReportColumn(
            label=f"{pi.name}.{(s.sprint_index if s.sprint_index is not None else pos) + 1}",
            start_date=s.start_date,
            end_date=s.end_date,
        )
        for pos, s in enumerate(sprints)
    ]


async def build_pi_team_report_model(db: AsyncSession, pi: PI) -> TeamReportModel:
    """One team serving the PI's project, over the PI's sprints.

    The report describes one team. A project served by several (ADR 0028) gets
    its default team's, else the first by name: the per-team report of each
    team is on that team's page.
    """
    project = await db.get(Project, pi.project_id)
    team = (await db.execute(
        select(Team)
        .join(TeamProject, TeamProject.team_id == Team.system_id)
        .where(TeamProject.project_id == pi.project_id)
        .order_by(TeamProject.is_default.desc(), Team.name.asc())
    )).scalars().first()
    return await build_team_report_model(
        db, team, await pi_columns(db, pi),
        subject=pi.name, project_name=project.name if project is not None else None,
        period=term_of(project).lower_one,
    )


async def export_pi_team_report(db: AsyncSession, pi: PI, fmt: str) -> tuple[bytes, str, str]:
    model = await build_pi_team_report_model(db, pi)
    if fmt == "pdf":
        return render_team_pdf(model), "application/pdf", "pdf"
    return render_team_markdown(model).encode("utf-8"), "text/markdown; charset=utf-8", "md"
