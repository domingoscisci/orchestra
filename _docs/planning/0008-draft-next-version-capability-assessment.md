# 0008-draft-next-version-capability-assessment

- Status: Draft
- Owner: Team Lead
- Created: 2026-12-13
- Related plans: 0002, 0003, 0004, 0006, 0007
- Related ADRs: 0002, 0003, 0005, 0006, 0007, 0008

## Steps

- [ ] Implement the approved authority, task-lifecycle/activity,
      configuration-ownership, audit/revision, and recovery contracts in their
      canonical models, rules, and APIs.
- [ ] Implement task editing and passive stall detection after their shared
      authorization, revision, activity-signal, and audit contracts are fixed.
- [ ] Implement multi-configuration and generated `TEAM.md` behavior; implement
      promptless panel activation only if host support and permission gates
      pass.
- [ ] Implement the approved worktree ownership/cleanup and artifact
      storage/access/retention capabilities.
- [x] Implement dependency waits and PR-event continuation with canonical
      readiness, explicit assignment/recovery, and source-level tests.
- [ ] Integrate, validate, and roll out the approved scope with focused and
      full regressions, host smoke tests, and independent security review.

## Review required before approval

These are draft-resolution and approval activities, not implementation steps:

- Resolve the open decisions below, or explicitly defer items from this plan's
  scope.
- Confirm scope, acceptance criteria, owners, dependencies, risk gates,
  implementation sequence, and the intended first release slice for each
  included initiative.
- Verify host-dependent assumptions against the supported runtime, or retain
  them as explicit blockers/contingencies in the approved plan.
- Grill the draft with the user and obtain explicit approval before promoting
  it. Draft review and approval do not authorize implementation.

## Objective

Provide one detailed, evidence-linked assessment for the next Orchestra
initiatives: how each should be approached, what it changes or risks, the
relative effort, its dependencies, and what must be decided before
implementation. This remains an exploratory draft, not blanket authorization
for its other initiatives or for release. The user separately authorized point
F implementation in the `dependency-waits` worktree; its source-level status
and remaining host-verification gate are recorded in F. This does not authorize
implementation of the other initiatives, changes to approved plans, bundle
generation, commit, or release.

The assessment incorporates the Team Lead's prior dependency analysis and
contributions from Development, Design, Quality Assurance, Data & AI, Git
Workflow, and Technical Writing. Estimates are planning ranges, not commitments.

## Scope

### In scope

- Coordinate primarily through Domain Leads when domains are active, following
  the user's confirmed TL-to-DL coordination rule.
- Make generated `TEAM.md` guidance coexist safely with multiple saved team
  configurations.
- Enable team activation from the panel without sending an activation prompt
  into the current chat, if a supported and authorized host path exists.
- Allow authorized changes to a task's title and description while preserving
  task identity and history.
- Detect stalled tasks, especially tasks in Review without a reviewer.
- Define criteria and support for using worktrees in parallel work.
- Add durable waits on task dependencies, including wake, recovery, and
  cancellation; evaluate the native PR wait as an event-driven continuation of
  an existing task execution.
- Provide stable storage for reusable long-form artifacts linked from task
  reports or tasks.

### Out of scope

- The live agent-status view; it is reserved for a separate session.
- Automatic retries, timeouts, reassignment, or remediation unless explicitly
  approved after policy and runtime capabilities are established.
- Implementation beyond the expressly user-authorized point F work, migration,
  release, or changes to existing approved plans.

## Current baseline and sources of truth

- Plan 0002 defines the Team model and generated `TEAM.md`/ `AGENTS.md`
  behavior. It separates operational instructions from application-enforced
  invariants.
- Plan 0003 assigns saved team configuration to the extension and validation,
  runtime state, and session operations to the plugin.
- Plan 0004 defines correlated activation receipts and a read-only service
  bridge. It does not define a direct panel write/activation channel.
- Plan 0006 defines task identity, lifecycle, dependencies, authorization,
  reporting, bounded board persistence, and a read-only panel. Current task
  status distinguishes `todo`, `doing`, `review`, `done`, and
  `cancelled`; a task's latest report is derived from its executions.
