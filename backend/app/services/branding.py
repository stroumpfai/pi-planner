"""The PI Planner name and mark, for the exports that carry them.

The mark is three staggered swimlanes on a rounded square, on a 32×32 grid. The
frontend draws the same shapes in ``src/components/AppLogo.tsx`` and
``src/assets/logo.svg`` — keep all three in step. Everything here is drawn from
these numbers, so an export never fetches anything.
"""

from typing import TYPE_CHECKING

if TYPE_CHECKING:  # reportlab is imported lazily, like the rest of the PDF code
    from reportlab.graphics.shapes import Drawing

APP_NAME = "PI Planner"
LOGO_BLUE = "#2563eb"

_GRID = 32
_SQUARE = (1.0, 1.0, 30.0, 30.0, 7.0)  # x, y, width, height, corner radius
# Each lane: x, y (from the top), width, opacity. All 4 high with a 2 corner radius.
_LANES = ((6.0, 8.0, 14.0, 1.0), (11.0, 14.0, 15.0, 1.0), (6.0, 20.0, 10.0, 0.7))
_LANE_H = 4.0


def logo_svg(size: int, css_class: str = "") -> str:
    """Inline SVG of the mark. The square is ``currentColor``, so CSS sets its colour."""
    x, y, w, h, r = _SQUARE
    lanes = "".join(
        f'<rect x="{lx:g}" y="{ly:g}" width="{lw:g}" height="{_LANE_H:g}" rx="2" fill="#ffffff"'
        + (f' fill-opacity="{op:g}"' if op < 1 else "")
        + "/>"
        for lx, ly, lw, op in _LANES
    )
    cls = f' class="{css_class}"' if css_class else ""
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {_GRID} {_GRID}" width="{size}" '
        f'height="{size}"{cls} aria-hidden="true">'
        f'<rect x="{x:g}" y="{y:g}" width="{w:g}" height="{h:g}" rx="{r:g}" fill="currentColor"/>'
        f"{lanes}</svg>"
    )


def logo_drawing(size: float) -> "Drawing":
    """The mark as a ReportLab drawing ``size`` points square, for PDFs."""
    from reportlab.graphics.shapes import Drawing, Group, Rect
    from reportlab.lib.colors import HexColor, white

    def flip(y: float, h: float) -> float:  # ReportLab's y axis points up
        return _GRID - y - h

    x, y, w, h, r = _SQUARE
    group = Group(Rect(x, flip(y, h), w, h, rx=r, ry=r, fillColor=HexColor(LOGO_BLUE), strokeColor=None))
    for lx, ly, lw, op in _LANES:
        group.add(Rect(lx, flip(ly, _LANE_H), lw, _LANE_H, rx=2, ry=2,
                       fillColor=white, fillOpacity=op, strokeColor=None))
    scale = size / _GRID
    group.transform = (scale, 0, 0, scale, 0, 0)
    drawing = Drawing(size, size)
    drawing.add(group)
    return drawing
