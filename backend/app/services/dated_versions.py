"""The rules every dated version follows, whatever it versions (ADR 0019).

A *dated version* stores the date it starts from and nothing else about time.
It holds until the day before the next version starts, the latest holds
indefinitely, and the earliest also covers every date before it. These are the
working-pattern rules of teams.md §3.3. They are kept apart from anything
pattern-specific so that the next versioned thing (a team's project share) gets
them unchanged rather than as a second implementation.

Everything here is pure: lists in, verdicts out. The routes turn a
``VersionRuleError`` into a 409, and the preview uses the same checks, so a
preview refuses exactly what the write would refuse.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from typing import TypeVar

from app.services.team_capacity import Dated, resolve_version

V = TypeVar("V", bound=Dated)


class VersionRuleError(Exception):
    """A change the dated-version rules refuse, with the API error code to report."""

    def __init__(self, code: str, message: str, details: dict[str, str] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        # Anything the API error should carry beside the message, such as the id
        # of the project that already holds what was asked for.
        self.details = details or {}


EARLIEST_NOT_DELETABLE = "EARLIEST_VERSION_NOT_DELETABLE"
DATE_TAKEN = "PATTERN_VERSION_DATE_TAKEN"


def ordered(versions: Sequence[V]) -> list[V]:
    return sorted(versions, key=lambda v: v.effective_from)


def check_delete(versions: Sequence[V], target: V, what: str = "version") -> None:
    """Refuse to delete the earliest version: something has to define the beginning."""
    # Compared by date, which is unique per owner, so a row loaded twice still
    # matches itself.
    if ordered(versions)[0].effective_from == target.effective_from:
        raise VersionRuleError(
            EARLIEST_NOT_DELETABLE,
            f"The earliest {what} defines where the history begins and cannot be "
            "deleted. Change its date or its values instead.",
        )


def check_redate(versions: Sequence[V], target: V, on: date) -> None:
    """Refuse to move a version onto a date another version already starts on."""
    if on != target.effective_from and on_date(versions, on) is not None:
        raise VersionRuleError(
            DATE_TAKEN, f"Another version already starts on {on.isoformat()}."
        )


def on_date(versions: Sequence[V], on: date) -> V | None:
    """The version starting exactly on *on* — the one an add on that date replaces."""
    return next((v for v in versions if v.effective_from == on), None)


def same_as_previous(versions: Sequence[V], same: Callable[[V, V], bool]) -> list[bool]:
    """Per version, ascending: does it repeat the one before it?

    A version that repeats its predecessor changes nothing, and is usually what is
    left after a mistake was corrected. It is reported as a hint, never merged
    away: deleting it is the user's call.
    """
    chain = ordered(versions)
    return [index > 0 and same(chain[index - 1], v) for index, v in enumerate(chain)]


@dataclass(frozen=True)
class Span:
    """The days a change affects, inclusive.

    ``start`` is None when the change reaches back without limit (the earliest
    version moved or changed), ``end`` is None when it runs on indefinitely.
    """

    start: date | None
    end: date | None


def changed_span(
    before: Sequence[V], after: Sequence[V], same: Callable[[V, V], bool]
) -> Span | None:
    """The days whose values differ between two version lists, or None if none do.

    The version in force can only change at a version's start date, so the
    timeline is cut at every start date in either list and each piece is compared
    once. The span runs from the first piece that differs to the end of the last
    one; a piece in between that happens to agree is inside it, because what the
    user needs is where to look, not a list of holes.
    """
    if not before or not after:
        raise ValueError("a version list is never empty")
    bounds = sorted({v.effective_from for v in before} | {v.effective_from for v in after})
    # Piece i runs from starts[i] (None: the beginning of time) to the day before
    # starts[i + 1] (None: indefinitely). The first piece is the one before every
    # start date, which only the earliest version covers.
    starts: list[date | None] = [None, *bounds]
    old, new = ordered(before), ordered(after)
    differing: list[int] = []
    for index, start in enumerate(starts):
        probe = bounds[0] - timedelta(days=1) if start is None else start
        if not same(resolve_version(old, probe), resolve_version(new, probe)):
            differing.append(index)
    if not differing:
        return None
    # The piece after piece i starts on bounds[i], so that is where i ends.
    last = differing[-1]
    end = bounds[last] - timedelta(days=1) if last < len(bounds) else None
    return Span(start=starts[differing[0]], end=end)
