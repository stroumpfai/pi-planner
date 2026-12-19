"""What a project calls its increments (plan-sprint-cadence.md, D6).

"PI"/"PIs" unless the project says otherwise — "Quarter"/"Quarters",
"Semester"/"Semesters", anything up to 20 characters. Display only: routes, ids,
tool names, CSV columns, error codes and the export format keep saying PI.

``one`` and ``many`` are stored as the user wrote them, which is the form that
starts a sentence or a title. ``lower_one``/``lower_many`` are the forms for the
middle of a sentence: each word lower-cased unless it is an acronym, so "PI"
stays "PI" while "Release Train" becomes "release train".
"""
from dataclasses import dataclass
from typing import Protocol

#: Each form of a term is 1 to 20 characters.
MAX_TERM_LENGTH = 20


class _HasTerm(Protocol):
    increment_term: str | None
    increment_term_plural: str | None


def _is_acronym(word: str) -> bool:
    """"PI", "ART", and their plurals "PIs", "ARTs"."""
    stem = word[:-1] if len(word) > 2 and word.endswith("s") else word
    return stem.isupper()


def _mid_sentence(text: str) -> str:
    return " ".join(w if _is_acronym(w) else w.lower() for w in text.split(" "))


@dataclass(frozen=True)
class IncrementTerm:
    one: str
    many: str

    @property
    def lower_one(self) -> str:
        return _mid_sentence(self.one)

    @property
    def lower_many(self) -> str:
        return _mid_sentence(self.many)


DEFAULT_TERM = IncrementTerm("PI", "PIs")


def term_of(project: _HasTerm | None) -> IncrementTerm:
    """The project's term; the default for a project without one, or none at all."""
    if project is None or not project.increment_term or not project.increment_term_plural:
        return DEFAULT_TERM
    return IncrementTerm(project.increment_term, project.increment_term_plural)
