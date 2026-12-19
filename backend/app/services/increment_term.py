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
from typing import TYPE_CHECKING, Protocol

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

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


def a_or_an(word: str) -> str:
    """"a PI", "a quarter", "an increment": by the first letter, never "an" before an acronym."""
    first = word.split(" ")[0]
    return f"an {word}" if word[:1].lower() in "aeiou" and not _is_acronym(first) else f"a {word}"


def term_of(project: _HasTerm | None) -> IncrementTerm:
    """The project's term; the default for a project without one, or none at all."""
    if project is None or not project.increment_term or not project.increment_term_plural:
        return DEFAULT_TERM
    return IncrementTerm(project.increment_term, project.increment_term_plural)


async def project_term(db: "AsyncSession", project_id: str | None) -> IncrementTerm:
    """The term of the project with this id, for a message that names its increments."""
    from app.models.project import Project  # the schemas import this module; keep models out of that

    if not project_id:
        return DEFAULT_TERM
    return term_of(await db.get(Project, project_id))


def payload_term(proj_data: dict[str, object]) -> IncrementTerm:
    """The term of a serialized project (an export or snapshot): "PI" without both forms."""
    one, many = proj_data.get("increment_term"), proj_data.get("increment_term_plural")
    if isinstance(one, str) and isinstance(many, str) and one.strip() and many.strip():
        return IncrementTerm(one.strip(), many.strip())
    return DEFAULT_TERM


async def pi_term(db: "AsyncSession", pi_id: str) -> IncrementTerm:
    """The term of the project the PI with this id belongs to."""
    from app.models.pi import PI

    pi = await db.get(PI, pi_id)
    return await project_term(db, pi.project_id if pi else None)
