# The board's tray takes whole features and single stories; MCP deletes only leaves

The PI board has an action tray at its bottom edge. Dragging a story or group card out of a sprint and into the tray offers three drop targets: **Return to feature zone**, **Next PI…** and **Delete…**. Nothing in the feature zone could use the tray. A feature card could only be dragged to another swimlane or to the backlog. A PBI or bug in the zone could only be dragged to a sprint. Its checkbox selection led to "→ Move N PBIs to PI", and the board had no way to delete a story at all.

## The rules

1. **The tray adapts to what is dragged.**
   - A **feature card** gets Backlog · Next PI… · Delete….
   - A **PBI or bug** from the feature zone gets Next PI… · Delete…. It is already in the zone, so there is no Return.
   - A **card** from a sprint gets Return · Next PI… · Delete…, as before.
2. **What is planned stays.** A story is *planned* when it sits on a card in its PI: placed in a sprint, or held by a group.
   - Next PI… on a feature never takes a planned story. The rest goes to a continuation (ADR 0004). If no story is planned and every story goes, the feature itself moves.
   - A planned story moves only with its card. A planned PBI dragged from the feature zone gets neither target; the tray says to use its card.
3. **Next PI… on a feature lists every story.** The unplanned stories that are not done (ADR 0006) start ticked. A done story starts unticked but can be ticked. Planned stories are listed as staying and cannot be ticked. `GET /features/{id}/carry-plan` makes that list and `POST /features/{id}/carry` enforces it, refusing a planned story by name. `split` keeps carrying any stories, planned or not, for the card's own Next PI….
4. **Delete… on a feature names everything it takes.** That is the feature's stories and cards, and each continuation in a later PI with its stories (ADR 0004). The continuations get a warning of their own. The list comes from `GET /features/{id}/deletion-preview`, which reads the same plan the delete runs.
5. **Only an unplanned PBI is deleted from the tray.** A planned one is deleted with its card, from the sprint.
6. **One item per drag.** Dragging a ticked PBI carries that PBI, not the selection. The selection keeps its buttons.
7. **MCP deletes only leaves.** `delete_pbi` is added. `delete_feature` and `delete_swimline` are withdrawn, so that MCP draws the line `spec/teams.md` §8.2.6 already draws for projects, PIs, teams and members. Both remain in the web UI. MCP gains `preview_carry_feature` and `carry_feature_to_pi` (rules 2–3).

## Considered options

**Carry planned stories with their feature.** Rejected. A story placed in a sprint is a plan for this PI. Carrying it would quietly undo that plan, and the board already has a gesture for moving a planned story: dragging its card.

**Delete only this PI's part of a feature with continuations.** Rejected. ADR 0004 makes a feature and its continuations one work item, and a continuation left without its origin is unreachable. The dialog warns instead.

**Multi-select drags.** Rejected for now. One item per drag keeps every drop's effect predictable. The checkbox selection and its buttons cover moving several stories at once.

**Keep `delete_feature` in MCP behind its warning.** Rejected. An agent cannot be shown a warning. MCP is now reachable from Claude.ai and ChatGPT, and a feature with its continuations cannot be retyped in one call. `delete_group` and `delete_pbi` stay, because a card's stories go back to the feature zone and a single story can be recreated.

## Consequences

- A feature can be carried, sent to the backlog or deleted in one gesture from the board. The "← Backlog" and "→ Move N PBIs to PI" buttons stay for keyboard users.
- An agent that used `delete_feature` or `delete_swimline` now gets an unknown-tool error. Deleting a feature or a swimlane is a human act in the web UI.
