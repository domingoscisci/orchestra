import { parseAssignmentSnapshot, type MemberAssignmentView } from "./assignments"

export type TaskStatus = "todo" | "doing" | "review" | "done" | "cancelled"
export const TASK_STATUSES: TaskStatus[] = [
  "todo", "doing", "review", "done", "cancelled",
]
// Cancelled is terminal and lives outside the four workflow columns.
export const BOARD_COLUMNS: Array<{
  status: Exclude<TaskStatus, "cancelled">
  label: string
}> = [
  { status: "todo", label: "To do" },
  { status: "doing", label: "In progress" },
  { status: "review", label: "In review" },
  { status: "done", label: "Done" },
]

export type BoardTask = {
  id: string
  title: string
  status: TaskStatus
  assignee: { acronym: string; name: string; color?: string } | null
  blocked: boolean
  reportOutcome?: "completed" | "partial" | "blocked"
  executionStatus?: "pending_ack" | "started"
  startedAt?: string
  endedAt?: string
  dependsOn: string[]
  createdAt?: string
  updatedAt?: string
}

export type BoardResponse =
  | { active: false }
  | {
    active: true
    run: string
    tasks: BoardTask[]
    members: MemberAssignmentView[]
    truncated: boolean
    tasksTruncated: boolean
  }

export type BoardState = {
  activeTeamId: string
  sessionTeamActive: boolean
  run: string | null
  tasks: BoardTask[]
  members: MemberAssignmentView[]
  truncated: boolean
  tasksTruncated: boolean
  boardError: string | null
  boardErrorAlert: boolean
}

export function shouldApplyBoardRead(input: {
  requestGeneration: number
  currentGeneration: number
  requestRun: string | null
  currentRun: string | null
  responseRun: string | null
  allowRunSwitch: boolean
}) {
  if (input.requestGeneration !== input.currentGeneration) return false
  if (input.requestRun !== input.currentRun) return false
  if (!input.responseRun || !input.currentRun) return true
  return input.responseRun === input.currentRun || input.allowRunSwitch
}

export function activeTeamView(input: {
  active: boolean
  previouslyActive: boolean
}): "active" | "closed" | "inactive" {
  if (input.active) return "active"
  return input.previouslyActive ? "closed" : "inactive"
}

export type TaskReport = {
  outcome: "completed" | "partial" | "blocked"
  summary: string
  filesModified: string[]
  tests: Array<{ name: string; result: "passed" | "failed" | "not_run" }>
  references: string[]
  submittedAt?: string
}

export type TaskDetail = BoardTask & {
  description: string
  execution: {
    id: string
    status: "pending_ack" | "started" | "concluded" | "interrupted"
    startedAt?: string
    endedAt?: string
  } | null
  dependencies: Array<{ id: string; title: string; status: TaskStatus }>
  report: TaskReport | null
}

const MAX_RUN_LENGTH = 200
const MAX_TASKS = 200
const MAX_TITLE = 200
const MAX_DESCRIPTION = 4000
const MAX_SUMMARY = 4000
const MAX_FILES = 100
const MAX_TESTS = 50
const MAX_REFERENCES = 20
const MAX_DEPENDS_ON = 25
const MAX_TEXT = 4096
const SCHEMA_VERSION = 1

const TASK_ID = /^TASK-[0-9a-f]{6}$/
const EXEC_ID = /^EXEC-[0-9a-f]{6}$/
const REPORTS = ["completed", "partial", "blocked"]
const TEST_RESULTS = ["passed", "failed", "not_run"]
const EXEC_STATUSES = ["pending_ack", "started", "concluded", "interrupted"]

function invalid(): never {
  throw new Error("Invalid task board response from the Orchestra service.")
}

function cleanText(value: string) {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function text(value: unknown, limit: number, required = false) {
  if (value === undefined && !required) return ""
  if (typeof value !== "string" || value.length > limit) invalid()
  const cleaned = cleanText(value)
  if (required && !cleaned) invalid()
  return cleaned
}

function id(value: unknown, pattern: RegExp) {
  if (typeof value !== "string" || !pattern.test(value)) invalid()
  return value
}

function agentColor(value: unknown) {
  if (typeof value !== "string") return undefined
  if (/^#[\da-f]{6}$/i.test(value)) return value
  return ["primary", "secondary", "accent", "success", "warning", "error", "info"]
      .includes(value)
    ? value
    : undefined
}

function list(value: unknown, limit: number) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > limit) invalid()
  return value
}