- Plan 0007 records an isolated-worktree publication workflow, not a general
  worktree lifecycle policy.
- The canonical task model is
  [team-data-model.md](../model/team-data-model.md), with structural and
  behavioral rules in [rules.yaml](../model/rules.yaml). ADR 0003 governs
  native permission and audit; ADRs 0005–0008 record task persistence and
  current storage decisions.
- The task board and activation plans already define behavior that must be
  reused rather than duplicated. This draft proposes additive work beyond
  those accepted contracts.

OpenChamber SDK 2.8.0 documentation describes extension waits and
`host.startSession` worktree options; OpenCode 2.2.7 documentation describes
plugin worktree operations. In the `dependency-waits` worktree, Orchestra now
integrates dependency waits and gives dispatch guidance for OpenChamber's native
PR wait. Source-level tests pass, but no extension bundle or supported-host
smoke test has been run. A documented API is not evidence that the full
Orchestra flow, permissions, recovery, or cleanup has been validated. No shared
long-artifact store contract was found.

## Effort scale and confidence

Effort is relative total engineering size, not elapsed calendar time:

| Size | Planning meaning |
|---|---|
| XS | Isolated change with an existing contract and focused verification |
| S | Bounded change, mostly one component, limited integration |
| M | Multiple contracts/components or meaningful negative and recovery tests |
| L | Cross-component persistence, lifecycle, or host integration with substantial uncertainty |
| XL | Several L-sized initiatives or a new shared platform capability |

Security/QA estimates reported by the Quality domain use a separate scale:
XS <0.5 person-day, S 0.5–1.5 person-days, M 2–4 person-days, and L >4
person-days or multi-host verification. Do not add these directly to feature
sizes: they describe the AppSec/QA review effort, not total delivery effort.

Product estimates are comparative and may differ from implementation size.
Where domain estimates differ, retain the range and record the reason. No
person-week baseline exists; estimates exclude release scheduling and any
unsupported host/runtime work until a spike establishes it.

## Cross-cutting decisions and implementation gates

### 1. Authority, identity, and configuration ownership

First map each operation to its trusted actor, TeamRun, saved configuration,
root session, and domain. Authorization must be derived server-side from the
canonical TeamRun and current caller session, never from panel visibility,
prompt text, or a caller-supplied role.

The TL-to-DL rule is an operational routing default, not a reduction of the
Team Lead's run-wide authority already specified in plan 0006. Define exceptions
for cross-domain dependencies, escalation, unavailable DLs, and urgent
recovery. Keep model-level authorization and prompt guidance aligned but
distinct.

### 2. Lifecycle, revisions, and activity semantics

Reuse the task state machine and dependency predicate in plan 0006. Extend it
only through an explicit contract. Every mutation must be bounded, validated,
authorized, atomic, and conflict-aware; denial or stale revision must leave
persisted state unchanged.

Do not use generic `updatedAt` as proof of meaningful progress. Description
edits, administrative metadata, assignment delivery, acknowledged work,
reports, review handoffs, dependency waits, and recovery actions have different
meanings. Define a stable activity signal before building task-stall detection.

### 3. Host capability and recovery gates

Before release, validate panel activation and `contributes.waits` host paths,
including approval, identity, delivery, lifecycle, cancellation, and restart
semantics in the supported runtime. Orchestra now has a source-level dependency
wait integration, but no host-smoke evidence. A panel timeout or transport
receipt is not proof of failure or success. Preserve the current rule that an
uncertain `pending_ack` dispatch is reconciled explicitly and is not
automatically resent.

## Initiative assessments

### A. TL-to-DL coordination

**Recommended approach**

1. Preserve the confirmed default: the TL decomposes and routes domain-owned
   work through the relevant DL; the DL decomposes and assigns within its domain.
2. Define explicit escalation and cross-domain exceptions, including how the TL
   handles a missing/unavailable DL and who owns cross-domain dependencies.
3. Update generated `TEAM.md` guidance and team/task dispatch instructions.
   Keep the TL's existing server-enforced cross-run/domain authority intact
   unless the user approves a separate authorization change.
4. Test routed task creation/assignment and exception cases; audit code paths
   separately from prompt compliance.

