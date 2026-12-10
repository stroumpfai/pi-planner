# PNG Export: the Forecast Layout and the Dialog's Layout

The PI view's *Toolbox › PNG image…* dialog renders a PI as an image, server-side, with a live
preview of exactly what is saved. This adds a fifth layout, **Forecast**: the chart and table of
the PI forecast modal ([`pi-plan-baseline.md`](pi-plan-baseline.md) §2). With five layouts and the
options they bring, the dialog is laid out again so that it keeps one size whatever is selected.

---

# Part 1 — Logic

## 1. Use cases

- A PO puts *what the team can deliver this PI, against what is planned and what was done* into a
  slide or a wiki page, without a screenshot of the modal.
- A PI still in draft, with no swimlanes yet, already has a forecast: that is when "here is what we
  can take on" is most worth sharing.
- An agent fetches the same image over MCP.

## 2. The dialog

### 2.1 One size

The dialog has a fixed size (`min(1100px, viewport − 2rem)` × `min(820px, viewport − 2rem)`): no
choice of layout or option resizes it.

```
┌ Export PNG ──────────────────────────────────────────────────────┐
│ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐                       │
│ │ img  │ │ img  │ │ img  │ │ img  │ │ img  │   layout gallery      │
│ └──────┘ └──────┘ └──────┘ └──────┘ └──────┘                       │
│ ◉Roadmap ○PBI list ○Heatmap ○Composition ○Forecast                │
│ Best for stakeholders: which team works when, at a glance         │
├────────────────────────┬─────────────────────────────────────────┤
│ GENERAL                │ Preview                       Updating… │
│  Export date      [on] │ ┌─────────────────────────────────────┐ │
│  PI effort        [  ] │ │                                     │ │
│ SPRINTS & EVENTS       │ │  the image, fitted into a fixed box │ │
│  …                     │ │                                     │ │
│ (scrolls inside)       │ └─────────────────────────────────────┘ │
├────────────────────────┴─────────────────────────────────────────┤
│ Downloads as Demo - PI 2027.1 - Roadmap.png      Cancel   Export │
└──────────────────────────────────────────────────────────────────┘
```

- **Layout gallery** on top: one card per layout, its sample image as a thumbnail over its name. A
  card is a radio button. The selected layout's one-line description shows under the gallery.
- **Options** on the left, in a column of fixed width that scrolls inside itself.
- **Preview** on the right: the image is scaled to fit a box that fills the rest of the dialog,
  whatever its shape (a wide roadmap, a tall PBI list). Clicking it still opens it at full size.
- The footer (file name, Cancel, Export) is unchanged.

### 2.2 Options in fixed sections; unused sections fold

