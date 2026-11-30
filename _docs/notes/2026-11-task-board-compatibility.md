# Task board: compatibility and downgrade note

Date: 2026-11-27
Status: prepared for the release that implements
[plan 0006](../planning/0006-approved-task-board-api-and-panel.md). The board is
not in the shipped 0.0.1 build, so this note is not yet user-facing. It records
the approved compatibility rules so the release notes and README are written
once, from decided behavior.

## Why this note exists

Plan 0006 replaces the panel's assignment list with a four-column task board and
stores the board inside the existing per-run team document. Old runs, older
bundles, and damaged documents are all expected cases, and each needs one stated
outcome instead of an improvised one at release time.

## What changes for users

- The panel shows the task board: `todo`, `doing`, `review`, and `done`
  columns, task counts, and stable task IDs. It is read-only; task changes come
  from agent tools, not panel controls.
- A task opens a detail view with its description, assignee, dependency state,
  the current execution ID, and the latest report.
- Blocked work is a text badge on an existing card, not a fifth column.
- Cancelled tasks appear in a separate read-only section.
- Assignments created before the board existed, which have no task, stay
  visible in a separate read-only `Legacy` section until they end. They are
  never converted into tasks automatically.
- No priority, "My tasks" filter, or workstream tags are shown, because their
  data and identity rules are undefined.

## Compatibility with existing runs

- The board is an optional part of the run document. A run written by 0.0.1 has
  no board; it is read as an empty board, and the run keeps working.
- Nothing is migrated in bulk and no task is inferred from assignment text.
- Board identifiers and records never move between runs. A new run starts with
  an empty board.
- The existing team read is unchanged, so a panel or caller built for 0.0.1
  keeps receiving the assignment snapshot it already understands.

## Fail-closed states

| Situation | Stored data | What the user sees | Writes |
|---|---|---|---|
| No board block | unchanged | empty board | allowed |
| Malformed board | preserved | error or stale state | blocked |
| Newer schema version | preserved | error or stale state | blocked |
| Other run's response | unchanged | last valid board, marked stale | none |

An invalid or unavailable response never erases the last valid board without a
visible staleness marker. The panel polls only while it is visible.

## Limits

Limits are rejected at the write boundary; nothing is truncated in storage and
no history is pruned to fit.

| Item | Limit |
|---|---|
| Tasks per run | 200 |
| Dependencies per run | 500 |
| Executions per run | 500 total, 25 per task |
| Serialized board size | 512 KiB |
| Lifecycle events per run | 1,000 |
| Full reports kept per task | 3, older ones become stubs |
| Task title | 200 characters |
| Description and report summary | 4,000 characters each |
| Modified files per report | 100 |
| Test results per report | 50 |
| References per report | 20 |

A retired report is represented by a stub on its execution record: the stub
holds the outcome, submission time, and content hash. The execution record keeps
its own ID, and the latest report is never stubbed.

At the event cap, a write that would add an event fails without a partial
update. An administrator must compact the board before writes resume.

## Downgrade limits

- Board records live in fields an older bundle does not know, so they are
  preserved but ignored. An older bundle shows its assignment list and never
  reconstructs the board.
- If a task is reported while an older bundle is running, that task can stay in
  `doing` after the report; the report itself is not lost. Do not guess the
  task state by hand.
- No downgrade migration is provided. Rolling back after board writes leaves
  task state readable only by a bundle that implements plan 0006.
- Run completion is refused while any task is not `done` or `cancelled`. An
  older bundle does not apply this check.

## Release checklist

Apply only after the implementation lands and the Data & AI domain confirms the
contracts. Owner in brackets.

- [ ] README: describe the task board, the legacy and cancelled sections, and
      read-only behavior. `[TW]`
- [ ] README: add board records to the storage row in "Files and data" and the
      board read to "Permissions". `[TW]`
- [ ] README: replace the board troubleshooting rows with the fail-closed
      states above. `[TW]`
- [ ] README: refresh the documentation table and the model row. `[TW]`
- [ ] CHANGELOG: one `Unreleased` entry with the limits and downgrade limits.
      `[TW]`
- [x] Canonical model, glossary, and read API contract. `[WA]`
      `_docs/model/team-data-model.md` (including its Read API section) and
      `GLOSSARY.md`.
- [ ] Generated team guidance in `TEAM.md`, so agents create a task before
      assigning one. `[SD2, PE]`

## Unresolved contradictions

- `README.md` describes the model document as "the implemented team and
  assignment model", which stops being accurate when the board ships. `[TW]`
- `_docs/team-data-model.md` still treats workstreams as in scope; plan 0006
  defers them to v1.1. It is already marked superseded in the README. `[none]`
