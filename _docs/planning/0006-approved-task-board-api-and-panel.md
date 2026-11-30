# 0006-approved-task-board-api-and-panel

- Status: Done; SQLite for new teams, no legacy migration
- Owner: Team Lead
- Created: 2026-11-27
- Related issues: none
- Related plans: none

## Steps

- [x] Resolve the product, API, and persistence decisions in the grill.
- [x] Approve the plan and its domain-owned implementation assignments.
- [x] Implement the board model, plugin APIs, service projection, and panel.
- [x] Implement SQLite persistence, runtime/path guards, and the synthetic
      atomic importer.
- [x] Complete independent review and synthetic/full regression tests.
- [x] Demonstrate release readiness for new SQLite teams: supported runtime,
      private persistent path, regression checks, and user approval. Do not
      migrate legacy teams.
- [x] Complete live panel smoke for populated task cards/details, polling, and
      cleanup of temporary tasks.
- [x] Verify one live dispatch, acknowledgment, and report through Review using
      a roster agent with task-tool access.
- [x] Exclude the read-only Explore agent from team rosters in the panel and
      plugin validation.
- [x] Verify two concurrent task assignments to distinct team members.

## Latest live-panel evidence

- **2026-11-28, user-provided OpenChamber screenshots:** after removing the
  stable extension, Orchestra Dev reported `Live · every 5 s`. The Team tab
  showed the saved Development Team as active and an allowed activation audit
  entry. The Tasks tab loaded the empty-board state and all four status columns
  with zero tasks. This confirms service connectivity and empty-board rendering
  in that session.
- The user then created two unassigned smoke tasks. The first appeared with its
  full ID and detail fields; the second appeared in the board after polling,
  updating the To Do count to two. Both temporary tasks were deleted and the
  board returned to empty. This verifies card/detail rendering, polling, and
  cleanup in the live session.
- The first live dispatch smoke created `TASK-8a0586` and assigned it to
  Explore. The agent returned the requested read-only result, but the task
  remained `pending_ack` because no `acknowledge_task` or `report_task` event
  was recorded; the panel correctly kept it under In Progress. The assigned
  child was then asked to record its own acknowledgment and structured report,
  but reported that those tools were unavailable in its session. The OpenCode
  2.2.6 built-in Explore profile confirms the cause: it denies all tools by
  default and allows only read/search operations; it does not allow Code Mode
  `execute` or the namespaced Orchestra task tools. Orchestra's dispatch prompt
  requires those tools for acknowledgment/reporting. This is an agent tool
  visibility/permission mismatch, not a panel polling problem. Do not report on
  the child's behalf. The pending Explore execution was interrupted, then the
  same task was assigned once to Software Architect. The child recorded its
  acknowledgment and completed report; `get_task` confirmed Review and the
  expected README H1, with no file changes or commands. This verifies one
  dispatch-to-review path for a tool-enabled roster agent. The task remains in
  Review pending Team Lead acceptance. The panel now omits built-in Explore
  from participant choices, and plugin validation rejects it even when a
  caller bypasses the panel; focused regression tests pass. The live
  multi-assignment smoke created `TASK-2e3b2c` for Git Workflow Master and
  `TASK-57562c` for Technical Writer in parallel. Both assignees recorded
  acknowledgment and completed reports; `get_task` confirmed both executions
  concluded and both tasks in Review. The checks confirmed the README H1
  (`dassiIngest`) and AGENTS H1 (`# AGENTS.md`), with no file changes or extra
  dispatch. Both reviews remain unaccepted.
- ADR-0008 replaces the proposed cutover with new SQLite teams only.
  Legacy KV teams remain unchanged; SQLite release checks remain open.

## Local release verification (2026-11-29)

- The source test suite passes: 300 tests across 22 files. The local Bun
  CLI reports 1.2.15 and a direct `node:sqlite` import fails with "No such
  built-in module". SQLite tests that use `storeOrSkip` return without
  exercising database behavior when the module is unsupported. A green
  suite alone does not establish the OpenCode host runtime SQLite gate.
- A package with isolated QA identity (`opencode-orchestra-qa-e77d4a`,
  panel `orchestra-qa-e77d4a`, data directory `Orchestra QA e77d4a`) was
  built under the approved temporary folder. It contains the SQLite plugin,
  panel, and service bundles and passed `openchamber-guest-check`, static
  bundle assertions, and `node --check`. It was installed by the user from
  that folder for a synthetic smoke test; it was not released or copied over
  the stable extension.
- The temporary plugin bundle passed 71/71 onboarding tests after the
  synthetic test harness imported that bundle instead of `src/index.ts`.
  The harness injects an in-memory TeamRun store, so this verifies bundled
  activation logic, not real SQLite or OpenCode host startup. Live panel
  behavior was subsequently exercised by the user with the isolated QA build.
- The temporary plugin bundle loaded in isolated OpenCode 2.2.6 on macOS
  (Bun 1.4.4, Node compatibility 26.3.0, SQLite 3.54.0). A synthetic
  TeamRun write/read round-trip succeeded with revision 1 and matching
  document/hash. The path was canonical and contained within the temporary
  root; directory mode was `0700`, database mode `0600`, owner was uid 501,
  and file link count was one. The isolated root was removed. This verifies
  the tested macOS host, not the default path, Linux, Windows, or the stable
  extension. No real TeamRun, normal
  user data path, NAS, or running service was accessed.
