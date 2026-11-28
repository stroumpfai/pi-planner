"""Canvas layout guarantees the PNG exports rely on.

The Pillow canvas has a fixed size (matplotlib's ``bbox_inches="tight"`` used to
grow the image to fit), so the scaffold must reserve every band up front.
"""

import io

from PIL import Image

from app.services.pi_export import _TITLE_H, _make_canvas
from app.services.rendering import Canvas, DataAxes


def _region(ax: DataAxes) -> tuple[float, float, float, float]:
    return ax._region


def test_rows_height_includes_gaps() -> None:
    heights = [1.0, 2.0, 0.25]
    gap = Canvas.rows_gap(heights)
    assert gap > 0
    assert Canvas.rows_height(heights) == sum(heights) + 2 * gap
    assert Canvas.rows_height([1.5]) == 1.5  # a single row has no gap


def test_rows_start_at_y0() -> None:
    canvas = Canvas(4.0, 3.0, dpi=100, supersample=1)
    first, _ = canvas.rows([1.0, 1.0], y0_in=0.5)
    assert _region(first)[1] == 50  # 0.5 in × 100 dpi


def test_make_canvas_reserves_title_band() -> None:
    sc = _make_canvas(10.0, 1.0, 2.0, show_export_date=False)
    scale = sc.canvas.dpi * sc.canvas.supersample
    assert _region(sc.header)[1] == _TITLE_H * scale
    assert sc.timeline is None
    assert sc.footer is None


def test_make_canvas_fits_every_row() -> None:
    """The last row (footer, after a timeline band) ends inside the image, not past it."""
    sc = _make_canvas(10.0, 1.0, 2.0, show_export_date=True, timeline_h=0.6)
    assert sc.footer is not None
    super_h = sc.canvas.height_px * sc.canvas.supersample
    assert abs(_region(sc.footer)[3] - super_h) <= sc.canvas.supersample


def test_the_timeline_band_sits_between_the_sprint_header_and_the_chart() -> None:
    sc = _make_canvas(10.0, 1.0, 2.0, show_export_date=False, timeline_h=0.6)
    assert sc.timeline is not None
    scale = sc.canvas.dpi * sc.canvas.supersample
    header, band, main = _region(sc.header), _region(sc.timeline), _region(sc.main)
    assert header[3] < band[1] < band[3] < main[1]
    assert band[3] - band[1] == 0.6 * scale


def test_limits_apply_to_shapes_drawn_after_them() -> None:
    """DataAxes maps data to pixels as each shape is added, so a builder must set
    limits before drawing — the roadmap layout once set them last and drew every
    bar against the default (0, 1) range, over the sprint header."""
    canvas = Canvas(2.0, 2.0, dpi=50, supersample=1)
    ax = canvas.sub(0.0, 0.0, 2.0, 2.0)
    ax.set_xlim(0.0, 10.0)
    ax.set_ylim(0.0, 10.0)
    ax.rect(0.0, 0.0, 10.0, 5.0, facecolor="#000000")  # bottom half
    image = Image.open(io.BytesIO(canvas.to_png())).convert("RGB")
    assert image.getpixel((50, 25)) == (255, 255, 255)  # top half untouched
    assert image.getpixel((50, 75)) == (0, 0, 0)


def test_trim_replaces_lopsided_margins_with_an_even_border() -> None:
    """A shape drawn off to one side ends up centred in a border of ``trim_pad_in``,
    as matplotlib's ``bbox_inches="tight"`` used to do."""
    canvas = Canvas(4.0, 2.0, dpi=50, supersample=1)  # 200 × 100 px
    ax = canvas.sub(0.0, 0.0, 4.0, 2.0)
    ax.set_xlim(0.0, 200.0)
    ax.set_ylim(0.0, 100.0)
    ax.rect(150.0, 40.0, 40.0, 20.0, facecolor="#000000")  # far right, mid-height

    image = Image.open(io.BytesIO(canvas.to_png(trim_pad_in=0.2))).convert("RGB")

    # 0.2 in × 50 dpi = 10 px each side; Pillow rectangles include their far edge pixel
    assert image.size in {(60, 40), (61, 41)}
    assert image.getpixel((5, 5)) == (255, 255, 255)
    assert image.getpixel((image.width // 2, image.height // 2)) == (0, 0, 0)


def test_trim_leaves_a_blank_canvas_alone() -> None:
    canvas = Canvas(1.0, 1.0, dpi=50, supersample=1)
    image = Image.open(io.BytesIO(canvas.to_png(trim_pad_in=0.1)))
    assert image.size == (50, 50)


def test_grid_gutter_fits_the_longest_name_exactly() -> None:
    """The space left of the right-aligned team names equals the widest name (+ air),
    both when columns keep their preferred width and when the minimum width stretches them."""
    from app.services.pi_export import (
        _GRID_COL_W_IN,
        _GRID_LABEL_GAP,
        _GRID_MIN_W_IN,
        _grid_geometry,
    )
    from app.services.rendering import text_width_in

    for names, n_cols in [(["Mobile App"], 8), (["Mobile App"], 3), (["UI"], 6)]:
        fig_width, label_w = _grid_geometry(names, n_cols)
        assert fig_width >= _GRID_MIN_W_IN
        col_in = fig_width / (label_w + n_cols)
        assert col_in >= _GRID_COL_W_IN - 1e-9
        space_in = (label_w - _GRID_LABEL_GAP) * col_in
        widest = max(text_width_in(n, 8, bold=True) for n in [*names, "Total"])
        assert abs(space_in - (widest + 0.1)) < 1e-6


def test_grid_gutter_stops_growing_at_the_truncation_width() -> None:
    from app.services.pi_export import _grid_geometry

    _, short = _grid_geometry(["A" * 40], 6)
    _, longer = _grid_geometry(["A" * 80], 6)
    assert short == longer
