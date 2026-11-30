import { clipText, type MemberAssignmentView } from "./assignments"
import {
  BOARD_COLUMNS, columnOf, legacyAssignments, type BoardState, type BoardTask,
  type TaskDetail, type TaskReport, type TaskStatus,
} from "./board"

export type BoardViewInput = {
  state: BoardState
  openTaskId: string | null
  detail: TaskDetail | null
  detailFailed: boolean
  visibleTaskCounts?: Partial<Record<TaskStatus, number>>
  loading?: boolean
  closed?: boolean
  now: number
}

type AssignmentStatus = NonNullable<MemberAssignmentView["assignment"]>["status"]
type ExecutionStatus = NonNullable<TaskDetail["execution"]>["status"]

const LEGACY_TASK_LIMIT = 200
export const TASKS_PER_BATCH = 5

export function initialVisibleTaskCount(total: number) {
  return Math.min(TASKS_PER_BATCH, total)
}

export function nextVisibleTaskCount(current: number, total: number) {
  return Math.min(current + TASKS_PER_BATCH, total)
}

const COLUMN_LABELS = Object.fromEntries(
  BOARD_COLUMNS.map((column) => [column.status, column.label]),
) as Record<Exclude<TaskStatus, "cancelled">, string>

const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  ...COLUMN_LABELS,
  cancelled: "Cancelled",
}

const ASSIGNMENT_LABELS: Record<AssignmentStatus, string> = {
  pending_ack: "Pending acknowledgment",
  started: "In progress",
  blocked: "Blocked",
  completed: "Completed",
}

const EXECUTION_LABELS: Record<ExecutionStatus, string> = {
  pending_ack: "Pending acknowledgment",
  started: "In progress",
  concluded: "Concluded",
  interrupted: "Interrupted",
}

const OUTCOME_LABELS: Record<TaskReport["outcome"], string> = {
  completed: "Completed",
  partial: "Partial",
  blocked: "Blocked",
}

function reportOutcomeIcon(outcome: TaskReport["outcome"] | undefined) {
  if (!outcome) return ""
  const shape = outcome === "completed"
    ? '<circle cx="8" cy="8" r="6"/><path d="m5 8 2 2 4-4"/>'
    : outcome === "partial"
      ? '<circle cx="8" cy="8" r="6"/><path class="task-outcome-fill" d="M8 2a6 6 0 0 0 0 12z"/>'
      : '<circle cx="8" cy="8" r="6"/><path d="M5 8h6"/>'
  return `<span class="task-outcome task-outcome--${outcome}" title="Latest report: ${
    OUTCOME_LABELS[outcome]
  }" aria-hidden="true"><svg viewBox="0 0 16 16" focusable="false">${shape}</svg></span>`
}

// Task, member and report text is model-authored data. Every dynamic value
// goes through this helper before it reaches markup.
function escape(value: unknown) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]!)
}