- **User-observed OpenChamber smoke:** the isolated QA panel opened as Live,
  showed no active team, then activated a synthetic team and displayed all
  four empty task columns. A read-only task verified the title
  `dassiIngest Playground` in `_playground/README.md`; both test tasks were
  accepted, and no files were modified. While the task was in progress, the
  user confirmed the live green dot was visible to the left of elapsed
  duration. The panel bundle was updated in place in the QA folder to fix a
  timer refresh that had replaced the entire timer contents and removed the
  dot; 300 source tests pass after this fix. At that point no stable bundle or
  service had been changed; the distribution bundles were regenerated below.
  This confirms the tested OpenChamber session only.
- Independent security review found a path blocker: setting
  `ORCHESTRA_DATA_DIRECTORY=/` lets the current resolver select the
  filesystem root; `ensurePrivateDirectory` could then chmod `/` to `0700`
  when run with sufficient privilege. A read-only resolver probe returned
  `/`; no permission-changing call was made. The shared source resolver
  now rejects POSIX, Windows drive, and UNC filesystem roots before
  filesystem access, including for development builds. Focused path tests
  pass 5/5, and the full source suite passes 300/300. The guard is present in
  the newly generated plugin and service bundles. Cross-platform runtime
  checks keep release readiness **not demonstrated**.
  Linux and Windows path/ACL behavior remain unverified.

- **Distribution bundle refresh (2026-11-29):** regenerated the production
  `plugin/index.js`, `panel/main.js`, and `service/main.js` from their current
  sources. Added bundle-marker assertions to the test suite for SQLite,
  legacy warnings, live timer DOM updates, and path-root guards. All 300 tests
  pass; `node --check` passes for all three bundles; `openchamber-guest-check`
  reports the package ready; required markers are present. No installation,
  release, deployment, or service restart was performed. The generated
  bundles are uncommitted and still require review.
- **Windows CI (2026-11-29):** added a `windows-2022` job to run the full test
  suite and extension package check, with Node 24.3.0 explicitly installed so
  SQLite tests cannot silently depend on the runner's preinstalled Node.
  The Linux job also pins Node 24.3.0 for the same SQLite test path. CI has not
  run on Windows yet; its result will be available after the user opens a PR.
  The user plans additional panel changes before opening that PR on `main`.
- **User-confirmed release checks (2026-11-29):** the user confirmed that all
  planned behavior was tested and works correctly. This closes the remaining
  release-readiness step for this plan. No legacy migration is included.
- **Native permission rejection audit (2026-11-29):** the plugin now pairs
  `permission.asked` and `permission.replied` events and records `reject`
  responses for Orchestra's sensitive operations, including denials before
  tool execution. Internal `permission.assert` denials remain recorded by the
  execution path to avoid duplicates. The audit includes the native request
   ID, and activation polling recognizes these uncorrelated native rejections.
   The user clarified that they tested the package at the worktree root. The
   remaining issue was the audit endpoint returning an empty list whenever no
   team was active; it now exposes audit records for the requested root
   session while keeping inactive child sessions scoped to an empty result.
   The activation summary presents lead, members, and domains in compact
   grouped cards and preserves its disclosure state during polling. Full suite:
   304 tests pass; generated bundles pass syntax and package checks. The
   extension has not been reloaded and live-host confirmation remains
   outstanding.

## Objective

Extend Orchestra's current-assignment panel into the four-column, ID-based
task board shown in
[`../design/task-board-id.html`](../design/task-board-id.html). Persist
run-scoped tasks, dependencies, executions, and structured
execution reports; expose a validated board snapshot to the panel; and show
task details without adding panel-side mutation controls.

This plan was approved after the grill on 2026-11-27. Implementation may start
within its scope and gates. Approval does not authorize a commit or deployment.

## Historical baseline at plan approval (2026-11-27)

- `team-data-model.md` defines the board entities and their relationships, but
  marks them as proposed and not implemented.
- Plugin storage currently persists one `TeamDocument` per run under
  `team:<mainSessionID>`. It stores the latest assignment per member, not
  stable tasks or execution history.
- The current `/v1/sessions/:id/board` route returns live status and the latest
  assignment per member. The service forwards this read-only route; `/team`
  remains a separate contract.
- `task-board-id.html` illustrates four task status columns, stable task IDs,
  a detail view, assignee, current execution, dependency, and report context.
- The current branch has uncommitted task-panel changes. They are outside this
  plan's scope and must be preserved.

## Approved specifications

### Domain and lifecycle

- Keep all board records scoped to one `TeamRun`; never reuse IDs or records
  across runs.
- Persist one `TeamDocument` JSON value per run in the SQLite `team_run`
  document row, keyed by `rootSessionID`; keep `board` optional for teams
  without tasks. The plugin remains the source of truth and the
  service remains a read-only projection. See
  [ADR-0007](../adr/0007-sqlite-team-run-persistence.md) and
  [ADR-0008](../adr/0008-new-team-runs-without-kv-migration.md).
- Proposed block fields: `schemaVersion`, `revision`, tasks, dependencies,
  executions, and task lifecycle events. Workstreams are deferred to v1.1.
- Task IDs use the server-generated, immutable `TASK-` plus six lowercase
  hexadecimal characters format. Check uniqueness within the run; agents do
  not supply canonical IDs.
- Execution IDs use a separate server-generated `EXEC-` plus six lowercase
  hexadecimal characters. Assignment UUIDs remain transport correlation IDs;
  `TeamMember.assignment.executionId` links the two records.