**Consequences**

- Reduces TL coordination load and gives DLs clear ownership.
- Adds a relay hop and may increase latency or create a DL bottleneck.
- Guidance alone cannot enforce behavior; routing policy and server-side
  authorization must not be conflated.

**Effort**

- Engineering: **S** for guidance and dispatch-flow alignment; **M** if
  measurable routing enforcement or new audit behavior is requested.
- AppSec/QA: **S**.
- Confidence: medium; exception policy is unresolved.

**Dependencies and decisions**

- Confirm exception matrix and whether routing is guidance-only or has a
  measurable product/runtime enforcement requirement.
- Align with plan 0006's run-wide TL authority and domain-scoped DL authority.

### B. Multiple saved team configurations and generated `TEAM.md`

**Recommended approach**

1. Keep `.team.yml` as the extension-owned source for multiple saved
   configurations and the TeamRun as the runtime source for one activated team.
2. Specify whether `TEAM.md` describes only the currently active run, is
   generated on each activation, or must support concurrent runs/configurations.
   A single project-level file cannot silently represent several different
   active rosters without a precedence rule.
3. Prefer deterministic generation from the selected, validated configuration
   and active TeamRun. Separate stable project-wide agent guidance from
   run-specific roster/domain data.
4. Preserve user-authored content. On collision, require an explicit
   overwrite/append decision; make append idempotent and generation atomic.
   Never concatenate stale team rules from prior configurations.
5. Define switching behavior, rollback if guide writes fail, and how the
   configuration ID maps to TeamRun and generated guide.
6. Treat both `TEAM.md` and `AGENTS.md` as shared project files. Concurrent
   TeamRuns or worktrees can race on generation and rollback; define locking,
   active-run ownership, and collision behavior before supporting concurrency.

**Consequences**

- Makes team switching and saved configurations more predictable.
- A project-wide `TEAM.md` creates a shared mutable-file conflict if multiple
  TeamRuns are active at once or if worktrees have different active configs.
- The same shared-file risk applies to `AGENTS.md` changes and rollback.
- Preserving custom content and supporting atomic rollback adds complexity.
- Existing `TEAM.md` is runtime/local state and is not a branch artifact to
  merge across worktrees.

**Effort**

- Engineering: **M**. Product estimates range from M to L; migration or
  concurrent-run support can increase the size.
- AppSec/QA: **M** for containment, collision, atomic-write, and multi-config
  cases.
- Documentation: **S**.
- Confidence: medium-low until single-active-run versus concurrent-run
  semantics are decided.

**Dependencies and decisions**

- Decide whether multiple configs means saved profiles only or multiple active
  TeamRuns in the same project.
- Define precedence, switching, and whether generated `TEAM.md` is per-run
  output or generic guidance.
- Review paths, symlink handling, overwrite/append consent, idempotency, and
  crash recovery.

### C. Promptless activation from the panel

**Recommended approach**

1. Treat this as a change to the command/authorization boundary, not a UI-only
   feature. ADR 0003 currently keeps the panel read-only for sensitive
   operations and uses native permission for activation.
2. Run a small host-capability spike: establish whether the supported host can
   invoke the plugin's authoritative activation operation from the panel without
   sending a prompt into the chat, while preserving native permission approval,
   current root-session identity, validation, and plugin ownership. The SDK
   documentation reviewed for v2.8.0 does not establish a direct
   panel-to-plugin tool invocation contract; do not infer one from the
   read-only service bridge.
3. If supported, define a narrow typed operation with a stable request ID,
   canonical config/run identity, explicit permission, audit, idempotent replay,
   and correlated terminal/unknown outcomes. Keep validation and side effects
   in the plugin; do not make the extension service a second authority.
4. Reuse plan 0004's receipt contract: checking the same request ID is a read,
   not a second activation; timeout/unavailable remains unknown until an
   authoritative result arrives. Never auto-resend an unknown activation.
5. If unsupported or it bypasses native consent, retain the existing mediated
   activation path rather than inventing a panel-side write endpoint.
6. Test deny, duplicate request, unknown result, timeout, session switch,
   concurrent activation, partial failure, and rollback.

**Consequences**

