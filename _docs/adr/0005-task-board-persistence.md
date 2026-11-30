# 0005: Persist the task board inside the Team Run document

Status: Superseded for storage, capacity, migration, and concurrency by
[ADR-0007](0007-sqlite-team-run-persistence.md); model and lifecycle decisions
remain accepted
Date: 2026-11-27
Decision owners: Domingo Scisci
Related: [plan 0006](../planning/0006-approved-task-board-api-and-panel.md),
[team data model](../model/team-data-model.md)

ADR-0007 replaces this ADR's storage, capacity, migration, and concurrency
decisions. This ADR's board schema, lifecycle, authority, and read API remain
in force.

## Context

The implemented team model stores one `TeamDocument` under
`team:<rootSessionID>` with the fixed roster, domains, and the latest
assignment per member. The approved plan adds a four-column, ID-based task
board with stable task and execution IDs, dependencies, structured reports,
cancellation, and bounded retention.

The earlier proposal used separate records per board entity. The host storage
API exposes `get`, `set`, `remove`, and `scan`; it has no compare-and-set or
transaction. Separate processes can read and write the same plugin storage key.

## Decision

### Persistence

- Add an optional `board` value to the existing `team:<rootSessionID>`
  document. An absent board is an empty board for a legacy run. A present but
  malformed or unsupported-version board is preserved, exposed as an error
  state, and blocks board writes. `/team` keeps its current contract and must
  not fail because the board is malformed.
- This original KV commit-point decision is superseded by ADR-0007.
- The board carries `schemaVersion: 1` and a monotonically increasing
  `revision`. Every mutation runs inside the writer and writes the next
  revision. Serialization prevents local lost updates; `revision` is a counter,
  not a compare-and-set.
- Board writes are not written to the sensitive permission audit. Task
  lifecycle events are a separate, capped board event log.

### Schema (v1)

```ts
type BoardSchemaVersion = 1
type TaskStatus = "todo" | "doing" | "review" | "done" | "cancelled"
type ExecutionStatus =
  | "pending_ack" | "started" | "concluded" | "interrupted"
type ReportOutcome = "completed" | "partial" | "blocked"

type ExecutionReport = {
  summary: string
  outcome: ReportOutcome
  filesModified: string[]
  tests: Array<{ name: string; result: "passed" | "failed" | "not_run" }>
  references?: string[]
  submittedAt: string
}

type ReportStub = {
  stub: true
  outcome: ReportOutcome
  submittedAt: string
  hash: string
}

type Task = {
  id: string              // TASK- plus six lowercase hex
  runId: string
  title: string
  description: string
  status: TaskStatus
  assigneeMemberId?: string
  creatorMemberId: string
  createdAt: string
  updatedAt: string
  cancelledAt?: string
  cancelledByMemberId?: string
  cancelledReason?: string
}

type TaskExecution = {
  id: string              // EXEC- plus six lowercase hex
  runId: string
  taskId: string
  memberId: string
  transportId: string     // assignment UUID, correlation only
  status: ExecutionStatus
  createdAt: string
  startedAt?: string
  endedAt?: string
  interruptedReason?: string
  report?: ExecutionReport | ReportStub
}

type Dependency = { taskId: string; blockedByTaskId: string }

type TaskEvent = {
  id: string
  type:
    | "created" | "assigned" | "acknowledged" | "blocked"
    | "reported" | "accepted" | "reworked" | "reassigned"
    | "interrupted" | "cancelled" | "dependency_added"
    | "dependency_removed"
  taskId: string
  executionId?: string
  actorMemberId: string
  at: string
  detail?: string
}

type Board = {
  schemaVersion: BoardSchemaVersion
  revision: number
  tasks: Task[]
  dependencies: Dependency[]
  executions: TaskExecution[]
  events: TaskEvent[]
}
```

Derived values are never persisted: `Task.report` (latest execution report),
dependency readiness, blocked badges, counts, and the current execution.

### Identity and limits

- Task IDs are server-generated, immutable `TASK-` plus six lowercase hex
  characters, collision-checked within the run. Agents do not supply canonical
  IDs.
- Execution IDs are server-generated, immutable `EXEC-` plus six lowercase hex
  characters. Assignment UUIDs remain transport correlation IDs;
  `TeamMember.assignment.executionId` links the two records.
- Caps: 200 tasks, 500 dependencies, 500 executions total and 25 per task,
  1,000 lifecycle events, and 512 KiB serialized board. Reject at a cap without
  pruning.
- Text: title 200, description 4,000, report summary 4,000, 100 modified files,
  50 test results, 20 references. The unit of these counts (code points or
  UTF-16 units) is unresolved and must be fixed before the limits are tested.
- Keep the latest three full reports per task; older reports become immutable
  stubs with execution ID, outcome, submitted time, and content hash.

### Lifecycle

- Create a task as `todo`. `create_task` may set an assignee without
  dispatching; a Domain Lead must provide an in-domain assignee.
