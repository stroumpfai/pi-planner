"""Default export filenames: "<Project> - <PI> - <Type>.<ext>", safe on Windows and macOS."""

from urllib.parse import unquote

import pytest

from app.services.export_naming import clean_filename_part, content_disposition, export_filename


def test_export_filename_joins_project_pi_and_kind() -> None:
    assert export_filename("Demo", "PI 2027.1", "Heatmap", "png") == "Demo - PI 2027.1 - Heatmap.png"


def test_export_filename_skips_a_missing_project() -> None:
    assert export_filename(None, "PI 2027.1", "PBIs", "csv") == "PI 2027.1 - PBIs.csv"


@pytest.mark.parametrize(("raw", "clean"), [
    ("Q1/Q2: plan?", "Q1_Q2_ plan_"),
    ('a "quoted" <name> | pipe\\back*', "a _quoted_ _name_ _ pipe_back_"),
    ("  spaced \t out  ", "spaced out"),
    ("trailing dot.", "trailing dot"),  # Windows drops it silently
    ("tab\x07bell", "tab_bell"),
    ("Équipe Zürich", "Équipe Zürich"),  # non-ASCII letters are fine in a filename
])
def test_clean_filename_part(raw: str, clean: str) -> None:
    assert clean_filename_part(raw) == clean


def test_content_disposition_carries_non_ascii_names() -> None:
    header = content_disposition("Équipe Zürich - PI 1 - Heatmap.png")
    header.encode("latin-1")  # must be sendable as an HTTP header
    plain, star = header.split("; filename*=UTF-8''")
    assert plain == 'attachment; filename="Equipe Zurich - PI 1 - Heatmap.png"'
    assert unquote(star) == "Équipe Zürich - PI 1 - Heatmap.png"


def test_content_disposition_inline() -> None:
    assert content_disposition("x.html", "inline").startswith('inline; filename="x.html"')