- Reduces context switching and makes the activation action more direct.
- Increases risk of accidental or stale-context activation unless the panel
  shows the selected configuration and root clearly.
- Could conflict with ADR 0003 if the panel becomes an approval surface or
  bypasses the native permission gate.
- Runtime capability uncertainty can make the requested path unavailable.
- Plan 0004's correlated receipts, same-ID status recheck, and no-resend
  behavior are reusable; they do not themselves authorize a direct panel write.

**Effort**

- Engineering: **L** at the current evidence level; it may reduce to **M**
  only if a supported, permission-gated host handoff already exists.
- Product: **M**, with explicit pending/denied/failed/unknown states.
- AppSec/QA: **M**.
- Confidence: medium-low; gated on a host spike and an ADR decision.

**Dependencies and decisions**

- Resolve whether native permission remains the authorization gate and whether
  the panel merely initiates the operation or also approves it.
- Confirm caller identity, active root/session matching, duplicate request
  semantics, and failure rollback.
- Decide whether this supersedes or amends ADR 0003; no decision is presumed.

### D. Edit task title and description

**Recommended approach**

1. Reuse the existing task ID, task authority, bounded fields, and SQLite
   transaction model. Add a dedicated, allowlisted edit operation; do not
   permit mass assignment of status, assignee, dependencies, reports, or IDs.
2. Define who may edit: proposed default is TL run-wide and DL only for tasks
   within the DL's current scope. Decide whether editing is allowed in every
   task status. Proposed default: reject edits while an execution is active or
   a dispatch is pending, because the assignee may already be acting on an
   earlier description; permit edits in other statuses only under an explicit
   revision policy.
3. Accept an expected board/task revision or equivalent conflict token.
   Validate title (200 characters) and description (4,000 characters), then
   atomically write field changes, revision, and bounded provenance.
4. Record the actor, changed field names, timestamp, and revision without
   duplicating sensitive data in logs. Decide whether this is a task lifecycle
   event or a separate bounded audit stream, especially at the existing event
   cap.
5. Treat text as untrusted; render as text, preserve input on validation or
   conflict errors, and never change task ID, execution history, dependencies,
   or report provenance.
6. If monitoring is added, make descriptive edits distinct from progress events
   so they do not reset inactivity.

**Consequences**

- Corrects task wording without losing references or history.
- Adds conflict behavior for simultaneous edits and task transitions.
- Provenance consumes bounded event/audit capacity; at the current event cap,
  writes may be rejected unless a retention policy is defined.
- Panel editing is not assumed: plan 0006 currently specifies a read-only panel.
  Choose agent tool, panel control, or both explicitly.

**Effort**

- Engineering: **M** for a validated tool/API mutation; potentially **L** if
  panel editing, conflict UX, or new audit persistence is included.
- Product: **M**; smaller only if existing API and audit semantics can be reused.
- AppSec/QA: **S–M**.
- Confidence: medium; status policy and UI surface remain open.

**Dependencies and decisions**

- Close edit authorization, allowed statuses, expected revision, provenance,
  and conflict response.
- Decide whether editing affects task `updatedAt`, a new activity timestamp,
  or both; do not let an edit falsely indicate work progress.

### E. Monitor stalled tasks

**Recommended approach**

1. Start with an observational monitor; do not auto-reassign, interrupt, retry,
   or time out tasks in the first version.
2. Define status-specific stall predicates:
   - `todo`: distinguish unassigned backlog from an explicitly committed task.
   - `doing/pending_ack`: delivery is uncertain; show reconciliation needed,
     not a retry instruction.
   - `doing/started`: use meaningful progress signals; do not infer failure
     from a quiet session alone.
   - `review`: distinguish waiting for a reviewer from an active review
     execution; prioritize review with no owner.
   - waiting on dependencies: show blockers and age separately from inactivity.
   - terminal tasks: exclude.
3. Add a stable meaningful-activity timestamp or equivalent compact signal
   updated only by agreed lifecycle events. Do not derive indefinitely from a
   bounded event list unless retention guarantees preserve the needed signal.
   The stored session execution status is not a liveness signal after restart;
   a dependency wait likewise does not prove that the assignee is working.
