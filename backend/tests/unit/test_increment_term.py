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