- A `Task` has a stable ID, title, description, workflow status (`todo`,
  `doing`, `review`, `done`) or terminal `cancelled` status, optional single
  assignee for the next execution, creator, and timestamps. An execution report
  clears the assignee; the task may be unassigned while in `review` until its
  manager assigns the next owner. The latest report is derived rather than
  duplicated on the Task record.
- A `TaskExecution` has a unique ID per attempt, task/member references,
  lifecycle status and timestamps, and its own report. Retrying a task creates
  a new execution and preserves prior reports. Its generated `EXEC-` ID is
  distinct from the assignment UUID, which remains the transport correlation.
- Proposed lifecycle: create task as `todo`; dispatch moves it to `doing`;
  acknowledgment marks the execution started; report moves task to `review`;
  an authorized review moves it to `done` or back to `doing`. Reassignment
  interrupts the old execution and starts a new attempt. A task manager may
  assign a Reviewer while the task remains in `review`; the review execution
  reports through `report_task`, then the manager accepts or requests rework.
  Session success alone never concludes a task execution.
- A `Dependency` means “blocked by”; reject self-dependencies, cross-run
  references, and cycles. Proposed readiness is derived: a prerequisite must
  be `done` and satisfy the approved report predicate; do not persist a
  separate ready flag. No dependency-readiness override is allowed in v1.
- Preserve the distinction between task status and report outcome. A blocked
  or partial execution report does not by itself set a task to `done`.
- Proposed reports retain outcome, summary, modified files, test results,
  references, and submission time. `Task.report` is derived from the latest
  execution report, not stored as a second source of truth.
- Keep `TeamMember.assignment` as the dispatch/acknowledgment handshake only;
  add its `taskId` reference rather than displaying it as task status.
- Keep task lifecycle events (assignment, report, review, reopening,
  reassignment, interruption, dependency addition/removal) distinct from the
  sensitive permission audit. Audit requirements and retention need a decision.
- Proposed agent tools: `create_task` (optional assignee for TL, required
  same-domain assignee for a Domain Lead; setting an assignee does not
  dispatch), `assign_task` with required `taskId`, `assign_review_task` for a
  task in `review`, `acknowledge_task`, `report_task` with `partial`,
  `review_task`, `list_tasks`, `get_task`, and `interrupt_task`, plus a scoped
  dependency mutation tool and authorized `cancel_task` and `delete_task`.
  No panel writes.
- Keep the board panel read-only. Task mutations, if approved, are performed
  through explicitly scoped Orchestra agent tools, not panel controls.

### API and trust boundary

- Preserve the current `/team` contract.
- Keep the plugin as the source of truth; the service remains a narrow,
  authenticated loopback forwarder and does not persist board state.
- Proposed: extend the existing authenticated `GET
  /v1/sessions/:id/board` additively with schema version, run ID, task cards,
  and visible truncation counts. Preserve the current `members` assignment
  snapshot and boolean `truncated` field so the current parser remains
  compatible. Add a same-source, session-scoped task detail read with bounded
  current execution/report if putting full reports in every board poll would
  exceed response limits. The panel must not access plugin storage directly.
- Include a schema version and run identity; the panel must reject stale
  responses for another run. Bound all fields and collections, make every
  truncation visible, and distinguish closed, empty, loading, and unavailable
  states. Keep `/team` unchanged.
- `/board` must not query member sessions for `busy`/`idle`/`unknown`. Retain
  the bounded `members` assignment snapshot only for legacy assignments and
  compatibility; a future Agents-tab endpoint is separate and out of scope.
- Define explicit write-tool contracts and authorization rules for board
  creation, assignment, status transitions, dependencies, execution creation,
  reports, and review. The grill has settled the role matrix below. Do not infer
  authority from panel visibility or untrusted agent text.
- Bound request/response sizes and collection counts. Reject malformed,
  cross-run, stale, unauthorized, or invalid-transition requests without
  partially applying them.
- Retain the current assignment handshake only as a dispatch mechanism; do not
  conflate task identity with transport acknowledgment.
- Update every `assign_task` caller to create a task explicitly and pass its
  stable `taskId`; legacy in-flight assignments remain visible but are not
  automatically imported.
- Persist each authorized transition in one SQLite `BEGIN IMMEDIATE`
  transaction. This serializes authorized members/processes mutating one run.
  Read current state and update its revision in that same transaction so both
  writers can complete without lost updates. Do not require per-run exclusive
  ownership, leases, or fencing generations. The in-process queue is only an
  optimization.
- Use one canonical absolute database path under Orchestra's per-user
  application-data directory, shared by all plugin processes. Resolve it
  through one shared path helper; verify the current helper, defaults, and
  environment override before implementation. Create private directories/files
  and fail closed on unsupported runtime, path, permissions, or locking.
- Guard `node:sqlite` at startup. The verified baseline is OpenCode 2.2.6,
  Bun 1.4.4, Node compatibility 26.3.0, and SQLite 3.54.0. Unverified runtime
  combinations must not fall back to key-value writes.
- Keep the board cap at 512 KiB of serialized UTF-8. Also cap the complete
  serialized `TeamDocument` at 768 KiB, including JSON wrapper and roster, and
  test a 960 KiB SQLite value to establish 25% storage headroom. Reject writes
  atomically; preserve existing oversized documents for explicit recovery.