function elapsedSince(
  startedAt: string | undefined,
  now: number,
  endedAt?: string,
) {
  if (!startedAt) return ""
  const at = Date.parse(startedAt)
  if (!Number.isFinite(at)) return ""
  const end = endedAt ? Date.parse(endedAt) : now
  const seconds = Math.floor(Math.max(
    0,
    (Number.isFinite(end) ? end : now) - at,
  ) / 1000)
  if (seconds < 60) return `${seconds} sec`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`
}

// Newest updates lead within each status category. Dated ties and undated
// tasks retain API order; missing or invalid timestamps sort last.
export function sortTasks(tasks: BoardTask[]) {
  return tasks
    .map((task, index) => ({
      task,
      index,
      updatedAt: task.updatedAt ? Date.parse(task.updatedAt) : NaN,
    }))
    .sort((a, b) => {
      const aDated = Number.isFinite(a.updatedAt)
      const bDated = Number.isFinite(b.updatedAt)
      if (aDated !== bDated) return aDated ? -1 : 1
      if (aDated && bDated && a.updatedAt !== b.updatedAt) {
        return b.updatedAt - a.updatedAt
      }
      return a.index - b.index
    })
    .map(({ task }) => task)
}

function localTime(
  value: string | undefined,
  options?: Intl.DateTimeFormatOptions,
) {
  if (!value) return ""
  const at = Date.parse(value)
  if (!Number.isFinite(at)) return ""
  return new Date(at).toLocaleString(undefined, options)
}

function latestTaskDate(task: BoardTask) {
  const created = task.createdAt ? Date.parse(task.createdAt) : NaN
  const updated = task.updatedAt ? Date.parse(task.updatedAt) : NaN
  if (Number.isFinite(updated) &&
    (!Number.isFinite(created) || updated > created)) {
    return { label: "Updated", value: task.updatedAt! }
  }
  return Number.isFinite(created)
    ? { label: "Created", value: task.createdAt! }
    : null
}

const TEST_LABELS = {
  passed: "Passed",
  failed: "Failed",
  not_run: "Not run",
} as const

function agentColorValue(color: string | undefined) {
  if (!color) return undefined
  if (color.startsWith("#")) return color
  return {
    primary: "var(--primary, #df7b42)",
    secondary: "var(--surface-muted-foreground, #9a978e)",
    accent: "var(--primary, #df7b42)",
    success: "var(--status-success, #7db84e)",
    warning: "var(--status-warning, #e5b84b)",
    error: "var(--status-error, #ef5547)",
    info: "var(--status-info, #6ba8d6)",
  }[color]
}

function cardFields(task: BoardTask, now: number, showLatestDate = true) {
  const elapsed = elapsedSince(task.startedAt, now, task.endedAt)
  const latestDate = showLatestDate ? latestTaskDate(task) : null
  const assigneeColor = agentColorValue(task.assignee?.color)
  const executionStarted = task.executionStatus === "started" &&
    (task.status === "doing" || task.status === "review")
  return `<span class="task-meta"><span class="task-identity"><code class="task-id">${escape(task.id)}</code>${
    task.dependsOn.length
      ? '<svg class="task-dependency-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 9.5 9.5 6.5M5.25 11.5H4a3 3 0 0 1 0-6h2m4 0h2a3 3 0 0 1 0 6h-1.25" /></svg>'
      : ""
  }</span>${
    elapsed
       ? `<time class="task-runtime" data-started-at="${escape(task.startedAt)}"${task.endedAt ? ` data-ended-at="${escape(task.endedAt)}"` : ""} title="Elapsed since execution started">${executionStarted ? '<span class="task-live-dot" aria-label="Execution active"></span>' : ""}<span class="task-runtime-value">${escape(elapsed)}</span></time>`
      : ""
  }</span>
        <span class="task-title-row"><strong class="task-title">${
    escape(task.title)
  }</strong></span>${
    task.assignee
      ? `<span class="task-assignee"><span class="task-assignee-dot" aria-hidden="true"${
        assigneeColor ? ` style="background-color:${escape(assigneeColor)}"` : ""
      }></span>${escape(task.assignee.name)}${
        task.assignee.acronym
          ? ` <span class="muted">(${escape(task.assignee.acronym)})</span>`
          : ""
      }</span>`
      : ""
  }${
    latestDate
      ? `<time class="task-last-date" datetime="${escape(latestDate.value)}"><span>${latestDate.label}</span> · ${escape(localTime(latestDate.value, {
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }))}${reportOutcomeIcon(task.reportOutcome)}</time>`
      : ""
  }`
}

export function updateTaskRuntimes(root: ParentNode, now = Date.now()) {
  for (const element of root.querySelectorAll<HTMLElement>("[data-started-at]")) {
    const elapsed = elapsedSince(
      element.dataset.startedAt,
      now,
      element.dataset.endedAt,
    )
    if (elapsed) {
      const value = element.querySelector<HTMLElement>(".task-runtime-value")
      if (value) value.textContent = elapsed
    }
  }
}

function reportRows(report: TaskReport | null) {
  if (!report) return "No report yet."
  const files = report.filesModified.length
    ? `<ul>${report.filesModified.map((file) =>
      `<li>${escape(file)}</li>`,
    ).join("")}</ul>`
    : "None"
  const tests = report.tests.length
    ? `<ul>${report.tests.map((test) =>
      `<li>${escape(test.name)} — ${
        escape(TEST_LABELS[test.result])
      }</li>`,
    ).join("")}</ul>`
    : "None"
  // References stay inert: the panel never turns model text into a link.
  const references = report.references.length
    ? `<ul>${report.references.map((reference) =>
      `<li>${escape(reference)}</li>`,
    ).join("")}</ul>`
    : "None"
  return `<dl class="task-report">
          <dt>Outcome</dt><dd>${escape(OUTCOME_LABELS[report.outcome])}</dd>
          <dt>Summary</dt><dd>${escape(report.summary) || "None"}</dd>
          <dt>Files modified</dt><dd>${files}</dd>
          <dt>Tests</dt><dd>${tests}</dd>
          <dt>References</dt><dd>${references}</dd>${
    report.submittedAt
      ? `\n          <dt>Submitted</dt><dd>${
        escape(localTime(report.submittedAt)) || "Unknown"
      }</dd>`
      : ""
  }
        </dl>`
}

function detailRows(detail: TaskDetail) {
  const dependencies = detail.dependencies.length
    ? `<ul class="task-dependencies">${detail.dependencies.map((dependency) =>
      `<li><code>${escape(dependency.id)}</code> ${
        escape(dependency.title)
      } (${escape(TASK_STATUS_LABELS[dependency.status])})</li>`,
    ).join("")}</ul>`
    : "None"
  const execution = detail.execution
    ? `<code>${escape(detail.execution.id)}</code> ${
      escape(EXECUTION_LABELS[detail.execution.status])
    }`
    : "No active execution"
  const assignee = detail.assignee
    ? `${escape(detail.assignee.name)} · ${escape(detail.assignee.acronym)}`
    : "Unassigned"
  return `<dl class="task-rows">
          <dt>Task ID</dt><dd><code>${escape(detail.id)}</code></dd>
          <dt>Status</dt><dd>${escape(TASK_STATUS_LABELS[detail.status])}</dd>
          <dt>Assignee</dt><dd>${assignee}</dd>
          <dt>Created</dt><dd>${
    escape(localTime(detail.createdAt)) || "Unknown"
  }</dd>
          <dt>Updated</dt><dd>${
    escape(localTime(detail.updatedAt)) || "Unknown"
  }</dd>
          <dt class="task-dependencies-label">Dependencies</dt>
          <dd class="task-dependencies-list">${dependencies}</dd>
          <dt>Current execution</dt><dd>${execution}</dd>
          <dt class="task-report-label">Latest report</dt>
          <dd class="task-report-details">${reportRows(detail.report)}</dd>
        </dl>`
}

function detailMarkup(
  task: BoardTask,
  input: BoardViewInput,
  detailId: string,
) {
  const detail = input.detail && input.detail.id === task.id
    ? input.detail
    : null
  const body = input.detailFailed
    ? '<p class="error">The task detail could not be read.</p>'
    : detail
      ? detailRows(detail)
      : '<p class="muted">Loading task detail…</p>'
  return `<div id="${escape(detailId)}" class="task-detail" role="region"${
    !input.detailFailed && !detail ? ' aria-busy="true"' : ""
  } aria-label="Task ${escape(task.id)} detail">${body}</div>`
}

function columnLabel(task: BoardTask) {
  return TASK_STATUS_LABELS[task.status]
}

function openCard(task: BoardTask, input: BoardViewInput) {
  const detailId = `detail-${task.id}`
  const open = input.openTaskId === task.id
  const detail = input.detail?.id === task.id ? input.detail : null
  const label = [
    `Task ${task.id}: ${task.title}`,
    columnLabel(task),
    task.assignee ? `assigned to ${task.assignee.acronym}` : "unassigned",
    ...(task.dependsOn.length ? ["has dependencies"] : []),
    ...(task.reportOutcome
      ? [`latest report ${OUTCOME_LABELS[task.reportOutcome].toLowerCase()}`]
      : []),
    ...(task.blocked ? ["blocked"] : []),
  ].join(", ")
  return `<li class="task${task.blocked ? " blocked" : ""}">
      <button type="button" class="task-open" data-open="${
    escape(task.id)
  }" aria-expanded="${open}" aria-controls="${escape(detailId)}" aria-label="${
    escape(label)
  }">
        ${cardFields(task, input.now, !open)}
      </button>${
    open
      ? `
      ${!input.detailFailed
        ? `<p class="task-description-preview${
          !detail ? " muted" : ""
        }">${detail
          ? escape(detail.description) || "No description."
          : "Loading description…"
        }</p>`
        : ""}
      <div class="task-detail-actions">
        <button type="button" class="task-copy" data-copy="${
          escape(task.id)
        }">Copy task ID</button>
        <button type="button" class="task-copy" data-open="${
          escape(task.id)
        }" aria-label="Close task detail">Close</button>
      </div>
      ${detailMarkup(task, input, detailId)}`
      : ""
  }
    </li>`
}

function cancelledCard(task: BoardTask, now: number) {
  return `<li class="task${task.blocked ? " blocked" : ""}">
        ${cardFields(task, now)}
      </li>`
}

function legacyItem(member: MemberAssignmentView) {
  const assignment = member.assignment
  if (!assignment) return ""
  return `<li class="legacy">
      <strong>${escape(member.acronym)} · ${escape(member.name)}</strong>
      <span class="badge">Assignment · ${
    escape(ASSIGNMENT_LABELS[assignment.status])
  }</span>
      <p class="muted">${
    escape(clipText(assignment.task, LEGACY_TASK_LIMIT))
  }</p>
    </li>`
}

export function renderBoard(input: BoardViewInput) {
  const { state } = input
  if (input.closed) {
    return `<section class="board" aria-labelledby="board-heading">
      <h2 id="board-heading">Task board</h2>
      <p class="muted">Team closed. Activate a team to start a new board.</p>
    </section>`
  }
  const hasTasks = state.tasks.length > 0
  const banners = `${
    state.tasksTruncated
      ? '<p class="muted board-banner">Some tasks are not shown. The board is incomplete.</p>'
      : ""
  }${state.truncated
    ? '<p class="muted board-banner">Some team members are not shown.</p>'
    : ""}${state.boardError
    ? `<p class="error board-banner"${
      state.boardErrorAlert ? ' role="alert"' : ""
    }>${escape(state.boardError)}</p>`
    : ""}`
  const empty = hasTasks
    ? ""
    : input.loading
      ? '<p class="muted" aria-busy="true">Loading the board…</p>'
      : '<p class="muted">No tasks yet. Tasks appear when the Team Lead creates or assigns work.</p>'
  const columns = BOARD_COLUMNS.map((column) => {
    const ordered = sortTasks(
      state.tasks.filter((task) => columnOf(task) === column.status),
    )
    const tasks = ordered.slice(
      0,
      input.visibleTaskCounts?.[column.status] ??
        initialVisibleTaskCount(ordered.length),
    )
    const visibleLimit = input.visibleTaskCounts?.[column.status] ??
      initialVisibleTaskCount(ordered.length)
    const body = tasks.length
      ? tasks.map((task) => openCard(task, input)).join("")
      : ""
    const note = !tasks.length && hasTasks
      ? '<p class="muted">No tasks.</p>'
      : ""
    return `<section class="board-column" aria-labelledby="column-${column.status}">
      <h3 id="column-${column.status}"><span class="board-dot board-dot--${column.status}" aria-hidden="true"></span>${
      escape(column.label)
    } <span class="count">${ordered.length}</span></h3>
      <ul id="board-list-${column.status}" class="board-list">${body}</ul>${
      ordered.length > tasks.length
        ? `<button type="button" class="board-show-more" data-show-more="${
          column.status
        }" aria-controls="board-list-${column.status}">Show more</button>`
        : ""
    }${
      visibleLimit > TASKS_PER_BATCH && tasks.length > TASKS_PER_BATCH
        ? `<button type="button" class="board-show-more" data-hide-tasks="${
          column.status
        }" aria-controls="board-list-${column.status}">Show fewer tasks</button>`
        : ""
    }${note}
    </section>`
  }).join("")
  const cancelledOrdered = sortTasks(
    state.tasks.filter((task) => task.status === "cancelled"),
  )
  const cancelled = cancelledOrdered.slice(
    0,
    input.visibleTaskCounts?.cancelled ??
      initialVisibleTaskCount(cancelledOrdered.length),
  )
  const cancelledLimit = input.visibleTaskCounts?.cancelled ??
    initialVisibleTaskCount(cancelledOrdered.length)
  const cancelledSection = cancelled.length
    ? `<section class="board-column board-cancelled" aria-labelledby="column-cancelled">
      <h3 id="column-cancelled" tabindex="-1"><span class="board-dot board-dot--cancelled" aria-hidden="true"></span>Cancelled <span class="count">${
      cancelledOrdered.length
    }</span></h3>
      <ul id="board-list-cancelled" class="board-list">${
      cancelled.map((task) => cancelledCard(task, input.now)).join("")
    }</ul>${
      cancelledOrdered.length > cancelled.length
        ? '<button type="button" class="board-show-more" data-show-more="cancelled" aria-controls="board-list-cancelled">Show more</button>'
        : ""
    }${
      cancelledLimit > TASKS_PER_BATCH &&
      cancelled.length > TASKS_PER_BATCH
        ? '<button type="button" class="board-show-more" data-hide-tasks="cancelled" aria-controls="board-list-cancelled">Show fewer tasks</button>'
        : ""
    }
    </section>`
    : ""
  const legacy = legacyAssignments(state.members)
  const legacySection = legacy.length
    ? `<section class="board-legacy" aria-labelledby="legacy-heading">
      <h3 id="legacy-heading">Legacy assignments</h3>
      <p class="muted">These assignments predate task IDs.</p>
      <ul class="board-list">${legacy.map(legacyItem).join("")}</ul>
    </section>`
    : ""
  const extra = `${cancelledSection}${legacySection}`
  return `<section class="board" aria-labelledby="board-heading">
    <h2 id="board-heading">Task board</h2>
    ${banners}${empty}<div class="board-columns">${columns}</div>${
    extra ? `<div class="board-extra">${extra}</div>` : ""
  }
  </section>`
}
