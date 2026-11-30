# Team Data Model

## Purpose and status

This document is the canonical model for a Team Run, its members, and its
Board. The [glossary](../../GLOSSARY.md) defines the canonical terms.

The Board contract is approved in
[plan 0006](../planning/0006-approved-task-board-api-and-panel.md).
Implementation status by area:

| Area | Status |
|---|---|
| Team Run, TeamMember, embedded session, Domain | Implemented |
| Assignment handshake | Implemented; `taskId` and `executionId` are approved extensions |
| Board block, Task, TaskExecution, Dependency, Task event | Approved |
| Board tools and read contract | Approved |

Where this document and an older document disagree, this one is canonical for
the board. The earlier proposal in
[_docs/team-data-model.md](../team-data-model.md) is superseded and kept as
history.

## Boundary

A **Team Run** is one activity rooted in a main OpenCode session. Its team,
session state, domains, and board belong to that run. A later run receives a
separate board; teams, tasks, and IDs are not reused across runs.

The **Board** is the work-planning part of the run: its tasks, dependencies,
executions, and task lifecycle events. It is not a separately persisted entity
and has no storage key of its own; it is the optional `board` block inside the
run document.

OpenCode remains the source of the full conversation and event history.
Orchestra stores the current session state and the board information needed to
coordinate work, rather than duplicating the OpenCode event log.

## Entities

### TeamRun

- `id`: stable run identifier. The run identity is also the suffix of the
  storage key, so the lead session ID and the run are one-to-one.
- `leadMemberId`: the Team Lead's member ID; it does not change during the run.
- `createdAt`: creation time.
- `originalAgent`: the agent role to restore when the run is completed.
- `savedTeamId`: the `.team.yml` team the run was activated from, when present.

The complete roster, names, roles, acronyms, session identities, and hierarchy
are created with the run and remain fixed for its lifetime. A different team
structure requires a new run.

### TeamMember

- `id`: stable member identifier within the run.
- `runId`: owning run.
- `name`: display name within the team.
- `acronym`: required short name, unique within the run.
- `role`: selected OpenCode agent role.
- `session`: the member's single embedded OpenCode session:
  - `id`: OpenCode session ID, unique within the run.
  - `parentSessionId`: parent OpenCode session ID, when present.
  - `status`: latest observed execution state: `started`, `concluded`, or
    `interrupted`. This is not a terminal session state; a later execution in
    the same session may change it again.
  - `updatedAt`: time the latest observed execution event was applied.