- For the current root, check only its legacy `team:` key before activation
  and again before writing SQLite. If present, preserve the KV value and
  tell the user to use the earlier version for that team or start a new
  root session. Fail closed on a KV read error. If absent, create a new team
  in SQLite; do not scan, import, delete, or dual-write KV. The user accepts
  the possibility of two teams if old and new bundles write the same root.
  See ADR-0008; the cutover design in ADR-0007 is not the release path.
- Treat dispatch as a side effect: persist a durable intent and stable
  operation ID (the assignment UUID) before sending the prompt once. The
  acknowledgment is the only proof that dispatch was delivered and started.
  After restart, keep an uncertain attempt visibly pending for authorized Lead
  review; do not resend unless host idempotency and delivery reconciliation
  have been verified. In-process rollback alone is not crash-safe.

### Panel behavior

- Implement the requested full Task board, not the Design Domain's
  assignment-only interim view: four task-status columns (`todo`, `doing`,
  `review`, `done`) with task counts and stable task IDs.
- Place the board in a dedicated `Tasks` tab. Keep the first tab for existing
  team management: New team, saved-team list, and Sensitive operations.
- Show a task detail view with description, assignee, dependency status,
  current execution ID, and latest structured report. Keep prior attempts
  persisted but do not render an execution timeline in v1.
- Sort tasks within each status category by `updatedAt` descending, so the most
  recently activated/updated tasks appear first.
- Initially show five tasks per category, including Cancelled; reveal the next
  five for that category per `Show more tasks` activation. Show `Show fewer
  tasks` after expansion to return that category to its initial five.
- Proposed layout: one task detail expanded in place; copy the complete task
  ID, never show an unresolvable abbreviated identifier. Keep board data
  stable on identical polls, preserve keyboard focus on updates, announce only
  meaningful status deltas, and use text labels as well as color.
- The Task board displays task state only. Agent `busy`/`idle`/`unknown` status
  belongs to the separate agent tab/mockup and is outside this plan; do not
  fetch or render it from the board.
- Preserve current context scoping, safe text rendering, explicit stale/error
  states, accessible labels and keyboard operation, and visible-only polling.
- Show active legacy assignments without task IDs separately until terminal;
  do not create synthetic Task IDs or duplicate assignments already linked to
  a Task.
- Do not add filters, search, cross-run history, workstream timeline, or
  panel-side write actions unless explicitly added in the grill.
- Design report recommends English UI labels, no mutation controls, no
  priority field without a model/behavior, and no “My tasks” filter without
  a defined viewer identity. These are grill items, not silently adopted.

## Proposed domain ownership

The Team Lead owns the plan, cross-domain dependencies, final integration, and
user-facing status. Work is decomposed and delegated by the Domain Leads;
members report through their existing team hierarchy. Transport receipts are
not progress reports.

- **Development** — SA; SD1, SD2. Plugin persistence, validation, lifecycle
  tools, API implementation, and integration boundaries.
- **Data & AI** — WA; DE, PE. Canonical schema, IDs/references, transitions,
  report semantics, and agent-facing tool contracts.
- **Design** — PM; UD, FD1, FD2. Panel behavior, visual mapping,
  accessibility, and UI implementation.
- **Quality Assurance** — ASE; CR1, CR2, TRA, ACSA. Threat cases, regression
  coverage, independent reviews, and final quality evidence.

Each Domain Lead owns task decomposition and assignment within its domain.
The proposed assignees and file boundaries are provisional until each lead
returns its delegated breakdown and the user approves the plan. Do not dispatch
implementation work before approval.

## Grill decisions

These choices are recorded during the grill but do not approve the plan as a
whole.

- **Task authority:** TL may create, assign, and review tasks across the run.
  A Domain Lead may create only with an assignee in their own domain, and may
  assign/review tasks only when the assignee belongs to their domain. The TL
  may create unassigned tasks. An assignee may acknowledge and report only
  their own execution. Other members cannot directly edit task state. The panel
  remains read-only. When a task is unassigned between executions, Domain Lead
  scope follows the latest execution's member. `assign_review_task` selects and
  dispatches a Reviewer in the manager's scope without changing `review`
  status; the Reviewer reports through `report_task`, and the manager makes the
  final accept/rework decision.
- **Completion gate:** a task can move from `review` to `done` only when its
  latest execution report is `completed`. No override path is included.
- **Execution lifecycle:** create the execution on dispatch as `pending_ack`;
  store the assignment UUID as its transport correlation; set `startedAt` and
  move it to `started` only after acknowledgment.
- A blocked acknowledgment interrupts the pending execution, frees the member,
  and leaves the task in `doing` with a visible blocked badge.
- **Task ID format:** server-generated, immutable `TASK-` plus six lowercase
  hexadecimal characters, collision-checked within its Team Run.
- **Execution identity:** use separate immutable `EXEC-` plus six lowercase
  hexadecimal IDs; retain assignment UUIDs as internal correlation IDs.
- **Blocked state:** keep exactly four Task columns. Derive a visible text badge
  from a blocked acknowledgment on a `doing` task or a blocked report on a
  `review` task; do not add a fifth Task status.
- **Workstreams:** defer Workstream persistence and card tags to v1.1. No
  grouping, filtering, or timeline by Workstream is included.
- **Legacy assignments:** keep active legacy assignments without a `taskId`
  visible in a read-only `Legacy` section within Tasks until terminal; do not
  auto-convert free text into new Tasks.
- **New assignments:** require an existing `taskId` in `assign_task`. Callers
  create a Task explicitly first; do not silently turn free text into a Task.
  Update current call sites and prompts, and return a typed error when the
  identifier is missing.