4. Show the stall reason, age, owner, and safe next action. Deduplicate alerts
   and keep the monitor advisory until thresholds and escalation ownership are
   approved.
5. Evaluate false-positive rate and escalation volume before enabling
   notifications or remediation.

**Consequences**

- Exposes forgotten work and review bottlenecks without changing task state.
- Poor thresholds create alert fatigue; missing telemetry must be presented as
  uncertainty rather than a definite failure.
- Editing task text must not reset inactivity.
- Automatic remediation adds irreversible or duplicate side effects and is a
  separate policy decision.

**Effort**

- Engineering: **M** for passive status derivation and display; **L** if
  notifications, scheduling, persistence, or remediation are added.
- Product: **M** passive, **L** with notification/remediation policy.
- AppSec/QA: **M**; verify deduplication, stale signals, and no unintended
  mutation.
- Confidence: low until stall thresholds, signal semantics, and owners are
  decided.

**Dependencies and decisions**

- Define staleness thresholds per state, the source of activity, and the
  escalation owner.
- Decide which statuses are monitored and whether notification is in-product,
  task report, or another channel.
- Keep signal generation independent from descriptive edits.

### F. Task dependency and PR-event waits

**Recommended approach**

1. Keep the documented SDK/host baseline aligned at the minimum currently
   required: `@openchamber/sdk` 2.8.0 and OpenChamber `>=2.8.0`. SDK 2.8.0
   documents `contributes.waits`; the native PR wait is an OpenChamber agent
   tool, not an SDK method or an extension-contributed wait. Runtime support
   remains unverified until the supported-host smoke test is complete.
2. The extension declares the `orchestra/dependency-ready` wait. Its service
   check is scoped to the assigned pending execution and re-evaluates canonical
   task/dependency state; the wake is only a hint to the same assigned session.
   The session acknowledges the existing assignment only after readiness is
   confirmed.
3. Keep the task board and its lifecycle authoritative. A wait does not create
   another execution, acknowledge work, complete a task, or trigger automatic
   retry/reassignment. Preserve explicit assignment and the existing
   `pending_ack` reconciliation rules.
4. Permit the native PR wait only when the task has an associated GitHub PR or
   GitLab MR and the same execution must act after a PR event before it can
   report completion. The dispatch guidance uses `wait.start` with source
   `pr` and the PR/MR URL; after a wake, the session inspects the PR/MR and
   continues the same execution. A wake does not mutate Orchestra state, one
   wake ends the watch, and routine external review alone is not a reason to
   keep a task open.
5. Implementation is complete at source level in this worktree. The full suite
   passed: 332 tests across 22 files; `git diff --check` passed. The extension
   bundle and supported-host smoke test remain outstanding rollout gates; do
   not treat source tests or documented host behavior as runtime verification.
6. Before release, verify wait registration, persistence, wake, stop, and
   restart behavior in the supported runtime. Test mismatched
   run/task/execution IDs; failed, missing, unknown, and cancelled prerequisites;
   duplicate or stale wakes; concurrent readiness changes; and host/provider
   failures. A user stopping a wait does not provide a documented service
   callback, so reconciliation must not depend on receiving one.
7. Preserve fail-closed readiness: cancelled, failed, missing, or unknown
   prerequisites do not release the dependent task. Keep cancellation and
   manual recovery explicit; do not add automatic timeout, retry, or
   reassignment without separate approval.
8. Use existing bounded task/report references for wait context. Long-lived
   output belongs to the artifact-store initiative G, not to an expanded wait
   payload.
9. Keep host check limits in implementation documentation: at most 50 due
   waits per check; state capped at 4,096 characters, labels at 80, and wake
   summaries at 2,000. The service request timeout is 10 seconds; failed checks
   back off up to ten minutes, and six hours of continuous check failures
   produce an error wake. These are host check semantics, not task timeout or
   retry policy.

**Consequences**

- Reduces manual coordination when a dispatched task is waiting on
  prerequisites, without changing task assignment or lifecycle authority.
- Native PR waits can resume the same execution after relevant PR events, but
  depend on OpenChamber/provider support and do not associate PRs with tasks
  automatically.