- `assignment`: the member's current dispatch and acknowledgment handshake,
  when present. See [Assignment](#assignment).

The session tree is the canonical team hierarchy. A member's parent is derived
by resolving `session.parentSessionId` to another member's `session.id`; do not
persist a second, independently editable member-parent relationship.

### Assignment

`TeamMember.assignment` is the dispatch and acknowledgment handshake only. It
is never rendered as task status and is never the source of task identity.

- `id`: assignment UUID. It is a transport correlation ID: it links the
  dispatch, the acknowledgment, and the execution, and it is not a task or
  execution identifier. Agents never supply it.
- `taskId`: the task being dispatched. Required for every new assignment.
- `executionId`: the execution created by the dispatch. Required for every new
  assignment.
- `assignedByMemberId`: the Team Lead or Domain Lead who dispatched the work.
- `task`: free-text instructions. Present only on legacy assignments written
  before the board existed; required when `taskId` is absent.
- `status`: `pending_ack`, `started`, `blocked`, or `completed`.
- `createdAt` and `updatedAt`: assignment timestamps.
- `summary`: required for `blocked` or `completed`; the reason or final result.

Only one active assignment (`pending_ack` or `started`) may exist per member.
A terminal assignment (`blocked` or `completed`) is replaced by the next
dispatch. A blocked assignment ends the handshake and, in the same write,
interrupts its pending attempt, so the member is free for new work; the task
keeps its blocked badge. A **legacy assignment** is one without `taskId`; it
stays visible in a read-only panel section until terminal and is never converted
into a task.

### Domain

- `id`: stable domain identifier within the run.
- `runId`: owning run.
- `name`: responsibility area.
- `leadMemberId`: Domain Lead.
- `memberIds`: members participating in the domain.

Domains describe people and responsibilities. Domain membership is the scope
for Domain Lead authorization; see [Authority](#authority).

### Board

The `board` block is optional in the run document.

- `schemaVersion`: integer, `1` for this contract.
- `revision`: integer, incremented by every write that changes board state.
- `tasks`: Task records.
- `dependencies`: Dependency records.
- `executions`: TaskExecution records.
- `events`: Task event records. Bounded and never rendered in v1.

Workstreams, priorities, and any grouping field are out of scope for v1 and
must not be persisted.

### Task

- `id`: immutable `TASK-` plus six lowercase hexadecimal characters, unique
  within the run. Generated by the server; agents reference it but never
  supply it.
- `runId`: owning run.
- `title`: required, at most 200 characters.
- `description`: optional, default empty, at most 4000 characters.
- `status`: `todo`, `doing`, `review`, `done`, or terminal `cancelled`.
- `assigneeMemberId`: team member assigned to the next execution, when one is
  assigned. Cleared when an execution concludes or is interrupted; execution
  history, not the assignee field, records who performed prior work.
- `creatorMemberId`: the member who created the task.
- `createdAt` and `updatedAt`: task timestamps.
- `cancelledAt`, `cancelledByMemberId`, `cancelledReason`: required when the
  status is `cancelled`; absent otherwise.

A created task with an assignee has ownership only. Creating it does not
dispatch work and does not create an execution.

`Task.report` is not stored. The latest report is derived from the executions of
the task; see [Report derivation](#report-derivation).

### TaskExecution

- `id`: immutable `EXEC-` plus six lowercase hexadecimal characters, unique
  within the run, distinct from the task ID.
- `runId`: owning run.
- `taskId`: the task being attempted.
- `memberId`: the agent performing the attempt.
- `transportId`: the assignment UUID that dispatched this attempt. Correlation
  only; it is not an identity.
- `status`: `pending_ack`, `started`, `concluded`, or `interrupted`.
- `createdAt`: dispatch time.
- `startedAt`: acknowledgment time; absent until the execution starts.
- `endedAt`: terminal time; absent while active.
- `interruptedReason`: optional; present when an authorized actor interrupted
  the attempt.
- `report`: this attempt's full report or its retained stub.

Exactly one of the two report forms may be present, and only on a concluded
execution. An interrupted execution never carries a report: a report is what
concludes the attempt. Retrying a task creates a new execution and preserves the
earlier ones. An agent and a task can each have at most one active execution
(`pending_ack` or `started`) at a time.

Concluding an execution submits the task for review. It does not mark the task
`done`.

### Execution report

- `summary`: required, at most 4000 characters. For `partial` or `blocked`,
  name the remaining work or the blocking issue.
- `outcome`: `completed`, `partial`, or `blocked`.
- `filesModified`: array of paths, default empty, at most 100 entries.
- `tests`: array of checks, each with `name` and `result` (`passed`, `failed`,
  or `not_run`), default empty, at most 50 entries.
- `references`: optional array of inert strings, at most 20 entries.
- `submittedAt`: submission time.

A full report carries no hash of itself. The hash belongs to the stub that
replaces a retired report.

`outcome` describes the attempt, not the task's workflow status.

### Report stub

When a task keeps more than three full reports, the oldest full reports are
replaced by a stub. A stub is immutable and has the shape
`{ stub: true, outcome, submittedAt, hash }`. It is stored on its execution
record, so the execution ID is the record's own identifier and is not repeated
inside the stub.

`hash` is the lowercase hex SHA-256 over the canonical JSON of the retired
report body, with sorted keys and no whitespace.

The latest report of a task is never stubbed, and a report whose outcome is
`completed` is the evidence the completion gate reads.

### Dependency

- `taskId`: the blocked task.
- `blockedByTaskId`: the prerequisite task.

A dependency means only "blocked by". Readiness is derived, never persisted.
A task is ready when every prerequisite is `done` and its latest report outcome
is `completed`. A cancelled prerequisite does not satisfy a dependency.
Dependents stay blocked until an authorized actor removes or replaces the edge.

Dependencies must be unique as a pair, must reference tasks in the same run,
must not point at themselves, and must not form a cycle.

### Task event

- `id`: generated identifier, unique within the run.
- `taskId`: the task the event belongs to.
- `type`: `created`, `assigned`, `acknowledged`, `blocked`, `reported`,
  `accepted`, `reworked`, `reassigned`, `interrupted`, `cancelled`,
  `dependency_added`, or `dependency_removed`.
- `actorMemberId`: the member who caused the event.
- `at`: event time.
- `executionId`: the attempt the event refers to, when it refers to one.
- `detail`: optional bounded text, at most 500 characters. A cancellation
  reason and a rework note are copied here.

Plan 0006 names `dependency_override` among the event types. Overrides were not
approved: the Team Lead's decision of 2026-11-27 removed the type and the path.
A dependency is removed and re-added, recorded as `dependency_removed` and
`dependency_added`.

Task events are board provenance and are separate from the sensitive permission
audit in [ADR 0003](../adr/0003-native-permission-and-audit.md). Deleting a task
removes its task-scoped events in the same write; no event outlives its task.

## Relationships

```text
TeamRun
├── TeamMember ── embedded session.parentSessionId ──> TeamMember.session.id
├── Domain ── leadMemberId / memberIds ──> TeamMember
└── Board
    ├── Task ── assigneeMemberId ──> TeamMember
    │   ├── Dependency ── blockedByTaskId ──> Task
    │   ├── TaskExecution ── memberId ──> TeamMember
    │   └── Task event ── actorMemberId ──> TeamMember
    └── TeamMember.assignment ── taskId / executionId ──> Task / TaskExecution
```

Every referenced member, task, and execution must belong to the same run as the
record that references it.

## Persistence shape

Store one JSON document per Team Run in OpenCode plugin storage under
`team:<leadSessionID>`. The document holds TeamRun, TeamMember records with
their embedded sessions and current assignments, Domain records, and an
optional `board` block.

Do not shard the board into per-record keys. The storage API exposes only
get, set, and remove, so separate keys could not be listed, migrated, or
removed with the run, and a crash between two keys would leave a state that no
reader can validate.

Rules:

1. Every transition is one `storage.set` of the whole document. A transition
   that changes a task, its execution, the member assignment, and an event is a
   single write. Never split it.
2. Run every TeamDocument read-modify-write mutation in one SQLite
   `BEGIN IMMEDIATE` transaction. Read and validate the latest document,
   apply the operation, then atomically write the document and increment its
   persistence revision. A board mutation also increments the board revision;
   a session-status-only mutation does not. SQLite serializes writers across
   processes, so each authorized writer validates against the latest committed
   state. Cross-process lost-update and recovery tests are release gates.
3. An absent `board` is a valid legacy state and normalizes to an empty board.
   A present but malformed block is reported as `invalid_board`, and a
   `schemaVersion` above the supported one as `unsupported_board`. In both cases
   the block is preserved byte-for-byte and every board write, including
   `complete_team`, is refused until an administrative repair. Every write path
   must abort before mutation, because a whole-document write re-serializes from
   memory and would otherwise destroy the preserved bytes. `/team` keeps its
   contract and must not fail because the board is malformed.
4. Never rewrite a legacy document just to add an empty board. The first board
   mutation writes the normalized block.

After a plugin restart, the last persisted status may be stale if an event was
missed. Before relying on a session for live work, verify that OpenCode accepts
continuation of the existing session ID; the stored status alone does not
establish that.

## State transitions

```text
Task:       todo -> doing -> review -> done
                     ^          |
                     |          ├─ assign_review_task keeps it in review
                     |          └─ review_task rework returns it to doing
                     └─ assign_task on a doing task starts a new attempt
            any non-terminal -> cancelled
            (done and cancelled are terminal)

Execution:  pending_ack -> started -> concluded
                    └─────────────────> interrupted
            a blocked acknowledgment interrupts the pending attempt

Assignment: pending_ack -> started -> completed
                        └-> blocked
            interrupted or replaced on the next dispatch

Session:    started -> concluded
                  └-> interrupted
            a later execution may set it to started again
```

| Operation | Task | Execution | Assignment |
|---|---|---|---|
| `create_task` | new `todo` | none | none |
| `assign_task` on `todo` | `doing` | new `pending_ack` | new `pending_ack` |
| `assign_task` on `doing` | `doing` | active becomes `interrupted` (if any); new `pending_ack` | replaced |
| `assign_review_task` on `review` | `review` | new `pending_ack` | new `pending_ack` |
| `acknowledge_task` `started` | unchanged | `started`, `startedAt` | `started` |
| `acknowledge_task` `blocked` | unchanged | `interrupted`, `endedAt` | `blocked` |
| `report_task` | `review` | `concluded`, `endedAt`, report | `completed`; assignee cleared |
| `review_task` `accept` | `done` | unchanged | unchanged; assignee cleared |
| `review_task` `rework` | `doing` | unchanged | unchanged; assignee cleared |
| `interrupt_task` | unchanged | `interrupted`, `endedAt` | blocked; assignee cleared |
| `cancel_task` | `cancelled` | unchanged; requires no active execution | unchanged; assignee cleared |
| `delete_task` | removed | none may exist | none |

`complete_team` is refused while any task is in `todo`, `doing`, or `review`.
Every task must reach `done` or `cancelled` first. Only the Team Lead may
complete the run.

`report_task` requires a `started` execution. It concludes that execution and
clears the assignee; the task stays in `review` until a task manager acts. A
completed work report may be handed to a Reviewer with `assign_review_task`.
That dispatch creates a new execution and sets the Reviewer as assignee while
keeping the task in `review`; acknowledgment and report do not change that
status. The Reviewer uses `report_task` to submit findings; the task manager
then accepts or requests rework with `review_task`.

A blocked acknowledgment is not a report: it interrupts the pending attempt,
clears the assignee, and leaves a blocked badge. An interrupted task stays in
its current non-terminal status with no active execution until it is reassigned
or cancelled; the lifecycle has no transition to `todo`.

`cancel_task` requires that no execution is active: an active attempt must be
interrupted first, so cancellation never discards one. It requires an authorized
actor and a reason, and its status is terminal.

Session success is not a task result. Only `report_task` concludes an execution.

## Report derivation

For a task, the latest report is the report of the execution with the greatest
`submittedAt`; ties are broken by execution `id`. The latest report is absent
when no execution of the task has a report.

The completion gate reads this derived report. Do not persist a second copy on
the task: a stored copy introduces a state that can disagree with the execution
and cannot be repaired in one write.

## Authority

Authorization is run-scoped and derived from the document, never from panel
visibility or from text in a prompt.

| Operation | Team Lead | Domain Lead | Assignee | Other members |
|---|---|---|---|---|
| `create_task` without assignee | allowed | denied | denied | denied |
| `create_task` with assignee | any member | assignee in own domain | denied | denied |
| `assign_task` | task in `todo` or `doing`, any member | task scope is in own domain, and target is in own domain | denied | denied |
| `assign_review_task` | task in `review`, any member with a completed latest report | task scope is in own domain, and target is in own domain | denied | denied |
| `acknowledge_task` | only own execution | only own execution | own execution | denied |
| `report_task` | only own execution | only own execution | own execution | denied |
| `review_task` | any task | assignee in own domain | denied | denied |
| `interrupt_task` | any task | assignee in own domain | denied | denied |
| `cancel_task` | any task | assignee in own domain | denied | denied |
| `delete_task` | allowed | denied | denied | denied |
| `add_dependency`, `remove_dependency` | any task | assignee in own domain | denied | denied |
| `list_tasks`, `get_task` | allowed | allowed | allowed | allowed |

A Domain Lead's task scope is derived from the current assignee, or from the
latest execution's member when the task is between executions. A task with
neither an assignee nor an execution is managed by the Team Lead only. Review
handoffs cannot assign the same member who performed the latest execution.

Whether a member who is also an authorized reviewer may review its own
execution is unresolved; see [Open questions](#open-questions).

## Agent-facing contract

Board tools:

| Tool | Arguments | Purpose |
|---|---|---|
| `create_task` | `title`, `description?`, `assignee?` | Create a task, optionally with an assignee; never dispatches |
| `assign_task` | `taskId`, `agent` | Dispatch to a member; creates the execution and assignment |
| `assign_review_task` | `taskId`, `agent` | Assign and dispatch a Reviewer while preserving task status `review` |
| `acknowledge_task` | `taskId`, `status`, `summary?` | `started`, or `blocked` with a summary; task must match the caller's assignment |
| `report_task` | `taskId`, `outcome`, `summary`, `filesModified?`, `tests?`, `references?` | Persist the caller's execution report and notify the assigner with only task ID and outcome |
| `review_task` | `taskId`, `decision`, `summary?` | `accept` to `done` (latest outcome must be `completed`), or `rework` to `doing` |
| `interrupt_task` | `taskId`, `reason` | Stop an active attempt without a report |
| `cancel_task` | `taskId`, `reason` | Terminate a task |
| `delete_task` | `taskId` | Remove a task with no history and no incoming dependency |
| `add_dependency` | `taskId`, `blockedByTaskId` | Declare that `taskId` is blocked by `blockedByTaskId` |
| `remove_dependency` | `taskId`, `blockedByTaskId` | Remove that blocking edge |
| `list_tasks` | `status?`, `assignee?` | Read compact task cards |
| `get_task` | `taskId` | Read one task with its dependencies and latest report |

The server derives the execution from the caller's session and the task: the
caller's active execution for that task, or, when a report retry arrives after
the execution concluded, the caller's latest concluded execution for that task.
An agent never supplies an execution ID.

`report_task` stores the complete report in the execution before notifying the
assigner. The notification is a synthetic message containing only the task ID
and outcome; read report details with `get_task`. An identical report retry is
idempotent and does not send a second notification.

An agent supplies a task ID where a tool requires one. It never supplies an
execution ID or the assignment UUID: both stay server-side. The server generates
every canonical ID and an agent cannot choose one.

Rejections fail with a `BoardError` carrying a stable lowercase snake_case
code, and nothing is applied. The message names the code, the reason, and the
unchanged state:

```text
invalid_board, unsupported_board, not_found, unauthorized,
invalid_transition, cap_reached, active_execution, no_active_execution,
dependencies_unresolved, report_conflict, task_terminal,
duplicate_id, dependency_self, dependency_cycle, dispatch_pending
```

Not every rejection is a `BoardError`: a missing active team, a non-member
session, and the run-completion guard fail with a plain message.

Dispatch rules:

1. Dispatch is one write, then one send. Persist the pending intent — the
   assignment, the `pending_ack` execution, and the task in `doing` — in a
   single `storage.set`, then send exactly one prompt.
2. The prompt is a side effect with no delivery marker. The acknowledgment is
   the only proof that the attempt was delivered and started; the host exposes
   no delivery query and no idempotency key, so an unacknowledged attempt is
   unconfirmed.
3. Never resend an uncertain dispatch, including after a restart. The attempt
   stays `pending_ack` and visibly pending until an authorized actor interrupts
   or reassigns it. There is no automatic reconciliation and no persisted
   dispatch-state field. In-process rollback is not crash-safe.

Report idempotency: a retry for the same task with an identical payload returns
the recorded result, does not create a new execution or event, and does not
increment `revision`. A retry with a different payload, or a second report
after the execution concluded, fails with `report_conflict`.

## Limits and retention

Collection and size limits, enforced at the write boundary and rejected rather
than truncated:

| Limit | Value |
|---|---|
| Tasks per run | 200 |
| Dependencies per run | 500 |
| Executions per run | 500 |
| Executions per task | 25 |
| Serialized board | 512 KiB |
| Task events per run | 1000 |
| Title | 200 characters |
| Description | 4000 characters |
| Report summary | 4000 characters |
| Modified files per report | 100 |
| Test results per report | 50 |
| References per report | 20 |
| Cancel reason | 500 characters |

Retention: keep the latest three full reports per task; older reports become
stubs. Never prune executions, dependencies, or task records to make room.
At a cap, reject the write with `cap_reached`; a verified administrative
compaction is required before writes resume. Never prune silently.

Per-item bounds are enforced by the tool schema and again at the write boundary,
and are rejected with `cap_reached` rather than truncated: a modified file path
500 characters, a test name 200, a reference 1000, a cancel reason 500, and a
task event detail 500. The unit of every character count (code points or UTF-16
units) is unresolved; see [Open questions](#open-questions).

## Read API

The panel reads a projection; it never reads plugin storage.

- `GET /v1/sessions/:id/board` extends the existing response additively:
  `active`, `run`, `schemaVersion`, `tasks` (compact cards), `tasksTruncated`,
  and the unchanged `members` snapshot with its boolean `truncated`.
  A task card carries `id`, `title`, `status`, `assigneeAcronym`, and the
  derived `blocked` badge with its reason (`ack` or `report`); dependency
  detail belongs to the task detail read. Cancelled tasks are part of `tasks`;
  the panel renders them in a separate read-only section, not as a fifth
  column.
- An absent board is a valid empty board. An invalid or unsupported persisted
  board returns 503 and blocks board writes; the panel keeps the last valid
  board and marks it stale.
- `GET /v1/sessions/:id/tasks/:taskId` returns the task card, its description,
  dependencies with their statuses, and the current execution with its report.
- `/team` is unchanged. `/board` must not read member sessions, so it returns
  no live `busy`, `idle`, or `unknown` status.
- A response carries the run identity and schema version; the panel discards a
  response for another run or an unsupported version and shows a stale state.
- The service forwards only exact, authenticated `GET` paths. It rejects query
  strings, trailing slashes, encoded or traversal segments, and nested paths,
  caps the upstream response body, and normalizes upstream 5xx bodies.
- Everything is bounded and every truncation is visible.

The derived blocked badge is `ack` when a `doing` task has a blocked
acknowledgment, and `report` when a `review` task's latest report outcome is
`blocked`. It is a badge, not a fifth status.

## Migration and compatibility

- A document written before the board has no `board` block. It remains valid
  and readable; board reads return an empty board.
- Legacy assignments remain visible in a read-only section until terminal. They
  are never converted into tasks, and no synthetic task ID is created.
- New `assign_task` calls require an existing `taskId`. Free text is not turned
  into a task; the caller creates one explicitly first.
- A legacy assignment keeps the assignment-based acknowledgment and report path
  until it reaches a terminal status. It gets no task and no synthetic
  execution, and it is never converted.
- An older bundle may report an assignment as completed without moving its
  task out of `doing`. This downgrade limitation is documented rather than
  guessed at by a reader.
- Unknown fields are preserved by the whole-document write, so a newer document
  is not damaged by an older writer, but an older writer does not enforce the
  new invariants.

## Open questions

- Whether `list_tasks` and `get_task` expose other members' tasks by default is
  settled as team-wide; a narrower scope would need a new decision.
- Whether a task in `done` can be reopened is not defined; v1 treats `done` as
  terminal.
- The character-count unit for the 200 and 4000 limits is undefined: code points
  and UTF-16 units differ for non-BMP text.
- The 500-character bounds on a cancel reason, a task event `detail`, a file
  path, a test name, and a reference are defaults chosen for bounded storage,
  not settled plan limits.
- A member who is also an authorized reviewer can review its own execution;
  the authority matrix does not exclude self-review.
- A malformed or newer board blocks `complete_team`, so the run cannot be closed
  in-band while its bytes must be preserved. The plan needs a sanctioned escape
  hatch, such as an explicitly confirmed close that deletes the run document.
- The production database path, maximum serialized TeamDocument size, and
  cross-process transaction/recovery behavior must be verified before release.
  If any cannot be demonstrated, the persistence design stops for a different
  primitive.