- **Task authorization scope:** derive a Domain Lead's scope from the assigned
  member's domain. `create_task` requires an assignee for a Domain Lead and
  validates that member is in-domain; TL may create unassigned or assign any
  member. An assignee on creation sets ownership only; dispatch still requires
  `assign_task`. Domain Lead mutation is denied while a task has no assignee.
- **Execution detail:** in v1 show the current execution and its report only.
  Preserve prior attempts in storage; defer a task execution timeline to v1.1.
- **Dependencies:** agent tools may add and remove dependencies. Validate
  same-run references, reject self-edges and cycles on every write, and derive
  readiness instead of persisting it. The panel remains read-only.
- **Storage concurrency:** keep one JSON document per run, now in a SQLite row.
  `BEGIN IMMEDIATE` serializes authorized writers; update document and revision
  in the same transaction. No exclusive per-run owner, lease, or fencing token.
- **Task provenance:** record structured board lifecycle events separately
  from the sensitive permission audit in ADR 0003; apply the event cap and
  retention behavior below.
- **Read API shape:** extend `/board` additively with compact task cards and add
  a same-source, session-scoped task detail read for the opened task. Preserve
  the current `/board` `members` and boolean `truncated` fields; `/team` stays
  unchanged.
- **Panel transition:** preserve the existing first tab for New team, saved
  teams, and Sensitive operations. Add a `Tasks` tab for the board and its
  read-only Legacy section. Do not automatically migrate assignment text.
- **Agent activity:** keep live agent status in its separate tab/mockup. The
  Task board shows only persisted task state and does not fetch member live
  status. `/board` is exclusively the Task board read; any live-status API for
  the future Agents tab is a separate, out-of-scope endpoint.
- **Cancellation:** add a terminal `cancelled` state with an authorized
  cancellation tool and required reason. It is not a fifth workflow column;
  cancelled tasks appear in a separate read-only section. Active executions
  must be interrupted before cancellation.
- **Hard deletion:** allow only the Team Lead to hard-delete a task with no
  execution history and no incoming dependencies. Remove its outgoing
  dependency edges and task-scoped events in the same atomic write; keep all
  other task history immutable.
- **Cancelled prerequisites:** a cancelled task does not satisfy dependencies;
  dependents remain blocked until an authorized actor removes or replaces the
  dependency.
- **Run completion:** reject `complete_team` while any task is `todo`, `doing`,
  or `review`. Tasks must reach `done` or `cancelled` first.
- **Capacity limits:** retain ceilings of 200 tasks, 500 dependencies, 500
  executions total/25 per task, and a 512 KiB serialized board. Add a 768 KiB
  UTF-8 cap for the complete `TeamDocument`; verify a 960 KiB SQLite write/read
  before release. Reject over-limit writes atomically; never prune history.
- **Malformed/future board:** normalize only an absent board to empty. If a
  present board is malformed or has an unsupported schema version, preserve
  persisted data, fail closed, expose an error/stale state, and block writes.
- **Field limits:** title 200 characters, description 4,000, report summary
  4,000, at most 100 modified files, 50 test results, and 20 references per
  report. References remain inert text in the panel v1; reject values beyond
  limits rather than truncating persisted inputs.
- **Report/event retention:** keep the latest three full reports per task;
  older reports become immutable stubs with execution ID, outcome, timestamps,
  and content hash. Bound lifecycle events at 1,000; at the cap, reject any
  mutation that requires a new event without a partial write. Require a
  verified administrative compaction before writes resume.
- **Visual fields:** omit priority, “My tasks”, and Workstream tags because
  their data/identity contracts are not defined. Derive counts only from the
  returned task list; show title, full ID, status, assignee, dependencies, and
  the derived blocked badge.
- **Polling:** retain visible-only polling every five seconds for board data;
  refresh on activation/visibility and use bounded backoff on repeated errors.
- **Existing security/performance findings:** include `/audit` Team Run scoping
  and upstream body-size limits as release gates. Remove live-session fan-out
  from `/board`. Development owns fixes; ACSA independently verifies them.

## Proposed implementation sequence

1. **Finalize contracts and decisions** — WA/DE propose the schema, lifecycle,
   and agent-facing contracts; SA/SD1/SD2 map them to plugin persistence and
   APIs; PM/UD/FD1/FD2 finalize panel states; ASE and QA members define
   security and regression gates.
2. **Implement model and persistence** — DE specifies validation, bounds,
   retention, and old-document normalization; SD1 implements pure lifecycle
   transitions; SA/SD1 implement SQLite transactions/revision updates,
    runtime/path guards, and the per-root legacy preflight from ADR-0008.
3. **Implement authorized operations and read API** — SD2/PE wire task and
   execution tools and their instructions; SA/SD2 extend the session-scoped
   board projection. Preserve `/team` and the existing `/board` fields.
4. **Integrate the service bridge** — allow only the approved board read
   route; preserve bearer-token checks, loopback-only forwarding, timeout,
   no-store response headers, and negative-path handling.
5. **Implement the panel** — FD1/FD2 implement the approved four-column board
   and detail view; UD reviews the design. Validate every response and
   preserve visible-only polling and safe rendering.
6. **Verify and document** — CR1/CR2 review separately; TRA analyses
   regression evidence; ACSA independently checks security; TW updates the
   model, glossary, and user-facing docs. Rebuild committed bundles and run
   the full suite and live desktop visibility/polling validation.

