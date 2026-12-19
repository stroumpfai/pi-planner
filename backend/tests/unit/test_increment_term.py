"""What a project calls its increments (plan-sprint-cadence.md, D6)."""
from types import SimpleNamespace

from app.services.increment_term import DEFAULT_TERM, IncrementTerm, term_of


def test_a_project_without_a_term_says_pi():
    assert term_of(SimpleNamespace(increment_term=None, increment_term_plural=None)) == DEFAULT_TERM
    assert term_of(None) == IncrementTerm("PI", "PIs")


def test_a_project_with_a_term_uses_it():
    term = term_of(SimpleNamespace(increment_term="Quarter", increment_term_plural="Quarters"))
    assert (term.one, term.many) == ("Quarter", "Quarters")


def test_mid_sentence_forms_keep_acronyms():
    assert (DEFAULT_TERM.lower_one, DEFAULT_TERM.lower_many) == ("PI", "PIs")
    assert IncrementTerm("Quarter", "Quarters").lower_one == "quarter"
    assert IncrementTerm("Release Train", "Release Trains").lower_many == "release trains"
    assert IncrementTerm("ART Cycle", "ART Cycles").lower_one == "ART cycle"


def test_the_snapshot_narrative_names_the_projects_increments() -> None:
    from app.services.increment_term import IncrementTerm
    from app.services.snapshot_diff import ENTITY_ORDER, render_narrative

    none = {"added": 0, "removed": 0, "changed": 0}
    diff = {
        "baseline_snapshot": {"name": "Start"},
        "scope": {"type": "pi", "pi_name": "Q1"},
        "summary": {"total_effort": {"from": 0, "to": 0, "delta": 0}, **{t: none for t in ENTITY_ORDER}},
    }
    text = render_narrative(diff, IncrementTerm("Quarter", "Quarters"))
    assert 'Scope: Quarter "Q1".' in text