- Host-managed waits add scheduler, persistence, cancellation, restart, and
  stale-wake risks. They do not replace canonical task state or readiness
  checks; a missed wake can strand work.
- Artifacts are not required for simple waits; long-lived handoff output remains
  part of initiative G.

**Effort**

- Engineering: source-level dependency-wait integration and dispatch guidance
  are implemented in the current worktree; host integration/recovery
  verification remains **M–L** and may become **XL** if Orchestra must provide
  scheduling or reconciliation.
- Product: **M**; the PR URL/task association remains external to the wait.
- AppSec/QA: **L**, including race, restart, duplicate, cancellation, and
  cross-run tests.
- Confidence: medium for the source contract and tests; low for host behavior
  until the supported-runtime smoke test is complete.

**Dependencies and decisions**

- SDK/host minimum is aligned at 2.8.0; verify the installed target host and
  extension bundle before release.
- Leads, saved Workflows, and remote-machine execution are excluded from this
  point; the PR wait is only a same-session host capability.
- Complete supported-host verification for persistence, restart, stop,
  provider events, and error wakes; define the owner of manual reconciliation.
- Keep task timeout disabled by default; retain explicit manual recovery and
  fail-closed behavior for cancelled prerequisites.
- No PR/task association field is added. The assigned agent uses a PR/MR URL
  only when supplied in task context; define a canonical association separately
  if a future workflow requires automatic discovery.
- Artifact references are optional for waits and remain governed by initiative
  G.

### G. Worktree criteria and support

**Recommended approach**

1. Separate a lightweight policy/runbook from optional automation. Define when
   a worktree is justified (overlapping file edits, generated bundles, or
   isolated integration), who owns it, and how task/session/root map to it.
2. Establish one owner per file area and a clean common base. Independent
   worktrees may implement against frozen contracts; integrate source before
   generating bundles.
3. Use one integration worktree for merge resolution and final package
   generation. Current `build:extension` emits the plugin, panel, and service
   bundles together; do not merge parallel stale bundles.
4. Treat `TEAM.md` as local runtime output, not a branch artifact. Integrate
   versioned generator changes, then generate any local guide after integration.
5. Require status/dirty checks before cleanup. Never remove a worktree with
   unmerged, uncommitted, or untracked user changes; define recovery and
   escalation for abandoned worktrees.
6. Add automation only after the manual lifecycle, ownership, failure, and
   cleanup rules have been exercised. OpenChamber SDK 2.8.0 documents
   `host.startSession` options for a new or existing worktree; OpenCode 2.2.7
   documents plugin worktree create/list/refresh/remove operations. These are
   primitives, not an Orchestra task-to-worktree lifecycle. A `startSession`
   timeout (180 seconds) does not prove rollback, and a failed bootstrap or
   session creation can leave its worktree behind; inspect and reconcile before
   retrying or cleanup.

**Consequences**

- Enables parallel coding while reducing source conflicts and protecting the
  active checkout.
- Worktrees isolate filesystem state, not semantic/API conflicts.
- More worktrees increase merge, review, and generated-bundle coordination.
- Unsafe cleanup can destroy user work; cleanup must fail closed.

**Effort**

- Engineering/process: **S** for criteria and runbook; **M–L** for automated
  task-to-worktree lifecycle and recovery.
- Product: **L** if users need explicit worktree ownership/state in the panel.
- AppSec/QA: **M–L**; include path/root, dirty cleanup, and concurrency cases.
- Confidence: medium-low; lifecycle ownership and desired automation are open.

**Dependencies and decisions**

- Decide whether support means documented team practice, tool assistance, or
  automated create/assign/cleanup.
- Define ownership, branch/base, session binding, integration owner, retention,
  and who may clean up.
- Preserve existing worktrees and the dirty development checkout; do not assume
  they are available for this initiative.

### H. Stable storage for reusable long-form artifacts

**Recommended approach**

1. Keep task reports bounded; do not embed long content into the 4,000-character
   report summary or the current bounded inert `references` list.
2. Decide store ownership and lifecycle before choosing a storage primitive:
   TeamRun scope, readers/writers, size/count limits, retention, deletion,
   backup/recovery, and behavior on run completion/deletion.