## Proposed domain work breakdown

These assignments are proposals from the Domain Leads and remain subject to
the grill. Implementation work starts only after approval. Domain Leads
coordinate and delegate within their domain; the Team Lead handles only
cross-domain dependencies and consolidated reporting.

- **B1 — SA: ADR and contracts.** Record persistence, ID, execution, and
  API decisions. WA reviews the semantics.
- **B2 — DE: schema and invariants.** Specify normalization, bounds,
  retention, and fail-closed behavior. Old v0.0.1 documents round-trip.
  Every cap and invariant has a test.
- **B3 — SD1: pure lifecycle.** Implement task/execution/dependency
  transitions in `src/core.ts`. Named errors cover rejected transitions;
  tests prove `done` and report predicates agree.
- **B4 — SD2 with PE: tools.** Implement task creation, task-ID assignment,
  acknowledgment, report, review, dependency add/remove, list/detail,
  interruption, cancellation, and restricted deletion. Enforce role scope,
  idempotency, durable dispatch recovery, caller updates, and honest results
  when notifications fail.
- **B5 — SA with SD2: reads and service.** Keep `/team` unchanged; extend
  `/board` additively and add a bounded, run-scoped task detail read. Validate
  paths, fields, body size, and truncation.
- **B6 — FD1/FD2: panel.** Implement the read-only four-column board and
  details; show unlinked legacy assignments separately. Cover accessible
  loading/error/empty states, safe rendering, focus, polling, and no writes.
- **B7 — UD: design review.** Confirm unsupported priority and “My tasks”
  are omitted, and the detail layout matches the approved design.
- **B8 — CR1/CR2 with TRA; ASE accountable: quality.** Independently review
   invariants, legacy preflight, authorization, concurrency, partial failures,
  malformed data, and regression coverage. No author self-approves.
- **B9 — TW: docs.** Update the canonical model, glossary, API, and user docs;
  describe compatibility and downgrade limits without duplicate sources.

The QA Lead's proposed sequence is:

- **QA-01 — contract closure (CR1 + ASE):** every invariant has one predicate,
  writer, and rejection reason; resolve report/gate semantics, active-execution
  enforcement, retry idempotency, and board-mutation audit policy before
  implementation.
- **QA-02 — persistence invariants (TRA, reviewed by CR1):** generated graph
  and transition tests cover cycles, self-edges, cross-run references, active
  execution limits, derived reports, status/report gates, and concurrent
  starts. Add two independently authorized process writers that both complete
  without lost updates, atomic revision checks, and process-death
  rollback/retry coverage.
- **QA-03 — tool authorization and failure (TRA, reviewed by CR1):** role
  matrix, denial with byte-identical state, durable dispatch intent and
  restart reconciliation, idempotent retries, and no duplicate prompt on
  uncertain delivery.
- **QA-04 — read contract (CR2 + TRA):** versioning, limits on every field,
  per-item invalid-data handling, run mismatch, truncation visibility, and
  backward-compatible parsing.
- **QA-05 — panel lifecycle (CR2; TRA executes):** visible-only polling,
  in-flight request bound, stale-response suppression, backoff, focus and
  announcement behavior, and distinct empty/closed/unavailable states.
- **QA-06 — security regression (ACSA; TRA executes):** session scope,
  authorization, path validation, XSS/injection corpus, zero live-session
  fan-out from `/board`, upstream timeout/cancellation, response/body limits,
  and error normalization.
- **QA-07 — performance (TRA + ASE):** measure board response size and p95 at
  small and maximum supported board sizes; measure complete-document
  serialization and SQLite write p95 at the 768 KiB cap; prove a 960 KiB
  SQLite write/read round-trip. Confirm board polling performs no per-member
  live-session checks.
- **QA-08 — restart/stale recovery (TRA):** persisted session status is never
  presented as live; a restarted process displays unknown until fresh reads.
  Kill a writer before commit and after commit-before-response; prove
  transaction rollback/commit boundaries and idempotent retry behavior.
- **QA-09 — release gate (ASE):** no open blocker, required checks pass, and
  residual risks are explicitly recorded.

### Cross-domain dependency order

```text
QA-01 + B1 (contracts/ADR)
  -> B2 + B3 (schema and pure lifecycle)
   -> runtime/path gate + SQLite transaction/revision adapter + legacy preflight
  -> persistence/restart recovery
  -> B4 (tools and dispatch)
  -> B5 (board/detail API and service allowlist)
  -> B6 + B7 (panel and design acceptance)
  -> QA-02..QA-08 + B9 (regression, security, performance, docs)
  -> QA-09 (release gate)
```

QA-06 includes the existing `/audit` session-scope defect, upstream response
cap, and bounded/cancelable request handling. Remove live-session fan-out from
`/board`; SA/SD2 own the fixes, and ACSA independently verifies them before
QA-09.

The Development, Design, and Data & AI Leads may revise their proposed member
assignments based on their delegated reviews. The QA Lead may reassign within
Quality Assurance. ACSA's findings also identify existing `/audit` scoping and
unbounded `/board` fan-out risks; include fixes if confirmed in scope during
QA-01 rather than silently broadening the release.

## Acceptance criteria

- The persisted model implements the approved `Task`, `TaskExecution`,
  `Dependency`, and report contracts with run-scoped references. Workstreams
  are out of scope.
- IDs are stable within a run; task IDs and execution IDs remain distinct;
  retries preserve prior execution reports.
