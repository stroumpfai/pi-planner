"""Default filenames for the PI exports: ``"<Project> - <PI> - <Type>.<ext>"``.

One naming scheme for every PI export (CSV, PNG, report, dashboard), so files
from several projects, PIs and layouts can sit in one folder without colliding.
The frontend builds the same names in ``src/utils/exportFilename.ts``, where the
user can edit them before saving — keep the two in step.
"""

import re
import unicodedata
from typing import Literal
from urllib.parse import quote

# Not allowed in a filename on Windows or macOS.
_FORBIDDEN = re.compile(r'[/\\:*?"<>|\x00-\x1f\x7f]')

PNG_LAYOUT_LABELS: dict[str, str] = {
    "roadmap": "Roadmap",
    "list": "PBI list",
    "heatmap": "Heatmap",
    "composition": "Composition",
    "forecast": "Forecast",
}
REPORT_TYPE_LABELS: dict[str, str] = {
    "readiness": "Readiness",
    "readout": "Planning readout",
    "breakdown": "Sprint breakdown",
    "team": "Team",
}
CSV_LABEL = "PBIs"
DASHBOARD_LABEL = "Dashboard"


def clean_filename_part(text: str) -> str:
    """Make ``text`` safe inside a filename: forbidden characters become ``_``,
    runs of whitespace one space, and leading/trailing spaces and dots go
    (Windows drops a trailing dot silently)."""
    cleaned = re.sub(r"\s+", " ", text)  # first, so a tab is a space, not a control char
    cleaned = _FORBIDDEN.sub("_", cleaned)
    return cleaned.strip(" .")


def export_filename(project_name: str | None, pi_name: str, kind: str, ext: str) -> str:
    """``"Demo - PI 2027.1 - Heatmap.png"``; a missing or blank part is skipped."""
    parts = [clean_filename_part(p) for p in (project_name or "", pi_name, kind)]
    stem = " - ".join(p for p in parts if p) or "export"
    return f"{stem}.{ext}"


Disposition = Literal["attachment", "inline"]


def content_disposition(filename: str, disposition: Disposition = "attachment") -> str:
    """A ``Content-Disposition`` value that carries any filename safely.

    HTTP headers are Latin-1, so a name like "Équipe Zürich" can't go in the
    plain ``filename`` parameter: that gets an ASCII fallback, and the exact
    name travels in RFC 6266's UTF-8 ``filename*``, which browsers prefer.
    """
    ascii_name = (
        unicodedata.normalize("NFKD", filename).encode("ascii", "ignore").decode("ascii")
    ).replace('"', "_").strip() or "export"
    return f"{disposition}; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename, safe='')}"