3. Use server-generated opaque artifact IDs and immutable versions. Each record
   should carry run/task/execution provenance, author, timestamp, media type,
   size, and optional content hash. A hash detects change; it does not prove
   authorship.
4. Authorize every read/write against the canonical TeamRun. Reject cross-run
   references and arbitrary caller-supplied paths/URLs. Bound writes and reject
   oversize input atomically rather than truncating.
5. Define report-link atomicity: either write artifact and reference in one
   transaction or specify idempotent retry, orphan cleanup, and dangling-link
   behavior.
6. Render as escaped text or sanitized Markdown with raw HTML/scripts disabled;
   restrict URL schemes. Show provenance/version and never expose bodies in
   compact task listings or notifications.
7. Treat artifact text as untrusted data when reused by agents; pass it as
   quoted/reference content, not system instructions.

**Consequences**

- Makes long output reusable without inflating board records and enables
  traceable handoffs.
- Introduces a second storage lifecycle beside the TeamRun document; atomicity,
  cleanup, capacity, and backup semantics must be explicit.
- Cross-run disclosure, stored XSS, prompt injection, stale links, and
  unbounded storage are release blockers.
- If content and report references cannot be committed together, orphan
  artifacts are a normal recovery case that must be designed, not ignored.

**Effort**

- Engineering: **M–L** for a bounded run-scoped store and safe reader;
  **L–XL** if transactional linkage, versioning, retention jobs, and a rich
  panel reader are all required.
- Product: **L**.
- AppSec/QA: **M–L**, with cross-run authorization, hostile content, limits,
  deletion, and failure recovery.
- Documentation: **M**.
- Confidence: medium-low until storage, audience, and retention are decided.

**Dependencies and decisions**

- Choose file-based versus database-backed storage only after defining ownership,
  atomicity, backup, access, size, retention, and deletion.
- Decide whether all run members may read artifacts or access follows domain or
  task ownership.
- Define immutable revisions, stale/dangling references, and retention after
  run/task deletion.
- Decide if and how artifact content can be reintroduced into an agent context.

## Recommended sequence and parallelism

1. **Contract closure:** authority and exceptions, task lifecycle/activity,
   configuration ownership, audit/revision behavior, recovery ownership, and
   host capability spikes. These decisions are shared prerequisites.
2. **Board foundations:** task editing and passive stall detection can proceed
   in parallel once authorization, revision, activity-signal, and audit
   contracts are fixed.
3. **Configuration and activation:** settle multi-config/TEAM.md semantics
   first; then implement panel activation only if the host spike and permission
   model pass.
4. **Infrastructure contracts:** define worktree ownership/cleanup and artifact
   storage/ACL/retention in parallel.
5. **Waits:** implement only after task readiness, cancellation, wake, and
   restart recovery are specified. Pair waits with artifact references only for
   long-context handoffs.
6. **Integration and rollout gates:** merge source changes in one integration
   worktree, regenerate bundles once, run focused and full regressions, conduct
   host smoke tests, and obtain independent security review. Do not ship with
   unresolved cross-run access, repeated side effects, lost-wakeup, or unsafe
   cleanup risks.

These phases define dependency order, not a required serial implementation
schedule. Worktree and artifact contract design can run concurrently; code
branches can run in parallel only after API/schema ownership is fixed.

## Consequences across the portfolio

- The portfolio is cross-cutting and likely **XL** in aggregate; per-initiative
  sizes must not be added as calendar duration because contract work, QA, and
  implementation can overlap.
- The smallest useful releases are:
  1. governance + task editing + observational stall signals;
  2. configuration/TEAM.md semantics + safe panel activation, gated by host
     capability;
  3. worktree policy and a minimal durable artifact store;
  4. waits with explicit recovery.
- Starting with passive monitoring and no automatic retries keeps the blast
  radius low. Adding automated remediation later requires separate thresholds,
  ownership, idempotency, and human-approval decisions.
- Existing `.team.yml`, TeamRun, `TEAM.md`, and task board must remain distinct
  sources of truth. Do not create a second canonical copy of team or task state.

## Open decisions before promotion

