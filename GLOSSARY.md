# Orchestra Team Model

This glossary defines the team and work-planning terms used in Orchestra.

## Team structure

**Entity**:
Generic term for an object in the model.

**Team**:
A group of agents with defined roles, coordinated by a Team Lead for one run.

**Team Run**:
One team activity rooted in a main OpenCode session. Its team structure,
sessions, and board belong to that run.

**Run**:
Short form of Team Run. Use Team Run when the distinction from other kinds of
runs matters.

**Board**:
The work-planning view for one Team Run, comprising its tasks, task
dependencies, executions, and task lifecycle events. It is an optional part of
the run document, not a separate record or storage key.

**Agent**:
An entity entrusted with work for the team. Each agent has exactly one role.

**Acronym**:
A short code, unique within a Team Run, used to refer to that agent.

**Team Member**:
An agent participating in one Team Run, associated with one OpenCode session in
that run and identified by a unique acronym. The team structure is fixed for the
run.

**Model**:
The technology used by an agent; it can be replaced independently of the
agent.

**Role**:
A set of instructions and responsibilities for a specific kind of work. A
team may have multiple agents with the same role.

**Team Lead**:
The agent responsible for coordinating the team as a whole.

**Domain Lead**:
The agent responsible for coordinating work and agents in a specific domain.

**Domain**:
An area of responsibility with a Domain Lead and participating team members.
Within a Team Run, an agent may participate in no Domains or one Domain, but
never in more than one.

**Session**:
An OpenCode conversation associated with exactly one team member in a run. Its
state is embedded in the member record; session parent/child relationships
define the fixed team hierarchy.

## Work organization

**Task**:
The smallest unit of work, defined by an objective and a verifiable expected
result, independently of who performs it. Its ID is the identifier agents use
and is reused by all schema references. The server generates it as `TASK-` plus
six lowercase hexadecimal characters; it is immutable within the run and an
agent never supplies it. The same task can have multiple independent
executions.

**Task Assignee**:
The team member assigned to perform the task's next execution. A task may be
unassigned between executions. The assignee is distinct from the person
authorized to manage the task or approve its result.

**Task Manager**:
The Team Lead or an authorized Domain Lead who manages a task within their
scope, including assigning or changing its assignee. Managing a task does not
make that agent its assignee; task management need not always pass through the
Team Lead.

**Task Execution**:
An agent's attempt to complete a task, with its own status and result. Statuses
are `pending_ack`, `started`, `concluded`, and `interrupted`; the attempt is
created `pending_ack` at dispatch and becomes `started` on acknowledgment. Its
`EXEC-` identifier is separate from the task ID and from the assignment UUID.
An agent and a task can each have only one active execution at a time.

**Task Status**:
The board state of a task: `todo`, `doing`, `review`, `done`, or the terminal
`cancelled`. `review` means an execution result is awaiting a task manager's
decision; a Reviewer may be assigned while the task remains in this status.
`cancelled` is not a board column; cancelled tasks appear in a separate
read-only section. A blocked badge is derived and is not a status.

**Workstream**:
Deferred to v1.1. A workstream is not persisted, not shown, and not filtered in
the current Board.
_Avoid_: Phase, Step

**Task Dependency**:
A blocking relationship in which one task cannot proceed until another task is
`done` with a latest submitted execution report whose outcome is `completed`.
Readiness is derived on every read, never stored. A cancelled prerequisite does
not satisfy a dependency.

**Execution Report**:
An execution's free-text summary plus structured outcome, modified files, test
results, and optional references. It is the canonical record of that attempt. A
task keeps the latest three full reports; older ones become immutable stubs
that keep the outcome, the submission time, and a content hash.

**Task Report**:
A read-time view of the most recent submitted Execution Report for a task; it
does not replace the report's execution provenance and is never stored on the
task.

**Assignment**:
The dispatch and acknowledgment handshake for one attempt. It carries a
transport correlation UUID, the task ID, and the execution ID. It is neither a
task identity nor a task status, and agents never supply it. The acknowledgment
is the only proof that the attempt was delivered and started; there is no
delivery marker.

**Legacy Assignment**:
An assignment written before the Board existed, without a task ID. It stays
visible in a read-only panel section until it reaches a terminal status and is
never converted into a task.

**Task Event**:
A board provenance record for one change to a task: creation, assignment,
acknowledgment, block, report, review acceptance or rework, reassignment,
interruption, cancellation, or a dependency addition or removal. Task events
are distinct from the sensitive permission audit.

**Report Stub**:
An immutable replacement for a retired full Execution Report. It keeps the
outcome, the submission time, and the content hash, so dependency and review
checks keep working after the full text is dropped.

**Blocked Badge**:
A derived display for a blocked acknowledgment on a `doing` task or a blocked
report on a `review` task. It is not a Task Status and does not add a column.

**Workflow**:
The organization of a team's work through tasks and their dependencies,
including which work proceeds sequentially or in parallel. Workstream grouping
is deferred to v1.1.
_Avoid_: Workplan