function date(value: unknown) {
  if (value === undefined) return undefined
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) invalid()
  return value
}

function sortDate(value: unknown) {
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.length > MAX_TEXT ||
    !Number.isFinite(Date.parse(value))) return undefined
  return value
}

function parseTask(entry: unknown): BoardTask {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) invalid()
  const task = entry as Record<string, unknown>
  if (typeof task.status !== "string" ||
    !TASK_STATUSES.includes(task.status as TaskStatus)) invalid()
  if (task.blocked !== undefined && typeof task.blocked !== "boolean") invalid()
  let assignee: BoardTask["assignee"] = null
  if (task.assignee !== null && task.assignee !== undefined) {
    if (typeof task.assignee !== "object") invalid()
    const raw = task.assignee as Record<string, unknown>
    const color = agentColor(raw.color)
    assignee = {
      acronym: text(raw.acronym, MAX_TEXT, true),
      name: text(raw.name, MAX_TEXT, true),
      ...(color ? { color } : {}),
    }
  }
  const dependsOn = list(task.dependsOn, MAX_DEPENDS_ON)
    .map((value) => id(value, TASK_ID))
  const createdAt = sortDate(task.createdAt)
  const updatedAt = sortDate(task.updatedAt)
  if (task.reportOutcome !== undefined &&
    task.reportOutcome !== "completed" &&
    task.reportOutcome !== "partial" &&
    task.reportOutcome !== "blocked") invalid()
  if (task.executionStatus !== undefined &&
    task.executionStatus !== "pending_ack" && task.executionStatus !== "started") {
    invalid()
  }
  const startedAt = sortDate(task.startedAt)
  const endedAt = sortDate(task.endedAt)
  return {
    id: id(task.id, TASK_ID),
    title: text(task.title, MAX_TITLE, true),
    status: task.status as TaskStatus,
    assignee,
    blocked: task.blocked === true,
    ...(task.reportOutcome !== undefined
      ? { reportOutcome: task.reportOutcome }
      : {}),
    ...(task.executionStatus !== undefined
      ? { executionStatus: task.executionStatus }
      : {}),
    ...(startedAt !== undefined ? { startedAt } : {}),
    ...(endedAt !== undefined ? { endedAt } : {}),
    dependsOn: Array.from(new Set(dependsOn)),
    ...(createdAt !== undefined ? { createdAt } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
  }
}

// The board is one read for the whole run: a single invalid item rejects it so
// the panel keeps the last good snapshot instead of rendering a partial board.
export function parseBoardResponse(body: string): BoardResponse {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return invalid()
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) invalid()
  const value = parsed as Record<string, unknown>
  if (value.active === false) return { active: false }
  if (value.active !== true) invalid()
  // Legacy compatibility covers missing task fields, never the schema version.
  if (value.schemaVersion !== SCHEMA_VERSION) invalid()
  const run = text(value.run, MAX_RUN_LENGTH, true)
  if (value.truncated !== undefined && typeof value.truncated !== "boolean") invalid()
  if (value.tasksTruncated !== undefined &&
    typeof value.tasksTruncated !== "boolean") invalid()
  let members: MemberAssignmentView[]
  try {
    members = parseAssignmentSnapshot(value.members)
  } catch {
    return invalid()
  }
  let tasks: BoardTask[] = []
  if (value.tasks !== undefined) {
    if (!Array.isArray(value.tasks) || value.tasks.length > MAX_TASKS) invalid()
    const seen = new Set<string>()
    tasks = value.tasks.map((entry) => {
      const task = parseTask(entry)
      if (seen.has(task.id)) invalid()
      seen.add(task.id)
      return task
    })
  }
  return {
    active: true,
    run,
    tasks,
    members,
    truncated: value.truncated === true,
    tasksTruncated: value.tasksTruncated === true,
  }
}