1. Does multi-configuration mean multiple saved profiles only, or concurrent
   TeamRuns in one project?
2. What is the precedence and lifecycle of generated `TEAM.md` when configs
   switch or multiple runs are active?
3. Can the panel invoke activation through a supported native permission-gated
   path without sending a chat prompt? Which ADR changes if so?
4. Which actors may edit title/description, in which states, and through which
   surface (agent tool, panel, or both)?
5. What signals and status-specific thresholds define a stalled task, and who
   owns escalation?
6. Should task text edits create lifecycle events, a separate audit event, or
   both? What is the policy at existing event caps?
7. Does the supported host/runtime honor the documented waits contract with
   the aligned SDK/host floor (`@openchamber/sdk` 2.8.0 and OpenChamber
   `>=2.8.0`)? Who owns restart and user-stop reconciliation?
8. Are timeouts, retries, or automatic reassignments forbidden by default? This
   draft assumes none.
9. Does worktree support mean a runbook, helper operations, or automatic
   task-to-worktree lifecycle?
10. Which artifact readers may access a record, and how do ownership, retention,
    deletion, versions, backup, and run closure interact?
11. Does a wait handoff require an artifact reference, or is bounded task/report
    context sufficient for the first version?
12. What are the acceptable per-feature effort ceiling, release slice, and
    quality gates? Current sizes are comparative, not calendar commitments.

## Runtime documentation consulted

These are documentation findings, not local runtime verification:

- OpenChamber SDK 2.8.0 guest-service docs describe `contributes.waits`,
  including `/waits/start` and `/waits/check`:
  [GUEST_SERVICES.md](https://github.com/openchamber/openchamber/blob/v2.8.0/packages/sdk/GUEST_SERVICES.md).
- OpenChamber 2.8.0 describes wait persistence and session wake/stop behavior:
  [extension waits documentation](https://github.com/openchamber/openchamber/blob/v2.8.0/packages/web/server/lib/extension-waits/DOCUMENTATION.md).
- OpenChamber SDK 2.8.0 documents `host.startSession` worktree options and
  partial-failure behavior:
  [host SDK documentation](https://github.com/openchamber/openchamber/blob/v2.8.0/packages/docs/content/docs/sdk/host.mdx).
- OpenCode plugin 2.2.7 documents `ctx.worktree` operations:
  [plugin server documentation](https://github.com/anomalyco/opencode/blob/v2.2.7/services/site/src/docs/content/build/plugins/server.mdx).
- Orchestra declares OpenChamber `>=2.8.0` and `@openchamber/sdk` `2.8.0`
  in `package.json`. This aligns the documented waits contract with the
  minimum host version; confirm the installed target host/runtime before
  release.

The host-owned wait record survives server restart, but Orchestra must still
recheck the TeamRun's authoritative dependency state after a wake. Stop,
cancel, and host check-failure behavior must not be confused with task
completion, task timeout, or permission to retry dispatch.

## Documentation updates when decisions are approved

Update existing canonical sources rather than copy their contracts into this
draft:

- `TEAM.md` generator and team-management docs for TL–DL routing and config
  behavior.
- `team-data-model.md`, `rules.yaml`, and `GLOSSARY.md` for lifecycle,
  timestamps/activity, edits, waits, and artifact references.
- ADRs for changes to activation authority, persistence, or recovery guarantees.
- A worktree runbook and a separate wait/recovery runbook if repeated operations
  are introduced.
- Tool/API and panel documentation after contracts stabilize.
- The approved execution plan and its acceptance criteria only after the grill
  and explicit approval. Keep this draft as the sole exploratory source until
  then.

## Promotion criteria

- The user resolves the open decisions or explicitly defers them out of scope.
- Each included initiative has a source-of-truth contract, owner, dependencies,
  failure and recovery behavior, and measurable acceptance criteria.
- Runtime-dependent claims have evidence from a supported host/version; unknowns
  remain labeled as unknown.
- Effort estimates have explicit scope, confidence, and a shared basis; QA and
  implementation effort are not double-counted.
- The user completes a grill and explicitly approves promotion to an execution
  plan. This draft alone authorizes no implementation.