- The execution lifecycle has explicit pending/started/terminal behavior;
  report retries are idempotent; a task can enter `done` only after review of
  its latest `completed` report, with no override path.
- Cancellation is terminal, authorized, reasoned, and cannot discard an active
  execution or its history.
- Board count limits and the 512 KiB serialized-board cap reject mutations
  atomically. The full UTF-8 `TeamDocument` is capped at 768 KiB; verify a
  960 KiB storage round-trip before release, with no silent history pruning.
- Every authorized mutation is serialized in a SQLite transaction; state and
  revision update atomically. Tests show two authorized writers complete
  without lost updates.
- The supported plugin runtime passes the `node:sqlite` startup guard. The
  canonical app-data path is identical in independent processes and has private
  permissions.
- A legacy KV team in the current root blocks new activation with an
  earlier-version warning; a legacy team in another root does not. KV is
  unchanged and no automatic migration or dual-write occurs.
- An absent board is a valid legacy state; malformed or newer-version boards
  are preserved and fail closed without automatic repair or destructive writes.
- Enforce the agreed per-field text and collection limits at write boundaries;
  render references as inert text in v1.
- Keep three full reports per task and older immutable report stubs; enforce a
  1,000-event board cap; reject event-producing writes at the cap until a
  verified administrative compaction is performed.
- Invalid status transitions, unauthorized writes, duplicate active
  executions, dependency cycles, and cross-run references fail closed.
- Existing team state and assignment behavior remain readable, and `/team`
  remains unchanged.
- The panel matches the approved task-board design and displays the four
  workflow columns with stable IDs and agreed task detail fields; cancelled
  tasks appear in a separate read-only section.
- The panel omits unsupported priority, “My tasks”, and Workstream controls;
  any counts are derived from the received snapshot.
- The panel remains read-only and polls only while visible; API failures do
  not erase the last valid board without indicating staleness.
- Hostile/unbounded persisted strings cannot inject markup or exhaust the
  panel; all API inputs and outputs are validated and bounded.
- Focused regression tests cover lifecycle, legacy preflight, authorization,
  concurrency/recovery, API scoping, bridge failures, panel parsing/rendering,
  and polling. The full suite, extension build/check, bundle parity, and
  multi-assignment live smoke pass before release.
- No live TeamRun migration is part of this release. Historical synthetic
  migration tests do not authorize a cutover; path, runtime, and private
  permissions remain independent release checks.
- Cross-process persistence tests prove two authorized writers complete
  without lost updates, transaction rollback on process death, and idempotent
  retry behavior. The maximum valid `TeamDocument` plus headroom is measured
  on the supported plugin runtime before releasing SQLite-backed teams.
- At least 20 representative functional, negative, compatibility, security, and
  recovery cases are recorded; passing counts alone are not evidence.
- Security release checks include scoped `/audit`, upstream body-size limits,
  bounded/cancelable requests, and no live-session reads from `/board`.
- The user approves the final plan after the grill. Plan approval does not
  authorize a commit or deployment.

## Settled grill decisions

1. **Task creation and mutation authority — settled:** TL is run-wide; Domain
   Leads create only with an in-domain assignee and operate only on tasks
   assigned within their domain. TL may create unassigned tasks. Assignees may
   only acknowledge/report their own execution; other members cannot edit task
   state.
2. **`/board` compatibility — settled:** extend `/board` additively with
   compact task cards; use a same-source detail route when a task is opened.
   Preserve the current `members`/`truncated` fields and leave `/team` intact.
3. **Persistence layout and concurrency — superseded by ADR-0007:** keep the
   optional board inside one `TeamDocument`, stored in SQLite. `BEGIN IMMEDIATE`
   serializes authorized mutations across processes; update revision in the
   same transaction. No exclusive owner lease or fencing generation.
4. **Panel scope — updated by Team Lead:** retain the first tab for New team,
   saved teams, and Sensitive operations; add a `Tasks` tab for the board and
   active unlinked legacy assignments. Show the current execution/report only;
   consider a timeline in v1.1.
5. **Agent live activity — settled:** `/board` serves task data and does not
   fetch live agent status. A future Agents-tab endpoint is separate and out of
   scope.
6. **Review completion — settled:** authorized reviewer is defined by the
   authority matrix; `done` requires latest report outcome `completed`, with no
   override. Rework moves the task back to `doing`.
7. **Recovery and retention — settled:** preserve malformed/newer boards and
   fail closed; only absent boards normalize to empty. Retain three full
   reports per task plus immutable older stubs, and cap events at 1,000. At the
   cap, reject event-producing writes until verified administrative
   compaction; never prune silently.
8. **Blocked and dependency semantics — settled:** blocked is a derived badge
   in the four columns. Agent tools can add/remove dependencies; readiness is
   derived, with self/cross-run/cycle validation.
9. **Cancellation and deletion — settled:** add terminal `cancelled`, require
   an authorized actor and reason, and interrupt active executions first.
   Cancelled prerequisites continue to block dependents until their dependency
   is explicitly removed/replaced. Only the TL may hard-delete a task with no
   execution history or incoming dependencies.
10. **Finish a run with active tasks — settled:** reject `complete_team` while
    any task is non-terminal (`todo`, `doing`, `review`); require resolution to
    `done` or `cancelled`.
11. **Design options — settled:** omit priority, “My tasks”, and
    Workstream tags. Derive counts from the snapshot and show only fields with
    defined model/identity contracts.
