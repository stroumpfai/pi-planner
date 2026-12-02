"""The dated-version rules, on plain data (ADR 0019).

``changed_span`` is the one that needs watching: it decides which days a preview
shows, and a span that is a day short or open-ended by mistake reads as a
confident answer.
"""
from dataclasses import dataclass
from datetime import date

import pytest

from app.services.dated_versions import (
    DATE_TAKEN,
    EARLIEST_NOT_DELETABLE,
    Span,
    VersionRuleError,
    changed_span,
    check_delete,
    check_redate,
    same_as_previous,
)


@dataclass(frozen=True)
class V:
    effective_from: date
    value: int


def _same(a: V, b: V) -> bool:
    return a.value == b.value


JAN, SEP, OCT = date(2026, 1, 1), date(2026, 9, 1), date(2026, 10, 1)


def test_the_earliest_version_cannot_be_deleted():
    first, second = V(JAN, 1), V(SEP, 2)
    with pytest.raises(VersionRuleError) as caught:
        check_delete([second, first], first)
    assert caught.value.code == EARLIEST_NOT_DELETABLE
    check_delete([second, first], second)


def test_a_version_cannot_move_onto_a_taken_date():
    first, second = V(JAN, 1), V(SEP, 2)
    with pytest.raises(VersionRuleError) as caught:
        check_redate([first, second], second, JAN)
    assert caught.value.code == DATE_TAKEN
    # Onto its own date is not a move.
    check_redate([first, second], second, SEP)


def test_a_repeat_of_the_previous_version_is_flagged():
    assert same_as_previous([V(OCT, 2), V(JAN, 1), V(SEP, 2)], _same) == [False, False, True]


def test_deleting_a_middle_version_touches_only_its_own_days():
    before = [V(JAN, 1), V(SEP, 2), V(OCT, 3)]
    after = [V(JAN, 1), V(OCT, 3)]
    assert changed_span(before, after, _same) == Span(SEP, date(2026, 9, 30))


def test_deleting_the_latest_version_runs_on_indefinitely():
    assert changed_span([V(JAN, 1), V(SEP, 2)], [V(JAN, 1)], _same) == Span(SEP, None)


def test_deleting_a_repeat_changes_nothing():
    assert changed_span([V(JAN, 1), V(SEP, 1)], [V(JAN, 1)], _same) is None


def test_moving_a_version_later_touches_the_days_in_between():
    before = [V(JAN, 1), V(SEP, 2)]
    after = [V(JAN, 1), V(OCT, 2)]
    assert changed_span(before, after, _same) == Span(SEP, date(2026, 9, 30))


def test_changing_the_earliest_version_reaches_back_without_limit():
    before = [V(JAN, 1), V(SEP, 2)]
    after = [V(JAN, 5), V(SEP, 2)]
    assert changed_span(before, after, _same) == Span(None, date(2026, 8, 31))
