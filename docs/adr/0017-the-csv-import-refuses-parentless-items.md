# The CSV import refuses parentless items

Every story and bug belongs to a feature, and every feature to an Epic. A CSV row that breaks this is **set aside**: nothing is created for it, and an item already in the project is not updated. The import lists each one with its reason, so the PO can fix it in Azure DevOps or Jira and import again.

- **What counts as missing or wrong.** A blank `Parent`. A story whose `Parent` is in neither the file nor the project, or names an Epic or a story. A feature whose `Parent` names a feature or a story. A story whose feature is `Removed` in the file and being deleted, or is a new feature that was itself set aside. A feature's `Parent` that is not a known feature or story counts as its Epic: the export without Epic rows can't confirm it.
- **A row without an ID waits too**, once its parent is sound. Nothing could match it on the next import, so taking it would create another copy every time; and a feature without an ID can be nobody's `Parent`. It is listed as "No ID", after any parent problem, so a row with both shows the parent first.
- **A story waiting to become a feature is not promoted.** Promoting deletes the story to free its ID, so the set-aside rows are judged first: a feature row that waits leaves its story exactly as it is, instead of deleting it and creating nothing.
- **The `Parent` column is required.** A file without it is refused, rather than imported with every row set aside.
- **An existing feature that waits for its Epic still takes its stories.** Their parent is real; only the feature's own row waits.
- **The report is the PO's to-do list.** It is never capped or folded away. Each ID links to the tracker when the project has its URL set, and the list can be copied as IDs or downloaded as CSV. It is not stored: the next import reports again whatever is still wrong.
- **The rule lives in the backend** (`services/csv_parents.py`). `frontend/src/utils/needsParent.ts` mirrors it only for the preview's count; the review lists what the backend decided.
- **Outside the CSV import nothing changes.** The API, the forms and MCP already require a feature for every story. Features do not need an Epic there: in the planner an Epic is only a field the import writes.

## Why

The import used to file stories with no parent under a placeholder feature called "Unassigned", and update existing ones where they sat. The PO saw the import succeed, so the gaps in the tracker went unfixed. Meanwhile the placeholder grew, got planned onto boards, and made the project's organisation worse. The rule exists in the trackers; the planner tolerating its breach hid the problem from the one person who can fix it.

## Considered options

**Refuse the whole file.** This is the strictest, but one bad item would hold up every refresh, and the only way through would be editing the CSV by hand, so the planner and the tracker would drift.

**Update existing items, and only refuse to create new ones.** That keeps States moving, but an item whose structure is wrong at the source would keep looking healthy in the planner. Skipping it until it is fixed keeps the pressure where the fix belongs.

## Consequences

- **The "Unassigned" placeholders already in projects** are marked by a migration (`1e44ec03a985`, `features.is_placeholder`), for every feature with no ID titled "Unassigned". From then on the flag, not the title, says what a placeholder is. Project exports and snapshots carry it; files from before it are judged by the same rule as the migration.
- **A story in a placeholder moves out on its own** once a file names its parent, without the re-parenting tick-box, even out of a sprint: nothing was planned under a placeholder that the move could undo. A clear `Iteration Path` then places it again.
- **A placeholder left empty is deleted** by the import, last part first when one was split across PIs.
- **Every sample file names its features' Epics**, as do the backend tests (`EPIC = 900` in their row helpers).
- A project whose tracker has features without Epics imports none of those features until they get one.