12. **Execution start and retry — settled:** create as `pending_ack` at
    dispatch, correlate it with the assignment UUID, and start it only on
    acknowledgment. Report retries must be idempotent for the same assignment
    and payload; a conflicting retry must fail explicitly. Persist dispatch
    intent and reconcile after restart; never blindly resend uncertain delivery.
13. **Audit and enforcement — settled:** keep task lifecycle events separate
    from the sensitive permission audit; cap at 1,000 and reject writes that
    need a new event until verified administrative compaction. Test SQLite
      cross-process writer serialization and transaction recovery before
      release.
14. **Data limits — settled:** title 200, description/report summary 4,000,
    max 100 files, 50 test results, 20 references/report; references inert in
    the panel. Keep collection caps (200 tasks, 500 dependencies, 500
    executions total/25 per task, 1,000 events) and 512 KiB serialized board;
    cap the complete UTF-8 `TeamDocument` at 768 KiB and verify a 960 KiB
    SQLite round-trip for 25% headroom. Reject over-limit writes without
    pruning.
15. **Execution identity and lifecycle — settled:** create pending at
    dispatch, start on acknowledgment, use separate `EXEC-` IDs, and retain
    assignment UUID as the transport correlation ID.
16. **Read shape — settled:** compact `/board` snapshot plus same-source,
    session-scoped detail read for the opened task.
17. **Storage concurrency — superseded by ADR-0007:** authorized writers may
   operate on one Team Run. SQLite `BEGIN IMMEDIATE` serializes mutations and
   each transaction updates the document revision atomically. Test two writers,
    crash recovery, and retries before release.
18. **Board presentation — settled:** show the four-column board and separate
    legacy section in the `Tasks` tab. Keep team management and Sensitive
    operations in the first tab. Do not show attempt history, priority, “My
    tasks”, or Workstream tags in v1.
19. **Assignment contract — settled:** new `assign_task` calls require an
    existing `taskId`; callers create Tasks explicitly. Do not auto-create
    tasks from free text.
20. **Polling and session navigation — settled:** poll board data every five
    seconds while visible, with bounded backoff and refresh on activation/
    visibility. No “open session” control in v1.
21. **Task ordering — settled:** sort each category by task `updatedAt`
    descending; the most recently activated/updated task appears first.
22. **Category length — settled:** initially show five tasks per category,
    including Cancelled; each `Show more tasks` activation reveals up to five
    additional tasks in that category. `Show fewer tasks` resets that category
    to its initial five.

## Risks and recovery

- **Lost updates and invariant races:** KV storage has no CAS/transaction and
  per-process serialization is insufficient. SQLite transactions and revision
  updates must cover read/validate/write together on every mutation;
  never fall back to KV when the runtime guard fails.
- **Dispatch recovery:** A process crash between writing a pending assignment
  and dispatching its prompt cannot be repaired by in-process compensation.
  The durable pending assignment/execution is the intent; there is no separate
  delivery marker. After restart, surface uncertain delivery for Lead review.
  Retry only if host idempotency and delivery reconciliation are verified;
  otherwise do not automatically send a duplicate.
- **Document size and retention:** enforce collection caps and a 512 KiB board
  cap plus a 768 KiB complete-document UTF-8 cap. Test 960 KiB SQLite capacity
  with 25% headroom. Preserve oversized legacy input and fail closed; never
  silently prune report provenance required by dependency gates.
- **Panel stale responses and load:** Require run/version matching and
  per-request cancellation/deadlines; cap concurrent board/detail reads. The
  previous `/board` implementation can fan out to 100 session reads per poll;
  v1 removes those live reads and tests the no-fan-out contract.
- **Audit/scope defects:** QA identified an existing `/audit` route that is
  not team-scoped and an upstream service relay without an explicit body cap.
  Both fixes are included and must pass independent security review.
- **Legacy state:** Old runs have assignments but no board entities. Keep
  legacy assignments intact; do not silently synthesize task identity from
  assignment IDs.
- **Partial side effects:** Validate and authorize before any dispatch or
  persistent write. Make retries idempotent or return stable operation IDs;
  do not duplicate executions or blindly resend uncertain prompts.
- **Stale live session state:** `/board` does not fetch live agent status; a
  future Agents-tab read is outside this plan and must not rewrite task status.
- **Old/new bundle interaction:** Old KV-only bundles do not use SQLite.
  The user accepts that an old bundle can create KV state for a root that
  already has a SQLite team. Do not merge or dual-write; warn and block new
  activation only when that root already has legacy KV state.
- **Panel/API drift:** Keep strict schema tests and bundle freshness checks;
  the panel must show a recoverable error for invalid or unavailable snapshots.
- **Prompt injection:** Treat all member/task/report text as untrusted data;
  schema validation and text escaping are mandatory at each trust boundary.

## Promotion criteria

- [ ] Domain Lead reports and delegated breakdowns are integrated.
- [ ] Open questions have explicit, recorded decisions.
- [ ] API and persistence contracts have bounded schemas and failure behavior.
- [ ] Each invariant has one enforcement point, a typed failure, and a
      regression case; retries are idempotent where the caller may lose a
      response.
- [ ] Development and QA blockers are resolved, including report/gate
       consistency, retry idempotency, run/version mismatch, bounded fan-out,
       SQLite cross-process writer behavior, runtime/path guards, legacy
       preflight, and full-document size margin.
- [ ] Domain owners, reviewers, dependencies, and acceptance criteria are
      concrete.
- [ ] The user completes the grill and explicitly approves the final plan.