The options sit under five section headings, always in the same order. A section the selected
layout uses shows its options, one line each: the label, an ⓘ whose tooltip gives the description
(screen readers get it as the toggle's description), and the switch. A section the layout does not
use at all folds to its heading and one grey line, *Not used by Forecast*, so the column fits
without scrolling and the options that matter are not buried under greyed-out ones. Inside an open
section, an option the layout does not use (PI effort under Forecast) stays, disabled, with its
reason on a short line beneath.

| Section | Option | Layouts |
|---------|--------|---------|
| **General** | Export date | all |
| | PI effort | Roadmap, PBI list, Heatmap, Composition |
| **Sprints & events** | Sprint effort | Roadmap, PBI list |
| | Events | Roadmap, PBI list |
| | Event lines | Roadmap, PBI list — and only with Events on: otherwise disabled, *Turn on Events to draw them* |
| **Roadmap** | Swimlane effort | Roadmap |
| | Center swimlane text | Roadmap |
| **PBI list** | Split by swimline | PBI list |
| | Display the ID | PBI list |
| **Forecast** | Summary panel | Forecast |
| | Provenance tags | Forecast |

A disabled or folded option keeps its value: it is saved with the rest and applies again once a
layout that uses it is selected. The server ignores the options a layout does not use.

### 2.3 Samples

The thumbnails are the sample images rendered by `scripts/export_samples.py` from a demo PI, one per
layout, Forecast included.

For a PI with **no swimlanes**, the four board layouts (Roadmap, PBI list, Heatmap, Composition)
would render an empty frame, so the preview shows their sample instead, as before, with the caption
saying so. **Forecast always previews live**: it does not read swimlanes. Its sprint headers come
from the PI's sprints, the Forecast rows from the team's capacity, Plan reads "—" while nothing is
placed (§2.2 of the forecast spec), and Done comes from the CSV import. With no team serving the
project, the image says *No team serves this project* — true, and seen in the preview before saving.

## 3. The Forecast image

The right-hand part of the modal: the chart over the table, as the modal shows them, light theme.

### 3.1 Always in it

- **Title bar**: `<PI name>: forecast vs plan`, in the title style of the other layouts.
- **Legend**: Planned · Done committed · Done uncommitted · Forecast · Forecast when saved.
- **Chart**: one bar per sprint (planned until the sprint closes, then done committed and
  uncommitted), the forecast line with its value, and the forecast when saved where it differs.
  Planned above the forecast is drawn in orange, as in the modal.
- **Table**: the sprint headers (label, dates, status), one Forecast block per serving team with the
  change since the plan was saved, the PI Planning block (team rows, Plan, Load), the Done block
  (Achieved, Committed, Uncommitted), and the PI column.
- *Save plan again* and the links (*Change window*, *Team Capacity*) are controls, not figures:
  never in the image.

### 3.2 Options

| Option | Default | Effect |
|--------|---------|--------|
| **Export date** | off | *Exported dd.mm.yyyy* in the bottom-right corner, as the other layouts. |
| **Summary panel** | off | The modal's left panel beside the chart: the team, its share and unit, the PI forecast and the PD it comes from (and the figures when saved), Planned, Room left / Over the forecast, and the basis. |
| **Provenance tags** | on | Each block header names its source: *Live*, *Live · change since the plan was saved*, *Saved 03.11.2026 · PI started · by alice*, *Live · last CSV import 08.12.2026 14:32 UTC*. Off, the headers read *Forecast*, *PI Planning*, *Done* alone. *No team serves this project* and *No plan saved* are facts, not provenance: they stay. |

The Done tag gives the import time in UTC (`fmt_stamp`): a file is read away from the browser that
made it, so it cannot use the reader's local time as the modal does.

### 3.3 Several teams

Today a project has at most one serving team (forecast spec §8). The image is built for several
without any change to what is stored or sent:

- The table already draws one Forecast block per team, and the PI Planning block one set of team
  rows per saved team.
- The Summary panel is drawn from a **list** of team summaries; it takes the first one today, as
  the modal does. Showing them all is a rendering change only.
- The options stay booleans: the saved dialog settings (`localStorage`), the query parameters and
  the MCP arguments need no conversion when more teams appear.

## 4. Entry points

- *Toolbox › PNG image…*: the dialog opens on the layout last exported.
- **The forecast modal**: an *Export PNG…* button in its left panel, just above *Team Capacity*
  (at the bottom of the *No team serves this project* panel when there is no team). It closes the
  modal and opens the dialog on the Forecast layout. Every role sees it, as every role exports.

## 5. MCP

`export_pi_png` takes `layout="forecast"` and the two new options, `show_forecast_summary` and
`show_provenance`. It also gains `split_by_swimline` and `show_id`, which the HTTP endpoint already
had but the tool never passed.

---

# Part 2 — Implementation plan

## Step 1 — The renderer (backend)

- `services/rendering.py`: `DataAxes.line(x0, y0, x1, y1, …)`, a segment between two data points
  (solid or dashed), for the planned bar's dashed outline and the uncommitted bar's stripes.
- `services/pi_forecast_png.py` (new):
  - pure ports of the modal's rules (`src/utils/piForecast.ts`): `planning_block`, `live_totals`,
    `load`, `change`, `share_text`, `share_range`, `sum_known`, and the half-up formatters
    (`src/utils/format.ts`);
  - `render_forecast_png(data: PIForecastResponse, pi_name, *, show_summary, show_provenance,
    show_export_date) -> bytes`, drawing from the same `pi_forecast_response` the modal reads, so
    the two cannot disagree;
  - `export_forecast_png(db, pi, …)`, which reads the response and renders it.
- `services/pi_export.py`: `PNGExportOptions` gains `show_forecast_summary = False` and
  `show_provenance = True`; `export_pi_png` hands `layout == "forecast"` to `export_forecast_png`
  before reading any swimlane.
- `services/export_naming.py`: `PNG_LAYOUT_LABELS["forecast"] = "Forecast"`.
- `routes/pis.py`: the two query parameters. Then `scripts/openapi.sh`.

Tests (pytest): the ports against the modal's cases; the endpoint returns a PNG for a running PI
with a saved plan, a draft with no swimlanes, and a project no team serves; each option changes
the image; the file name ends in `Forecast.png`.

## Step 2 — The dialog (frontend)

- `services/pis.ts`: `ExportPNGLayout` gains `'forecast'`; `ExportPNGOptions` gains
  `showForecastSummary` (false) and `showProvenance` (true), sent as query parameters.
- `utils/exportFilename.ts`: `forecast: 'Forecast'`.
- `ExportPNGModal.tsx`, laid out per §2:
  - fixed-size `Dialog.Content`, a flex column: gallery, then options | preview (`flex-1 min-h-0`),
    then the footer;
  - the options as one table of `{ key, label, description, section, layouts }`, rendered in
    order by section; a section with no option for the layout folds, and an unused option in an
    open section is disabled with a reason;
  - a sample shown only for an empty PI *and* a board layout;
  - an `initialLayout` prop, applied each time the dialog opens.
- `PIForecastModal.tsx`: an `onExportPng` prop and the *Export PNG…* button (§4).
- `PIBoardPage.tsx`: the button closes the forecast modal and opens the dialog with
  `initialLayout="forecast"`. Each opening starts from the saved options (and `initialLayout`), so
  what was left unsaved on Cancel is gone, as before.

Tests (Vitest): sections keep their order and fold when unused, a disabled option gives its reason;
Event lines disabled until Events is on; Forecast previews live for an empty PI; the two new options
reach the request and are saved; `initialLayout` selects Forecast; the forecast modal's button calls
`onExportPng` for a reader.

## Step 3 — Samples, MCP, docs, E2E

- `scripts/export_samples.py`: a forecast sample, rendered "today" mid-PI with two closed sprints
  and done items, so the thumbnail has bars, a forecast line and figures.
- `mcp_server/tools/projects.py`: the parameters of §5, and `forecast` in the layout description.
- `spec/specification.md`, `spec/pi-plan-baseline.md`: point here.
- Cypress `export-png.cy.ts`: an unused section folds; the Forecast layout sends
  its parameters; the forecast modal's button opens the dialog on Forecast.