- `assign_task` requires an existing `taskId`, moves the task to `doing`,
  creates an execution as `pending_ack`, and links the member assignment to the
  task and execution. Dispatch is a side effect with no delivery marker: persist
  one pending intent, send one prompt, and treat the acknowledgment as the only
  proof that the attempt was delivered and started. The host exposes no delivery
  query and no idempotency key, so a failed or uncertain dispatch is never
  resent automatically; it stays visibly `pending_ack` for the Lead to reconcile
  with an authorized interrupt or reassignment.
- Acknowledgment moves the execution to `started` and writes `startedAt`. A
  blocked acknowledgment, in the same write, interrupts the pending execution,
  frees the member, keeps the task `doing`, and leaves a visible blocked badge.
- A report concludes the execution, attaches the report, and moves the task to
  `review`. `partial` and `blocked` remain report outcomes, not task states.
- Review accepts only when the latest report outcome is `completed`; it moves
  the task to `done`. Rework moves it back to `doing` and requires a new
  assignment.
- Reassignment interrupts the previous active execution and starts a new
  attempt in the same write. Retries always create a new execution.
- Interruption ends an active execution without a report. Cancellation is a
  terminal task state with an actor and reason; an active execution must be
  interrupted first.
- Only the Team Lead may hard-delete a task, and only when it has no execution
  history and no incoming dependency. Remove its outgoing edges and task-scoped
  events in the same write.
- A dependency means blocked by. Readiness is derived: the prerequisite must be
  `done` with a latest report outcome `completed`. Cancelled prerequisites do
  not satisfy dependencies. No dependency override exists: plan 0006 names one,
  but overrides were not approved; a dependency is removed and re-added, which
  is recorded as `dependency_removed` and `dependency_added`.
- `complete_team` is rejected while any task is `todo`, `doing`, or `review`.

### Authority

- Team Lead: create, assign, review, interrupt, cancel, and delete across the
  run; may create unassigned tasks.
- Domain Lead: create with an in-domain assignee; assign, review, interrupt,
  and cancel only when the task assignee is in the domain; no mutation of an
  unassigned task.
- Assignee: acknowledge and report only its own active execution.
- Other members: read-only task list/detail.
- The panel is read-only.
- Self-review is not excluded here: whether a member who is also an authorized
  reviewer may review its own execution is unresolved and must be decided
  before release.

### Tool contract

- Agent-facing inputs carry a `taskId`, never an execution or assignment
  identifier. The plugin derives the assignment UUID and the `EXEC-` execution
  ID server-side and returns them only as correlation data.
- `create_task` accepts an optional description and may set an assignee without
  dispatching. `assign_task` requires an existing `taskId`.
- `acknowledge_task` and `report_task` take the task ID; the caller's active
  assignment for that task is resolved from the session.
- A blocked acknowledgment interrupts the pending execution and frees the
  member in the same write; the task stays `doing`.
- `interrupt_task` leaves the task `doing`, never `todo`. Cancellation requires
  an explicit prior interruption and rejects while an execution is active.
- There is no dependency-override path.

### Read API

- Keep `/team` byte-compatible.
- Extend `GET /v1/sessions/:id/board` additively with top-level
  `schemaVersion: 1`, `run`, compact `tasks[]`, and `tasksTruncated`. Keep the
  existing `members[]` assignment snapshot and boolean `truncated` for
  compatibility. Do not query member sessions for live status; the board does
  not serve agent activity. Invalid or unsupported persisted boards return 503
  and block board writes; an absent board is a valid empty board.
- Add `GET /v1/sessions/:id/tasks/:taskId` for the opened task: the task card,
  top-level description, dependencies with status, and the current execution
  with its report. Prior executions stay persisted but are not rendered in v1.
- The service forwards only exact, authenticated `GET` paths. Reject query
  strings, trailing slashes, encoded/traversal segments, and nested paths. Cap
  the upstream response body and normalize upstream 5xx bodies.

### Historical release gates

1. **Cross-process serialization was unverified when this ADR was written.**
   ADR-0007 replaces that persistence decision; its runtime and path gates
   remain open.
2. **Host storage capacity was unverified.** The 512 KiB board cap was
   specified; the former KV limit is not the SQLite capacity gate.
3. **Dispatch has no delivery guarantee.** The host prompt API has no idempotent
   operation key and no delivery query. Persist one pending intent, send one
   prompt, and treat the acknowledgment as the only proof of delivery and start.
   Never resend an uncertain dispatch automatically, and do not claim a delivery
   marker or automatic reconciliation: the attempt stays pending for Lead
   reconciliation.

## Consequences

- One document write per transition; the whole run document is rewritten, which
  is acceptable at the capped board size.
- `/team` remains stable and legacy runs stay readable.
- An old bundle can leave a task in `doing` after reporting assignment
  completion; this downgrade limitation must be documented, not repaired by
  guessing.
- The board is read-only in the panel; all mutations are explicit agent tools.
- Persistence release gates are defined by ADR-0007; dispatch guarantees above
  remain applicable.

## Validation

- Core and tool tests cover normalization, IDs, transitions, authority,
  dependencies, caps, retention, cancellation, deletion, and dispatch
  uncertainty.
- `/board` tests assert zero live member-session reads.
- The full suite, extension build/check, bundle parity, and live desktop
  validation remain required before release; this ADR does not authorize a
  commit or deployment.
