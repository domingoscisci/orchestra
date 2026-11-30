# 0006: Make review handoff an explicit task assignment

Status: Accepted
Date: 2026-11-27
Decision owners: Domingo Scisci
Related: [plan 0006](../planning/0006-approved-task-board-api-and-panel.md),
[task board ADR](0005-task-board-persistence.md),
[team data model](../model/team-data-model.md)

## Context

`report_task` concludes an execution and moves its task to `review`. Keeping the
previous executor as the task assignee makes the board show the Developer as
responsible after that execution has ended. Review work also needs an explicit
next owner without requiring every handoff to pass through the Team Lead.

## Decision

- A task assignee is the member assigned to the next execution, not a record of
  who performed the previous one. Clear `assigneeMemberId` when an execution is
  reported or interrupted, when the task is accepted, and when it is cancelled.
- After a completed work report, the task enters `review` without an assignee.
  The Team Lead or an authorized Domain Lead chooses the next owner.
- Add `assign_review_task(taskId, agent)`. It requires a task in `review` with a
  latest completed report, creates a pending execution and dispatches the
  Reviewer, sets the Reviewer as assignee, and leaves task status as `review`.
- The Reviewer acknowledges and reports through the existing
  `acknowledge_task` and `report_task` tools. A completed report means the review
  execution is complete; it does not itself accept the task. The task manager
  then uses `review_task` to accept or request rework.
- Reject final review while a review execution is active. A review handoff must
  not assign the member who performed the latest execution.
- TL authority remains run-wide. A Domain Lead may manage a task when its
  current assignee, or its latest execution member while unassigned, belongs to
  that Domain Lead's domain. Review assignees must also be in that domain.
- `done` and `cancelled` tasks have no current assignee. Execution history and
  task events retain who performed work and who made the terminal decision.

## Consequences

- `review` covers both waiting for a Reviewer and an active review execution.
  An active execution prevents another handoff or final review.
- An unassigned task between executions remains manageable by its Domain Lead
  through the latest execution's domain; no extra persisted manager field is
  introduced.
- Review reports reuse the existing execution-report contract. The latest
  completed report remains the acceptance gate.
- The panel continues to be read-only; it displays the current assignee or an
  unassigned state.
