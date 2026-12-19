"""Sprint dates from a start date and a sprint length (plan-sprint-cadence.md, D5)."""
from datetime import date

from app.services.sprint_dates import next_sprint_dates, sprint_dates


def test_sprints_run_back_to_back_each_ending_the_day_before_the_next():
    assert sprint_dates(date(2027, 1, 4), 2, 3) == [
        (date(2027, 1, 4), date(2027, 1, 17)),
        (date(2027, 1, 18), date(2027, 1, 31)),
        (date(2027, 2, 1), date(2027, 2, 14)),
    ]


def test_a_run_crosses_the_year_end():
    dates = sprint_dates(date(2026, 12, 14), 3, 2)
    assert dates == [(date(2026, 12, 14), date(2027, 1, 3)), (date(2027, 1, 4), date(2027, 1, 24))]


def test_a_leap_day_is_an_ordinary_day():
    assert sprint_dates(date(2028, 2, 21), 1, 2)[1] == (date(2028, 2, 28), date(2028, 3, 5))


def test_a_quarter_of_six_two_week_sprints_is_twelve_weeks():
    dates = sprint_dates(date(2027, 1, 4), 2, 6)
    assert len(dates) == 6
    assert dates[-1][1] == date(2027, 3, 28)


def test_an_added_sprint_follows_on_from_the_last():
    assert next_sprint_dates(date(2027, 1, 17), 2) == (date(2027, 1, 18), date(2027, 1, 31))
    # From a hand-shortened sprint ending on a Friday, still the next day onwards.
    assert next_sprint_dates(date(2027, 1, 15), 1) == (date(2027, 1, 16), date(2027, 1, 22))