function parseReport(entry: unknown): TaskReport {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) invalid()
  const report = entry as Record<string, unknown>
  if (typeof report.outcome !== "string" || !REPORTS.includes(report.outcome)) invalid()
  const tests = list(report.tests, MAX_TESTS).map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) invalid()
    const test = value as Record<string, unknown>
    if (typeof test.result !== "string" || !TEST_RESULTS.includes(test.result)) invalid()
    return {
      name: text(test.name, MAX_TEXT, true),
      result: test.result as TaskReport["tests"][number]["result"],
    }
  })
  return {
    outcome: report.outcome as TaskReport["outcome"],
    summary: text(report.summary, MAX_SUMMARY),
    filesModified: list(report.filesModified, MAX_FILES)
      .map((value) => text(value, MAX_TEXT, true)),
    tests,
    references: list(report.references, MAX_REFERENCES)
      .map((value) => text(value, MAX_TEXT, true)),
    ...(report.submittedAt !== undefined
      ? { submittedAt: date(report.submittedAt)! }
      : {}),
  }
}

// The detail read is for one opened task, so it fails closed on its own and the
// card stays useful: the panel keeps the compact fields and hides the rest.
export function parseTaskDetail(body: string): TaskDetail {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return invalid()
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) invalid()
  const value = parsed as Record<string, unknown>
  if (value.schemaVersion !== SCHEMA_VERSION) invalid()
  const task = parseTask(value.task)
  let execution: TaskDetail["execution"] = null
  if (value.execution !== null && value.execution !== undefined) {
    if (typeof value.execution !== "object") invalid()
    const raw = value.execution as Record<string, unknown>
    if (typeof raw.status !== "string" || !EXEC_STATUSES.includes(raw.status)) invalid()
    execution = {
      id: id(raw.id, EXEC_ID),
      status: raw.status as NonNullable<TaskDetail["execution"]>["status"],
      ...(raw.startedAt !== undefined && raw.startedAt !== null
        ? { startedAt: date(raw.startedAt)! }
        : {}),
      ...(raw.endedAt !== undefined && raw.endedAt !== null
        ? { endedAt: date(raw.endedAt)! }
        : {}),
    }
  }
  const dependencies = list(value.dependencies, MAX_DEPENDS_ON).map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) invalid()
    const dependency = entry as Record<string, unknown>
    if (typeof dependency.status !== "string" ||
      !TASK_STATUSES.includes(dependency.status as TaskStatus)) invalid()
    return {
      id: id(dependency.id, TASK_ID),
      title: text(dependency.title, MAX_TITLE, true),
      status: dependency.status as TaskStatus,
    }
  })
  return {
    ...task,
    description: text(value.description, MAX_DESCRIPTION),
    execution,
    dependencies,
    report: value.report === null || value.report === undefined
      ? null
      : parseReport(value.report),
  }
}

export function columnOf(task: BoardTask) {
  return task.status
}

// Legacy assignments are the dispatches that predate task IDs. They stay
// visible until terminal and never get a synthetic task identity. An
// assignment already linked to a Task is on the board, so it is not repeated.
export function legacyAssignments(members: MemberAssignmentView[]) {
  return members.filter((member) => member.assignment &&
    !member.assignment.taskId &&
    ["pending_ack", "started"].includes(member.assignment.status))
}

// Identical polls must not touch the DOM: comparing this signature is what
// keeps focus, selection and the copied state across the five-second refresh.
// It covers the whole payload, so any field the view renders repaints and a
// truly identical snapshot does not.
export function boardSignature(response: BoardResponse) {
  return JSON.stringify(response)
}

export function applyBoardResponse(state: BoardState, response: BoardResponse): BoardState {
  if (!response.active) {
    return {
      ...state,
      activeTeamId: "",
      sessionTeamActive: false,
      run: null,
      tasks: [],
      members: [],
      truncated: false,
      tasksTruncated: false,
      boardError: null,
      boardErrorAlert: false,
    }
  }
  return {
    ...state,
    sessionTeamActive: true,
    run: response.run,
    tasks: response.tasks,
    members: response.members,
    truncated: response.truncated,
    tasksTruncated: response.tasksTruncated,
    boardError: null,
    boardErrorAlert: false,
  }
}

export function applyBoardFailure(state: BoardState): BoardState {
  return {
    ...state,
    boardError: "The task board could not be read.",
    boardErrorAlert: !state.boardError,
  }
}

export function shouldPollBoard(input: {
  hidden: boolean
  sessionId: string | null
  sectionPresent: boolean
}) {
  return !input.hidden && !!input.sessionId && input.sectionPresent
}

// Bounded backoff: the first failures keep the five-second cadence, then the
// panel slows down instead of hammering an unavailable service.
export function pollDelay(failures: number) {
  return failures >= 3 ? 15000 : 5000
}
