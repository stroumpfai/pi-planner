"""The PI Planner mark, as the exports draw it."""

import io
import re
import xml.etree.ElementTree as ET
from pathlib import Path

from reportlab.lib.pagesizes import A4
from reportlab.platypus import SimpleDocTemplate

from app.services.branding import APP_NAME, logo_drawing, logo_svg

_FRONTEND = Path(__file__).resolve().parents[3] / "frontend" / "src"
_SVG_NS = "{http://www.w3.org/2000/svg}"


def _rects(svg: str) -> list[dict[str, str]]:
    root = ET.fromstring(svg)
    return [dict(r.attrib) for r in root.iter(f"{_SVG_NS}rect")]


def test_logo_svg_is_a_square_and_three_lanes() -> None:
    svg = logo_svg(18, "brand-mark")
    root = ET.fromstring(svg)
    assert root.get("width") == root.get("height") == "18"
    assert root.get("class") == "brand-mark"
    rects = _rects(svg)
    assert rects[0]["fill"] == "currentColor"  # themed by CSS
    assert [r["fill"] for r in rects[1:]] == ["#ffffff"] * 3


def test_logo_matches_the_frontend_tab_icon() -> None:
    """The exports and the app must show the same mark: compare every shape with
    frontend/src/assets/logo.svg (which AppLogo.tsx mirrors)."""
    geometry = ("x", "y", "width", "height", "rx", "fill-opacity")
    tab_icon = _rects((_FRONTEND / "assets" / "logo.svg").read_text(encoding="utf-8"))
    ours = _rects(logo_svg(32))
    assert [{k: r.get(k) for k in geometry} for r in ours] == [{k: r.get(k) for k in geometry} for r in tab_icon]


def test_app_logo_component_matches_the_tab_icon() -> None:
    """AppLogo.tsx draws the same rects as logo.svg (JSX spells fill-opacity fillOpacity)."""
    tsx = (_FRONTEND / "components" / "AppLogo.tsx").read_text(encoding="utf-8")
    jsx_rects = re.findall(r"<rect ([^>]*?)/>", tsx)
    tab_icon = _rects((_FRONTEND / "assets" / "logo.svg").read_text(encoding="utf-8"))
    assert len(jsx_rects) == len(tab_icon)
    for jsx, svg in zip(jsx_rects, tab_icon, strict=True):
        attrs = dict(re.findall(r'([\w-]+)="([^"]*)"', jsx.replace("fillOpacity", "fill-opacity")))
        for key in ("x", "y", "width", "height", "rx", "fill-opacity"):
            assert attrs.get(key) == svg.get(key), (key, jsx)


def test_logo_drawing_builds_into_a_pdf() -> None:
    drawing = logo_drawing(14)
    assert (drawing.width, drawing.height) == (14, 14)
    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=A4).build([drawing])
    assert buf.getvalue().startswith(b"%PDF-")


def test_app_name() -> None:
    assert APP_NAME == "PI Planner"
