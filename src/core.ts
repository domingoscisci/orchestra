export type AgentSession = {
  id: string
  parentID?: string
  title?: string
  time?: { busy?: number; idle?: number }
}
export type SessionMessage = {
  role?: string
  type?: string
  time?: { created?: number }
  content?: string | Array<{ type?: string; text?: string }>
  info?: { role?: string; time?: { created?: number } }
  parts?: Array<{ type?: string; text?: string }>
}

export type TeamAgent = {
  id: string
  name?: string
  mode: "primary" | "subagent" | "all"
  hidden?: boolean
}

export function resolveTeamAgent(
  role: string,
  available: TeamAgent[],
  modes: TeamAgent["mode"][],
) {
  const normalize = (value: string) =>
    value.trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/-+/g, "-")
  const normalizedRole = normalize(role)
  const eligible = (agent: TeamAgent) =>
    modes.includes(agent.mode) &&
    agent.hidden === false
  const exact = available.filter((agent) =>
    eligible(agent) && (agent.id === role || agent.name === role),
  )
  if (exact.length) return exact.length === 1 ? exact[0] : undefined
  const normalized = available.filter((agent) =>
    eligible(agent) &&
    [agent.id, agent.name].some((value) =>
      value !== undefined && normalize(value) === normalizedRole,
    ),
  )
  return normalized.length === 1 ? normalized[0] : undefined
}

export type TeamRosterEntry = { name: string; agent: string }
export type TeamDomain = { name: string; lead: string; members: string[] }
export type TeamSessionStatus = "started" | "concluded" | "interrupted"
export type TeamAssignmentStatus = "pending_ack" | "started" | "blocked" | "completed"

export type TeamAssignment = {
  id: string
  assignedByMemberId: string
  task: string
  status: TeamAssignmentStatus
  createdAt: string
  updatedAt: string
  summary?: string
  taskId?: string
  executionId?: string
}

export type TeamDocument = {
  teamRun: {
    id: string
    leadMemberId: string
    createdAt: string
    originalAgent: string
    savedTeamId?: string
  }
  teamMembers: Array<{
    id: string
    runId: string
    name: string
    acronym: string
    role: string
    session: {
      id: string
      parentSessionId?: string
      status: TeamSessionStatus
      updatedAt: string
    }
    assignment?: TeamAssignment
  }>
  domains: Array<{
    id: string
    runId: string
    name: string
    leadMemberId: string
    memberIds: string[]
  }>
  // Kept opaque: a malformed board must never break /team or team validation.
  board?: unknown
}

export function teamStorageKey(mainSessionID: string) {
  return `team:${mainSessionID}`
}

export function nextAcronym(name: string, used: Set<string>) {
  const base = name.trim().split(/\s+/)
    .map((part) => Array.from(part)[0] ?? "")
    .join("")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toUpperCase() || "M"
  let acronym = base
  for (let suffix = 2; used.has(acronym.toLowerCase()); suffix++) {
    acronym = `${base}${suffix}`
  }
  used.add(acronym.toLowerCase())
  return acronym
}

export function planTeamStructure(
  lead: string,
  roster: TeamRosterEntry[],
  domains: TeamDomain[],
) {
  const used = new Set<string>()
  return [
    { name: "Team Lead", role: lead, acronym: nextAcronym("Team Lead", used), parent: null },
    ...roster.map((member) => {
      const domain = domains.find((item) => item.members.some((name) =>
        name.trim().toLowerCase() === member.name.trim().toLowerCase(),
      ))
      const domainLead = domain && roster.find((entry) =>
        entry.name.trim().toLowerCase() === domain.lead.trim().toLowerCase(),
      )?.name.trim()
      return {
        name: member.name.trim(),
        role: member.agent,
        acronym: nextAcronym(member.name, used),
        parent: domainLead && domainLead.toLowerCase() !== member.name.trim().toLowerCase()
          ? domainLead
          : "Team Lead",
      }
    }),
  ]
}

function invalidTeam(reason: string): never {
  throw new Error(`Invalid persisted Orchestra team: ${reason}`)
}

// Labels are rendered into TEAM.md and bootstrap prompts, so they must stay
// on their own line; line breaks and control characters are structure, not data.
const unsafeTeamLabel = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/

export function hasUnsafeTeamLabel(value: string) {
  return unsafeTeamLabel.test(value)
}

export function teamLabel(value: string, field: string) {
  if (hasUnsafeTeamLabel(value)) {
    throw new Error(
      `Invalid ${field}: line breaks and control characters are not allowed`,
    )
  }
  return value.trim()
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) invalidTeam(`${field} is missing`)
  return value
}

export function validateTeamDocument(value: unknown): asserts value is TeamDocument {
  if (!isObject(value) || !isObject(value.teamRun) ||
    !Array.isArray(value.teamMembers) || !Array.isArray(value.domains)) {
    invalidTeam("expected teamRun, teamMembers, and domains")
  }

  const run = value.teamRun
  const runID = requiredString(run.id, "teamRun.id")
  requiredString(run.leadMemberId, "teamRun.leadMemberId")
  const originalAgent = requiredString(run.originalAgent, "teamRun.originalAgent")
  if (hasUnsafeTeamLabel(originalAgent)) {
    invalidTeam("teamRun.originalAgent has line breaks or control characters")
  }
  if (run.savedTeamId !== undefined) {
    requiredString(run.savedTeamId, "teamRun.savedTeamId")
  }
  if (!Number.isFinite(Date.parse(requiredString(run.createdAt, "teamRun.createdAt")))) {
    invalidTeam("teamRun.createdAt is not a date")
  }

  const memberIDs = new Set<string>()
  const sessionIDs = new Set<string>()
  const acronyms = new Set<string>()
  const names = new Set<string>()
  const assignmentIDs = new Set<string>()
  const membersBySession = new Map<string, TeamDocument["teamMembers"][number]>()

  for (const [index, rawMember] of value.teamMembers.entries()) {
    if (!isObject(rawMember) || !isObject(rawMember.session)) {
      invalidTeam(`teamMembers[${index}] has no embedded session`)
    }
    const member = rawMember as unknown as TeamDocument["teamMembers"][number]
    const id = requiredString(member.id, `teamMembers[${index}].id`)
    if (memberIDs.has(id)) invalidTeam(`duplicate member ID ${id}`)
    memberIDs.add(id)
    if (requiredString(member.runId, `${id}.runId`) !== runID) {
      invalidTeam(`${id} belongs to a different run`)
    }
    const name = requiredString(member.name, `${id}.name`)
    if (hasUnsafeTeamLabel(name)) {
      invalidTeam(`${id}.name has line breaks or control characters`)
    }
    const normalizedName = name.trim().toLowerCase()
    if (names.has(normalizedName)) invalidTeam(`duplicate member name ${member.name}`)
    names.add(normalizedName)
    const role = requiredString(member.role, `${id}.role`)
    if (hasUnsafeTeamLabel(role)) {
      invalidTeam(`${id}.role has line breaks or control characters`)
    }
    const acronym = requiredString(member.acronym, `${id}.acronym`)
    if (hasUnsafeTeamLabel(acronym)) {
      invalidTeam(`${id}.acronym has line breaks or control characters`)
    }
    const normalizedAcronym = acronym.toLowerCase()
    if (acronyms.has(normalizedAcronym)) invalidTeam(`duplicate acronym ${member.acronym}`)
    acronyms.add(normalizedAcronym)

    const session = member.session
    const sessionID = requiredString(session.id, `${id}.session.id`)
    if (sessionIDs.has(sessionID)) invalidTeam(`duplicate session ID ${sessionID}`)
    sessionIDs.add(sessionID)
    if (!(["started", "concluded", "interrupted"] as unknown[]).includes(session.status)) {
      invalidTeam(`${sessionID} has an invalid status`)
    }
    if (!Number.isFinite(Date.parse(requiredString(session.updatedAt, `${sessionID}.updatedAt`)))) {
      invalidTeam(`${sessionID}.updatedAt is not a date`)
    }
    if (session.parentSessionId !== undefined) {
      requiredString(session.parentSessionId, `${sessionID}.parentSessionId`)
    }
    membersBySession.set(sessionID, member)
    if (member.assignment !== undefined) {
      if (!isObject(member.assignment)) {
        invalidTeam(`${id}.assignment is malformed`)
      }
      const assignment = member.assignment
      const assignmentID = requiredString(assignment.id, `${id}.assignment.id`)
      if (assignmentIDs.has(assignmentID)) invalidTeam(`duplicate assignment ID ${assignmentID}`)
      assignmentIDs.add(assignmentID)
      requiredString(assignment.task, `${assignmentID}.task`)
      if (!( ["pending_ack", "started", "blocked", "completed"] as unknown[])
        .includes(assignment.status)) {
        invalidTeam(`${assignmentID} has an invalid status`)
      }
      for (const field of ["createdAt", "updatedAt"] as const) {
        if (!Number.isFinite(Date.parse(requiredString(assignment[field], `${assignmentID}.${field}`)))) {
          invalidTeam(`${assignmentID}.${field} is not a date`)
        }
      }
      requiredString(assignment.assignedByMemberId, `${assignmentID}.assignedByMemberId`)
      if (assignment.taskId !== undefined) {
        requiredString(assignment.taskId, `${assignmentID}.taskId`)
      }
      if (assignment.executionId !== undefined) {
        requiredString(assignment.executionId, `${assignmentID}.executionId`)
      }
      if (["blocked", "completed"].includes(assignment.status)) {
        requiredString(assignment.summary, `${assignmentID}.summary`)
      } else if (assignment.summary !== undefined) {
        invalidTeam(`${assignmentID} has a summary before a terminal status`)
      }
    }
  }

  const lead = value.teamMembers.find((member) => member.id === run.leadMemberId)
  if (!lead) invalidTeam("Team Lead member does not exist")
  const roots = value.teamMembers.filter((member) => !member.session.parentSessionId)
  if (roots.length !== 1 || roots[0].id !== run.leadMemberId) {
    invalidTeam("expected exactly one root, owned by the Team Lead")
  }

  for (const member of value.teamMembers) {
    const visited = new Set<string>()
    let current = member
    while (current.session.parentSessionId) {
      if (visited.has(current.id)) invalidTeam("member hierarchy contains a cycle")
      visited.add(current.id)
      const parent = membersBySession.get(current.session.parentSessionId)
      if (!parent) invalidTeam(`${current.id} has a parent outside the run`)
      current = parent
    }
    if (current.id !== run.leadMemberId) {
      invalidTeam(`${member.id} is not connected to the Team Lead`)
    }
  }

  for (const member of value.teamMembers) {
    if (member.assignment && !memberIDs.has(member.assignment.assignedByMemberId)) {
      invalidTeam(`${member.assignment.id} was assigned by a member outside the run`)
    }
  }

  const domainIDs = new Set<string>()
  const domainMembers = new Set<string>()
  for (const [index, rawDomain] of value.domains.entries()) {
    if (!isObject(rawDomain) || !Array.isArray(rawDomain.memberIds)) {
      invalidTeam(`domains[${index}] is malformed`)
    }
    const domain = rawDomain as unknown as TeamDocument["domains"][number]
    const id = requiredString(domain.id, `domains[${index}].id`)
    if (domainIDs.has(id)) invalidTeam(`duplicate domain ID ${id}`)
    domainIDs.add(id)
    if (requiredString(domain.runId, `${id}.runId`) !== runID) {
      invalidTeam(`${id} belongs to a different run`)
    }
    requiredString(domain.name, `${id}.name`)
    if (hasUnsafeTeamLabel(domain.name)) {
      invalidTeam(`${id}.name has line breaks or control characters`)
    }
    const leadMemberId = requiredString(domain.leadMemberId, `${id}.leadMemberId`)
    if (leadMemberId === run.leadMemberId || !memberIDs.has(leadMemberId) ||
      !domain.memberIds.includes(leadMemberId)) {
      invalidTeam(`${id} has no valid Domain Lead membership`)
    }
    const uniqueMembers = new Set<string>()
    for (const memberId of domain.memberIds) {
      requiredString(memberId, `${id}.memberIds[]`)
      if (!memberIDs.has(memberId)) invalidTeam(`${id} references a member outside the run`)
      if (uniqueMembers.has(memberId)) invalidTeam(`${id} repeats a member`)
      if (domainMembers.has(memberId)) invalidTeam(`${memberId} belongs to multiple domains`)
      uniqueMembers.add(memberId)
      domainMembers.add(memberId)
    }
  }

  for (const member of value.teamMembers) {
    const assignment = member.assignment
    if (!assignment) continue
    if (assignment.assignedByMemberId === member.id ||
      !canAssignTeamTask(value as unknown as TeamDocument, assignment.assignedByMemberId, member.id)) {
      invalidTeam(`${assignment.id} has an unauthorized assigner`)
    }
  }
}

export function canAssignTeamTask(
  team: TeamDocument,
  assignerMemberID: string,
  assigneeMemberID: string,
) {
  if (assignerMemberID === assigneeMemberID) return false
  if (assignerMemberID === team.teamRun.leadMemberId) return true
  const domain = team.domains.find((item) => item.leadMemberId === assignerMemberID)
  return domain?.memberIds.includes(assigneeMemberID) ?? false
}

export function createTeamAssignment(
  team: TeamDocument,
  assignerMemberID: string,
  assigneeMemberID: string,
  task: string,
  id: string,
  now = new Date().toISOString(),
) {
  if (!canAssignTeamTask(team, assignerMemberID, assigneeMemberID)) {
    throw new Error("This member is not authorized to assign work to that teammate")
  }
  const assignee = team.teamMembers.find((member) => member.id === assigneeMemberID)
  if (!assignee) throw new Error("Assignment target is not in the active team")
  if (assignee.assignment && ["pending_ack", "started"].includes(assignee.assignment.status)) {
    throw new Error(`${assignee.name} already has an active assignment`)
  }
  assignee.assignment = {
    id,
    assignedByMemberId: assignerMemberID,
    task: requiredString(task, "task").trim(),
    status: "pending_ack",
    createdAt: now,
    updatedAt: now,
  }
  validateTeamDocument(team)
  return assignee.assignment
}

export function acknowledgeTeamAssignment(
  team: TeamDocument,
  memberSessionID: string,
  assignmentID: string,
  status: "started" | "blocked",
  summary?: string,
  now = new Date().toISOString(),
) {
  const member = team.teamMembers.find((item) => item.session.id === memberSessionID)
  const assignment = member?.assignment
  if (!member || !assignment || assignment.id !== assignmentID ||
    assignment.status !== "pending_ack") {
    throw new Error("No matching pending assignment for this session")
  }
  if (status === "blocked") assignment.summary = requiredString(summary, "summary").trim()
  assignment.status = status
  assignment.updatedAt = now
  validateTeamDocument(team)
  return assignment
}

export function reportTeamAssignment(
  team: TeamDocument,
  memberSessionID: string,
  assignmentID: string,
  status: "completed" | "blocked",
  summary: string,
  now = new Date().toISOString(),
) {
  const member = team.teamMembers.find((item) => item.session.id === memberSessionID)
  const assignment = member?.assignment
  if (!member || !assignment || assignment.id !== assignmentID ||
    assignment.status !== "started") {
    throw new Error("No matching started assignment for this session")
  }
  assignment.status = status
  assignment.summary = requiredString(summary, "summary").trim()
  assignment.updatedAt = now
  validateTeamDocument(team)
  return { member, assignment }
}

export function applySessionExecutionEvent(
  team: TeamDocument,
  event: { type: string; data?: { sessionID?: string } },
  updatedAt = new Date().toISOString(),
) {
  const statusByEvent: Record<string, TeamSessionStatus> = {
    "session.execution.started": "started",
    "session.execution.succeeded": "concluded",
    "session.execution.failed": "interrupted",
    "session.execution.interrupted": "interrupted",
  }
  const status = statusByEvent[event.type]
  const member = team.teamMembers.find((item) => item.session.id === event.data?.sessionID)
  if (!status || !member) return false
  member.session.status = status
  member.session.updatedAt = updatedAt
  return true
}

export function validateTeamRoster(
  lead: string,
  roster: TeamRosterEntry[],
  domains: TeamDomain[],
  available: TeamAgent[],
) {
  const names = new Set<string>(["team lead"])
  const participantNames = new Set<string>()
  for (const member of roster) {
    const name = teamLabel(member.name, "participant name")
    if (!name || names.has(name.toLowerCase())) {
      throw new Error(`Missing or duplicate participant name: "${member.name}"`)
    }
    names.add(name.toLowerCase())
    participantNames.add(name.toLowerCase())
    const agent = resolveTeamAgent(member.agent, available, ["subagent", "all"])
    if (member.agent === "explore" || agent?.id === "explore" ||
      agent?.name === "Explore") {
      throw new Error("Explore is read-only and cannot be a team participant")
    }
    if (!agent) {
      throw new Error(`Participant role "${member.agent}" is no longer available`)
    }
  }
  if (!resolveTeamAgent(lead, available, ["primary", "all"])) {
    throw new Error(`Team Lead role "${lead}" is no longer available`)
  }
  const domainMembers = new Set<string>()
  for (const domain of domains) {
    const domainName = teamLabel(domain.name, "domain name")
    const lead = domain.lead.trim().toLowerCase()
    const members = domain.members.map((name) => name.trim().toLowerCase())
    if (!domainName || !participantNames.has(lead) || !members.includes(lead) ||
      members.some((name) => !participantNames.has(name)) ||
      new Set(members).size !== members.length ||
      members.some((name) => domainMembers.has(name))) {
      throw new Error(`Invalid domain assignment for "${domain.name}"`)
    }
    for (const name of members) domainMembers.add(name)
  }
}

export function canonicalApprovalPayload(input:
  | {
    operation: "activate_team"
    lead: string
    roster: TeamRosterEntry[]
    domains: TeamDomain[]
    savedTeamId?: string
    teamGuideMode?: "overwrite" | "append"
  }
  | { operation: "complete_team"; teamRunId: string }
  | { operation: "delete_agent"; childSessionId: string },
) {
  if (input.operation === "complete_team") {
    return JSON.stringify({
      operation: input.operation,
      teamRunId: input.teamRunId,
    })
  }
  if (input.operation === "delete_agent") {
    return JSON.stringify({
      operation: input.operation,
      childSessionId: input.childSessionId,
    })
  }
  // Fixed key order and trimmed values: the digest must cover exactly what the
  // plugin will apply, independent of how the model serialized the tool input.
  return JSON.stringify({
    operation: input.operation,
    lead: input.lead.trim(),
    roster: input.roster.map((member) => ({
      name: member.name.trim(),
      agent: member.agent.trim(),
    })),
    domains: input.domains.map((domain) => ({
      name: domain.name.trim(),
      lead: domain.lead.trim(),
      members: domain.members.map((member) => member.trim()),
    })),
    savedTeamId: input.savedTeamId ?? null,
    teamGuideMode: input.teamGuideMode ?? null,
  })
}

export function pageSessions<T>(page: { sessions?: T[]; data?: T[] }): T[] {
  return page.sessions ?? page.data ?? []
}

export function directChildren<T extends AgentSession>(
  sessions: T[],
  parentID: string,
): T[] {
  return sessions.filter((session) => session.parentID === parentID)
}

export function resolveChild<T extends AgentSession>(
  children: T[],
  reference: string,
): T {
  const matches = children.filter(
    (child) => child.id === reference || child.title === reference,
  )
  if (matches.length === 0) throw new Error(`No direct child agent named or keyed "${reference}"`)
  if (matches.length > 1) throw new Error(`More than one child matches "${reference}"; use its session ID`)
  return matches[0]
}

export function trackExecution(
  executions: Map<string, boolean>,
  event: { type: string; data?: { sessionID?: string } },
) {
  const sessionID = event.data?.sessionID
  if (!sessionID) return
  if (event.type === "session.execution.started") executions.set(sessionID, true)
  if ([
    "session.execution.succeeded",
    "session.execution.failed",
    "session.execution.interrupted",
  ].includes(event.type)) executions.set(sessionID, false)
}

export function sessionStatus(
  session: AgentSession,
  executions?: Map<string, boolean>,
): "busy" | "idle" | "new" {
  if (executions?.has(session.id)) return executions.get(session.id) ? "busy" : "idle"
  if (session.time?.busy && (!session.time.idle || session.time.busy > session.time.idle)) {
    return "busy"
  }
  if (session.time?.idle) return "idle"
  return "new"
}

export type LiveSessionStatus = "busy" | "idle" | "unknown"

// An observed in-process transition wins; without one, the fresh session read
// is the live signal. "new" carries no status evidence.
export function liveSessionStatus(
  session: AgentSession,
  executions?: Map<string, boolean>,
): LiveSessionStatus {
  if (executions?.has(session.id)) {
    return executions.get(session.id) ? "busy" : "idle"
  }
  const status = sessionStatus(session)
  return status === "new" ? "unknown" : status
}

export function summarizeMessages(messages: SessionMessage[]) {
  return messages.slice(-10).map((message) => {
    const content = message.content ?? message.parts ?? []
    return {
      role: message.role ?? message.info?.role ?? message.type ?? "unknown",
      createdAt: message.time?.created ?? message.info?.time?.created,
      text: typeof content === "string"
        ? content
        : content.filter((part) => part.type === "text").map((part) => part.text ?? "").join(""),
    }
  })
}

export function agentLabel(title?: string): string {
  const name = title?.trim() || "Agent"
  switch (name.toLowerCase()) {
    case "developer": return `🛠 **${name}**`
    case "reviewer": return `🔎 **${name}**`
    default: return `🤖 **${name}**`
  }
}

// ---------------------------------------------------------------------------
// Task board model (ADR 0005). Browser-safe: no Node-only imports.
// ---------------------------------------------------------------------------

export type BoardSchemaVersion = 1
export type TaskStatus = "todo" | "doing" | "review" | "done" | "cancelled"
export type ExecutionStatus =
  | "pending_ack" | "started" | "concluded" | "interrupted"
export type ReportOutcome = "completed" | "partial" | "blocked"

export type ExecutionReport = {
  summary: string
  outcome: ReportOutcome
  filesModified: string[]
  tests: Array<{ name: string; result: "passed" | "failed" | "not_run" }>
  references?: string[]
  submittedAt: string
}

export type ReportStub = {
  stub: true
  outcome: ReportOutcome
  submittedAt: string
  hash: string
}

export type Task = {
  id: string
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

export type TaskExecution = {
  id: string
  runId: string
  taskId: string
  memberId: string
  transportId: string
  status: ExecutionStatus
  createdAt: string
  startedAt?: string
  endedAt?: string
  interruptedReason?: string
  report?: ExecutionReport | ReportStub
}

export type Dependency = { taskId: string; blockedByTaskId: string }

export type TaskEventType =
  | "created" | "assigned" | "acknowledged" | "blocked"
  | "reported" | "accepted" | "reworked" | "reassigned"
  | "interrupted" | "cancelled" | "dependency_added"
  | "dependency_removed"

export type TaskEvent = {
  id: string
  type: TaskEventType
  taskId: string
  executionId?: string
  actorMemberId: string
  at: string
  detail?: string
}

export type Board = {
  schemaVersion: BoardSchemaVersion
  revision: number
  tasks: Task[]
  dependencies: Dependency[]
  executions: TaskExecution[]
  events: TaskEvent[]
}

export type TaskView = Task & {
  report?: ExecutionReport | ReportStub
  latestExecutionId?: string
  blockedBy: string[]
  ready: boolean
}

export type BoardReadResult =
  | { state: "empty" }
  | { state: "ok"; board: Board }
  | { state: "invalid"; error: string }
  | { state: "unsupported"; version: unknown }

export type BoardErrorCode =
  | "invalid_board" | "unsupported_board" | "not_found" | "unauthorized"
  | "invalid_transition" | "cap_reached" | "dependency_cycle"
  | "dependency_self" | "active_execution" | "no_active_execution"
  | "dependencies_unresolved" | "report_conflict" | "task_terminal"
  | "task_terminal" | "duplicate_id" | "dispatch_pending"

export class BoardError extends Error {
  readonly code: BoardErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: BoardErrorCode, message?: string, details?: Record<string, unknown>) {
    super(message ?? code)
    this.name = "BoardError"
    this.code = code
    if (details !== undefined) this.details = details
  }
}

export const BOARD_MAX_TASKS = 200
export const BOARD_MAX_DEPENDENCIES = 500
export const BOARD_MAX_DEPENDENCIES_PER_TASK = 25
export const BOARD_MAX_EXECUTIONS = 500
export const BOARD_MAX_EXECUTIONS_PER_TASK = 25
export const BOARD_MAX_EVENTS = 1000
export const BOARD_MAX_BYTES = 512 * 1024
export const BOARD_TITLE_LIMIT = 200
export const BOARD_DESCRIPTION_LIMIT = 4000
export const BOARD_SUMMARY_LIMIT = 4000
export const BOARD_FILES_LIMIT = 100
export const BOARD_TESTS_LIMIT = 50
export const BOARD_REFERENCES_LIMIT = 20

const TASK_STATUSES: TaskStatus[] = ["todo", "doing", "review", "done", "cancelled"]
const EXECUTION_STATUSES: ExecutionStatus[] = [
  "pending_ack", "started", "concluded", "interrupted",
]
const REPORT_OUTCOMES: ReportOutcome[] = ["completed", "partial", "blocked"]
const TEST_RESULTS = ["passed", "failed", "not_run"]
const EVENT_TYPES: TaskEventType[] = [
  "created", "assigned", "acknowledged", "blocked", "reported", "accepted",
  "reworked", "reassigned", "interrupted", "cancelled",
  "dependency_added", "dependency_removed",
]
const ACTIVE_EXECUTION: ExecutionStatus[] = ["pending_ack", "started"]
const TASK_ID_PATTERN = /^TASK-[0-9a-f]{6}$/
const EXEC_ID_PATTERN = /^EXEC-[0-9a-f]{6}$/

let idCounter = 0

function boardFail(reason: string): never {
  throw new BoardError("invalid_board", reason)
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
}

function boardString(value: unknown, field: string, limit: number, allowEmpty = false) {
  if (typeof value !== "string" || (!allowEmpty && !value.trim()) ||
    value.length > limit) {
    boardFail(`${field} is invalid`)
  }
  return value
}

function boardDate(value: unknown, field: string) {
  if (!isDate(value)) boardFail(`${field} is not a date`)
  return value
}

function boardCount(value: unknown, field: string, min: number, max: number) {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    boardFail(`${field} is out of range`)
  }
  return value as number
}

function boardArray(value: unknown, field: string, max: number) {
  if (!Array.isArray(value) || value.length > max) {
    boardFail(`${field} is not a bounded array`)
  }
  return value
}

function parseReport(value: unknown, field: string): ExecutionReport | ReportStub {
  if (!isObject(value)) boardFail(`${field} is malformed`)
  if (value.stub === true) {
    if (!REPORT_OUTCOMES.includes(value.outcome as ReportOutcome)) {
      boardFail(`${field}.outcome is invalid`)
    }
    return {
      stub: true,
      outcome: value.outcome as ReportOutcome,
      submittedAt: boardDate(value.submittedAt, `${field}.submittedAt`),
      hash: boardString(value.hash, `${field}.hash`, 64),
    }
  }
  const files = boardArray(value.filesModified, `${field}.filesModified`, BOARD_FILES_LIMIT)
  const tests = boardArray(value.tests, `${field}.tests`, BOARD_TESTS_LIMIT)
  const references = value.references === undefined
    ? undefined
    : boardArray(value.references, `${field}.references`, BOARD_REFERENCES_LIMIT)
  return {
    summary: boardString(value.summary, `${field}.summary`, BOARD_SUMMARY_LIMIT),
    outcome: REPORT_OUTCOMES.includes(value.outcome as ReportOutcome)
      ? value.outcome as ReportOutcome
      : boardFail(`${field}.outcome is invalid`),
    filesModified: files.map((file, index) =>
      boardString(file, `${field}.filesModified[${index}]`, 1024)),
    tests: tests.map((test, index) => {
      if (!isObject(test) || !TEST_RESULTS.includes(test.result as string)) {
        boardFail(`${field}.tests[${index}] is invalid`)
      }
      return {
        name: boardString(test.name, `${field}.tests[${index}].name`, 200),
        result: test.result as "passed" | "failed" | "not_run",
      }
    }),
    ...(references
      ? {
        references: references.map((reference, index) =>
          boardString(reference, `${field}.references[${index}]`, 2048)),
      }
      : {}),
    submittedAt: boardDate(value.submittedAt, `${field}.submittedAt`),
  }
}

function parseTask(value: unknown, runId: string, index: number): Task {
  const field = `board.tasks[${index}]`
  if (!isObject(value)) boardFail(`${field} is malformed`)
  if (typeof value.id !== "string" || !TASK_ID_PATTERN.test(value.id)) {
    boardFail(`${field}.id is invalid`)
  }
  if (value.runId !== runId) boardFail(`${field} belongs to a different run`)
  const status = value.status as TaskStatus
  if (!TASK_STATUSES.includes(status)) boardFail(`${field}.status is invalid`)
  const task: Task = {
    id: value.id,
    runId,
    title: boardString(value.title, `${field}.title`, BOARD_TITLE_LIMIT),
    description: boardString(
      value.description, `${field}.description`, BOARD_DESCRIPTION_LIMIT, true,
    ),
    status,
    creatorMemberId: boardString(value.creatorMemberId, `${field}.creatorMemberId`, 200),
    createdAt: boardDate(value.createdAt, `${field}.createdAt`),
    updatedAt: boardDate(value.updatedAt, `${field}.updatedAt`),
  }
  if (value.assigneeMemberId !== undefined) {
    task.assigneeMemberId = boardString(
      value.assigneeMemberId, `${field}.assigneeMemberId`, 200,
    )
  }
  if (status === "cancelled") {
    task.cancelledAt = boardDate(value.cancelledAt, `${field}.cancelledAt`)
    task.cancelledByMemberId = boardString(
      value.cancelledByMemberId, `${field}.cancelledByMemberId`, 200,
    )
    task.cancelledReason = boardString(
      value.cancelledReason, `${field}.cancelledReason`, BOARD_SUMMARY_LIMIT,
    )
  }
  return task
}

function parseExecution(
  value: unknown,
  runId: string,
  taskIDs: Set<string>,
  index: number,
): TaskExecution {
  const field = `board.executions[${index}]`
  if (!isObject(value)) boardFail(`${field} is malformed`)
  if (typeof value.id !== "string" || !EXEC_ID_PATTERN.test(value.id)) {
    boardFail(`${field}.id is invalid`)
  }
  if (value.runId !== runId) boardFail(`${field} belongs to a different run`)
  if (typeof value.taskId !== "string" || !taskIDs.has(value.taskId)) {
    boardFail(`${field}.taskId does not resolve`)
  }
  const status = value.status as ExecutionStatus
  if (!EXECUTION_STATUSES.includes(status)) boardFail(`${field}.status is invalid`)
  const execution: TaskExecution = {
    id: value.id,
    runId,
    taskId: value.taskId,
    memberId: boardString(value.memberId, `${field}.memberId`, 200),
    transportId: boardString(value.transportId, `${field}.transportId`, 200),
    status,
    createdAt: boardDate(value.createdAt, `${field}.createdAt`),
  }
  if (value.startedAt !== undefined) {
    execution.startedAt = boardDate(value.startedAt, `${field}.startedAt`)
  }
  if (value.endedAt !== undefined) {
    execution.endedAt = boardDate(value.endedAt, `${field}.endedAt`)
  }
  if (value.interruptedReason !== undefined) {
    execution.interruptedReason = boardString(
      value.interruptedReason, `${field}.interruptedReason`, BOARD_SUMMARY_LIMIT,
    )
  }
  if (value.report !== undefined) {
    execution.report = parseReport(value.report, `${field}.report`)
  }
  if (status === "started" && execution.startedAt === undefined) {
    boardFail(`${field}.startedAt is required`)
  }
  if ((status === "concluded" || status === "interrupted") &&
    execution.endedAt === undefined) {
    boardFail(`${field}.endedAt is required`)
  }
  if (status === "pending_ack" &&
    (execution.startedAt !== undefined || execution.endedAt !== undefined)) {
    boardFail(`${field} has timestamps before acknowledgment`)
  }
  return execution
}

function parseEvent(value: unknown, taskIDs: Set<string>, index: number): TaskEvent {
  const field = `board.events[${index}]`
  if (!isObject(value)) boardFail(`${field} is malformed`)
  if (!EVENT_TYPES.includes(value.type as TaskEventType)) {
    boardFail(`${field}.type is invalid`)
  }
  if (typeof value.taskId !== "string" || !taskIDs.has(value.taskId)) {
    boardFail(`${field}.taskId does not resolve`)
  }
  const event: TaskEvent = {
    id: boardString(value.id, `${field}.id`, 64),
    type: value.type as TaskEventType,
    taskId: value.taskId,
    actorMemberId: boardString(value.actorMemberId, `${field}.actorMemberId`, 200),
    at: boardDate(value.at, `${field}.at`),
  }
  if (value.executionId !== undefined) {
    event.executionId = boardString(value.executionId, `${field}.executionId`, 64)
  }
  if (value.detail !== undefined) {
    event.detail = boardString(value.detail, `${field}.detail`, BOARD_SUMMARY_LIMIT)
  }
  return event
}

function hasDependencyPath(
  edges: Dependency[],
  from: string,
  to: string,
): boolean {
  const seen = new Set<string>()
  const queue = [from]
  while (queue.length) {
    const current = queue.shift()!
    if (current === to) return true
    if (seen.has(current)) continue
    seen.add(current)
    for (const edge of edges) {
      if (edge.taskId === current) queue.push(edge.blockedByTaskId)
    }
  }
  return false
}

function boardToBytes(board: Board): number {
  return new TextEncoder().encode(JSON.stringify(board)).length
}

function assertBoardSize(board: Board) {
  const bytes = boardToBytes(board)
  if (bytes > BOARD_MAX_BYTES) {
    throw new BoardError("cap_reached", "Board size cap reached", {
      cap: "board_bytes", bytes, max: BOARD_MAX_BYTES,
    })
  }
}

function parseBoard(value: unknown): Board {
  // Count the persisted shape too; parsing must not hide oversized unknown fields.
  if (new TextEncoder().encode(JSON.stringify(value) ?? "").length > BOARD_MAX_BYTES) {
    throw new BoardError("cap_reached", "Board size cap reached", {
      cap: "board_bytes", max: BOARD_MAX_BYTES,
    })
  }
  if (!isObject(value)) boardFail("board is not an object")
  if (value.schemaVersion !== 1) {
    if (value.schemaVersion !== undefined) {
      throw new BoardError("unsupported_board", "Unsupported board schema version", {
        version: value.schemaVersion,
      })
    }
    boardFail("board.schemaVersion is missing")
  }
  const revision = boardCount(value.revision, "board.revision", 0, Number.MAX_SAFE_INTEGER)
  const taskValues = boardArray(value.tasks, "board.tasks", BOARD_MAX_TASKS)
  const dependencyValues = boardArray(
    value.dependencies, "board.dependencies", BOARD_MAX_DEPENDENCIES,
  )
  const executionValues = boardArray(
    value.executions, "board.executions", BOARD_MAX_EXECUTIONS,
  )
  const eventValues = boardArray(value.events, "board.events", BOARD_MAX_EVENTS)

  let runId: string | undefined
  const tasks = taskValues.map((task, index) => {
    if (!isObject(task) || typeof task.runId !== "string" || !task.runId.trim()) {
      boardFail(`board.tasks[${index}].runId is invalid`)
    }
    runId ??= task.runId
    if (task.runId !== runId) boardFail("board.tasks mix runs")
    return parseTask(task, runId, index)
  })
  const taskIDs = new Set<string>()
  for (const task of tasks) {
    if (taskIDs.has(task.id)) boardFail(`duplicate task ID ${task.id}`)
    taskIDs.add(task.id)
  }

  const dependencies = dependencyValues.map((value, index) => {
    if (!isObject(value) ||
      typeof value.taskId !== "string" || typeof value.blockedByTaskId !== "string") {
      boardFail(`board.dependencies[${index}] is malformed`)
    }
    if (!taskIDs.has(value.taskId) || !taskIDs.has(value.blockedByTaskId)) {
      boardFail(`board.dependencies[${index}] does not resolve`)
    }
    if (value.taskId === value.blockedByTaskId) {
      boardFail(`board.dependencies[${index}] is a self-edge`)
    }
    return { taskId: value.taskId, blockedByTaskId: value.blockedByTaskId }
  })
  const edgeKeys = new Set<string>()
  const dependenciesPerTask = new Map<string, number>()
  for (const edge of dependencies) {
    const key = `${edge.taskId}\n${edge.blockedByTaskId}`
    if (edgeKeys.has(key)) boardFail("duplicate dependency")
    edgeKeys.add(key)
    const count = (dependenciesPerTask.get(edge.taskId) ?? 0) + 1
    if (count > BOARD_MAX_DEPENDENCIES_PER_TASK) {
      boardFail("too many dependencies for one task")
    }
    dependenciesPerTask.set(edge.taskId, count)
  }
  for (const edge of dependencies) {
    if (hasDependencyPath(
      dependencies.filter((candidate) => candidate !== edge),
      edge.blockedByTaskId,
      edge.taskId,
    )) {
      boardFail("dependency cycle")
    }
  }

  const executions = executionValues.map((execution, index) => {
    if (!isObject(execution) || typeof execution.runId !== "string") {
      boardFail(`board.executions[${index}] is malformed`)
    }
    if (runId !== undefined && execution.runId !== runId) {
      boardFail(`board.executions[${index}] belongs to a different run`)
    }
    runId ??= execution.runId
    return parseExecution(execution, runId, taskIDs, index)
  })
  const executionIDs = new Set<string>()
  const perTask = new Map<string, number>()
  for (const execution of executions) {
    if (executionIDs.has(execution.id)) boardFail(`duplicate execution ID ${execution.id}`)
    executionIDs.add(execution.id)
    const count = (perTask.get(execution.taskId) ?? 0) + 1
    if (count > BOARD_MAX_EXECUTIONS_PER_TASK) {
      boardFail("too many executions for one task")
    }
    perTask.set(execution.taskId, count)
  }

  const events = eventValues.map((event, index) =>
    parseEvent(event, taskIDs, index))
  const board: Board = {
    schemaVersion: 1,
    revision,
    tasks,
    dependencies,
    executions,
    events,
  }
  assertBoardSize(board)
  return board
}

export function normalizeBoard(value: unknown): BoardReadResult {
  if (value === undefined) return { state: "empty" }
  try {
    return { state: "ok", board: parseBoard(value) }
  } catch (error) {
    if (error instanceof BoardError && error.code === "unsupported_board") {
      return { state: "unsupported", version: error.details?.version }
    }
    return {
      state: "invalid",
      error: error instanceof Error ? error.message : "Invalid board",
    }
  }
}

export function emptyBoard(): Board {
  return {
    schemaVersion: 1,
    revision: 0,
    tasks: [],
    dependencies: [],
    executions: [],
    events: [],
  }
}

export function assertWritableBoard(value: unknown): Board {
  const normalized = normalizeBoard(value)
  if (normalized.state === "ok") return normalized.board
  if (normalized.state === "empty") return emptyBoard()
  if (normalized.state === "unsupported") {
    throw new BoardError("unsupported_board", "Unsupported board schema version", {
      version: normalized.version,
    })
  }
  throw new BoardError("invalid_board", normalized.error)
}

// Team-aware reference check that normalizeBoard cannot perform: run and
// member references, unique task/execution IDs, and non-empty transport IDs.
// Status transitions and dependency shape stay with parseBoard/the lifecycle.
export function validateBoardAgainstTeam(team: TeamDocument, board: Board): void {
  const memberIDs = new Set(team.teamMembers.map((member) => member.id))
  const taskIDs = new Set<string>()
  for (const task of board.tasks) {
    if (task.runId !== team.teamRun.id) {
      boardFail(`Task ${task.id} belongs to a different run`)
    }
    if (taskIDs.has(task.id)) boardFail(`Duplicate task ID ${task.id}`)
    taskIDs.add(task.id)
    if (!memberIDs.has(task.creatorMemberId)) {
      boardFail(`Task ${task.id} has an unknown creator`)
    }
    if (task.assigneeMemberId !== undefined &&
      !memberIDs.has(task.assigneeMemberId)) {
      boardFail(`Task ${task.id} has an unknown assignee`)
    }
  }
  const executionIDs = new Set<string>()
  for (const execution of board.executions) {
    if (execution.runId !== team.teamRun.id) {
      boardFail(`Execution ${execution.id} belongs to a different run`)
    }
    if (executionIDs.has(execution.id)) {
      boardFail(`Duplicate execution ID ${execution.id}`)
    }
    executionIDs.add(execution.id)
    if (!taskIDs.has(execution.taskId)) {
      boardFail(`Execution ${execution.id} has an unknown task`)
    }
    if (!memberIDs.has(execution.memberId)) {
      boardFail(`Execution ${execution.id} has an unknown member`)
    }
    if (typeof execution.transportId !== "string" ||
      !execution.transportId.trim()) {
      boardFail(`Execution ${execution.id} has no transport ID`)
    }
  }
}

function randomSuffix(used: (candidate: string) => boolean): string {
  for (let attempt = 0; attempt < 4096; attempt++) {
    const value = (Math.floor(Math.random() * 0x1000000) + idCounter++) & 0xffffff
    const candidate = value.toString(16).padStart(6, "0")
    if (!used(candidate)) return candidate
  }
  throw new BoardError("duplicate_id", "Could not allocate a unique ID")
}

export function newTaskId(tasks: Array<{ id: string }>): string {
  const used = new Set(tasks.map((task) => task.id))
  return `TASK-${randomSuffix((candidate) => used.has(`TASK-${candidate}`))}`
}

export function newExecutionId(executions: Array<{ id: string }>): string {
  const used = new Set(executions.map((execution) => execution.id))
  return `EXEC-${randomSuffix((candidate) => used.has(`EXEC-${candidate}`))}`
}

export function newEventId(): string {
  const value = (Math.floor(Math.random() * 0x100000000) + idCounter++)
    .toString(16).padStart(8, "0").slice(-8)
  return `EVT-${value}${Math.floor(Math.random() * 0x100000000)
    .toString(16).padStart(8, "0").slice(-8)}`
}

export function canCreateTask(
  team: TeamDocument,
  actorMemberId: string,
  assigneeMemberId?: string,
): boolean {
  const actor = team.teamMembers.find((member) => member.id === actorMemberId)
  if (!actor) return false
  const assignee = assigneeMemberId === undefined
    ? undefined
    : team.teamMembers.find((member) => member.id === assigneeMemberId)
  if (assigneeMemberId !== undefined && !assignee) return false
  if (actor.id === team.teamRun.leadMemberId) {
    return !assignee || assignee.id !== actor.id
  }
  const domain = team.domains.find((candidate) =>
    candidate.leadMemberId === actor.id)
  return !!domain && !!assignee && assignee.id !== actor.id &&
    domain.memberIds.includes(assignee.id)
}

export function canManageTask(
  team: TeamDocument,
  actorMemberId: string,
  task: Pick<Task, "assigneeMemberId"> & Partial<Pick<Task, "id">>,
  board?: Board,
): boolean {
  if (!team.teamMembers.some((member) => member.id === actorMemberId)) return false
  if (actorMemberId === team.teamRun.leadMemberId) return true
  const scopeMemberId = task.assigneeMemberId ??
    (board && task.id ? latestExecution(board, task.id)?.memberId : undefined)
  if (!scopeMemberId) return false
  const domain = team.domains.find((candidate) =>
    candidate.leadMemberId === actorMemberId)
  return !!domain && domain.memberIds.includes(scopeMemberId)
}

export function evaluateDependencies(
  board: Board,
  taskId: string,
): { blockedBy: string[]; ready: boolean } {
  const task = board.tasks.find((candidate) => candidate.id === taskId)
  const blockedBy = board.dependencies
    .filter((dependency) => dependency.taskId === taskId)
    .map((dependency) => dependency.blockedByTaskId)
    .filter((blockerId) => {
      const blocker = board.tasks.find((candidate) => candidate.id === blockerId)
      if (!blocker || blocker.status !== "done") return true
      const report = latestReport(board, blockerId)
      return report?.outcome !== "completed"
    })
  return { blockedBy, ready: !!task && blockedBy.length === 0 }
}

export function latestExecution(
  board: Board,
  taskId: string,
): TaskExecution | undefined {
  let latest: TaskExecution | undefined
  for (const execution of board.executions) {
    if (execution.taskId !== taskId) continue
    if (!latest || execution.createdAt >= latest.createdAt) latest = execution
  }
  return latest
}

export function latestReport(
  board: Board,
  taskId: string,
): ExecutionReport | ReportStub | undefined {
  let latest: TaskExecution | undefined
  for (const execution of board.executions) {
    if (execution.taskId !== taskId || !execution.report) continue
    if (!latest || execution.report.submittedAt >
      latest.report!.submittedAt ||
      (execution.report.submittedAt === latest.report!.submittedAt &&
        execution.id > latest.id)) {
      latest = execution
    }
  }
  return latest?.report
}

export function taskView(board: Board, taskId: string): TaskView | undefined {
  const task = board.tasks.find((candidate) => candidate.id === taskId)
  if (!task) return undefined
  const execution = latestExecution(board, taskId)
  const report = latestReport(board, taskId)
  const readiness = evaluateDependencies(board, taskId)
  return {
    ...task,
    blockedBy: readiness.blockedBy,
    ready: readiness.ready,
    ...(report ? { report } : {}),
    ...(execution ? { latestExecutionId: execution.id } : {}),
  }
}

export function taskViews(board: Board): TaskView[] {
  return board.tasks.map((task) => taskView(board, task.id)!)
}

export function hasNonTerminalTasks(board: Board): boolean {
  return board.tasks.some((task) =>
    task.status === "todo" || task.status === "doing" || task.status === "review")
}

function cloneDraft(team: TeamDocument) {
  const draft = structuredClone(team)
  const board = assertWritableBoard(draft.board)
  draft.board = board
  return { draft, board }
}

function commitDraft(
  team: TeamDocument,
  draft: TeamDocument,
  board: Board,
  options: { revision: boolean },
) {
  if (options.revision) board.revision += 1
  assertBoardSize(board)
  const check = normalizeBoard(board)
  if (check.state !== "ok") {
    throw new BoardError(
      check.state === "unsupported" ? "unsupported_board" : "invalid_board",
      check.state === "invalid" ? check.error : "Board is not writable",
    )
  }
  validateTeamDocument(draft)
  team.teamMembers = draft.teamMembers
  team.board = board
}

function appendEvent(
  board: Board,
  event: Omit<TaskEvent, "id">,
): TaskEvent {
  if (board.events.length >= BOARD_MAX_EVENTS) {
    throw new BoardError("cap_reached", "Board event cap reached", {
      cap: "events", max: BOARD_MAX_EVENTS,
    })
  }
  const ids = new Set(board.events.map((item) => item.id))
  let id = newEventId()
  for (let attempt = 0; ids.has(id) && attempt < 16; attempt++) id = newEventId()
  if (ids.has(id)) throw new BoardError("duplicate_id", "Could not allocate event ID")
  const taskEvent = { id, ...event }
  board.events.push(taskEvent)
  return taskEvent
}

function findTask(board: Board, taskId: string) {
  const task = board.tasks.find((candidate) => candidate.id === taskId)
  if (!task) throw new BoardError("not_found", `No task ${taskId}`)
  return task
}

function activeExecutionForTask(board: Board, taskId: string) {
  return board.executions.find((execution) =>
    execution.taskId === taskId && ACTIVE_EXECUTION.includes(execution.status))
}

function memberBySession(team: TeamDocument, sessionId: string) {
  const member = team.teamMembers.find((candidate) =>
    candidate.session.id === sessionId)
  if (!member) throw new BoardError("not_found", "Session is not a team member")
  return member
}

function assignmentFor(
  team: TeamDocument,
  memberId: string,
  assignmentId: string,
) {
  const member = team.teamMembers.find((candidate) => candidate.id === memberId)
  const assignment = member?.assignment
  if (!member || !assignment || assignment.id !== assignmentId) {
    throw new BoardError("not_found", "Assignment not found")
  }
  return { member, assignment }
}

function executionForAssignment(
  board: Board,
  assignment: TeamAssignment,
): TaskExecution {
  const execution = assignment.executionId
    ? board.executions.find((candidate) => candidate.id === assignment.executionId)
    : undefined
  if (!execution) throw new BoardError("not_found", "Execution not found")
  return execution
}

function assertTitle(title: unknown) {
  if (typeof title !== "string" || !title.trim()) {
    throw new BoardError("invalid_transition", "Title is required")
  }
  if (title.length > BOARD_TITLE_LIMIT) {
    throw new BoardError("cap_reached", "Title cap reached", {
      cap: "title", max: BOARD_TITLE_LIMIT,
    })
  }
  return title
}

function assertDescription(description: unknown) {
  if (typeof description !== "string") {
    throw new BoardError("invalid_transition", "Description must be text")
  }
  if (description.length > BOARD_DESCRIPTION_LIMIT) {
    throw new BoardError("cap_reached", "Description cap reached", {
      cap: "description", max: BOARD_DESCRIPTION_LIMIT,
    })
  }
  return description
}

function assertSummary(summary: unknown, field = "summary") {
  if (typeof summary !== "string" || !summary.trim()) {
    throw new BoardError("invalid_transition", `${field} is required`)
  }
  if (summary.length > BOARD_SUMMARY_LIMIT) {
    throw new BoardError("cap_reached", "Summary cap reached", {
      cap: field, max: BOARD_SUMMARY_LIMIT,
    })
  }
  return summary
}

function canonicalReport(input: {
  outcome: ReportOutcome
  summary: string
  filesModified: string[]
  tests: Array<{ name: string; result: "passed" | "failed" | "not_run" }>
  references?: string[]
}) {
  return {
    summary: input.summary.trim(),
    outcome: input.outcome,
    filesModified: [...input.filesModified],
    tests: input.tests.map((test) => ({ name: test.name.trim(), result: test.result })),
    references: input.references ? [...input.references] : [],
  }
}

function fnv1a(value: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, "0")
}

function reportHash(report: ExecutionReport): string {
  return fnv1a(JSON.stringify(canonicalReport(report)))
}

function validateReportInput(input: {
  outcome: ReportOutcome
  summary: string
  filesModified: string[]
  tests: Array<{ name: string; result: "passed" | "failed" | "not_run" }>
  references?: string[]
}) {
  if (!REPORT_OUTCOMES.includes(input.outcome)) {
    throw new BoardError("invalid_transition", "Invalid report outcome")
  }
  assertSummary(input.summary)
  if (!Array.isArray(input.filesModified) || input.filesModified.length > BOARD_FILES_LIMIT) {
    throw new BoardError("cap_reached", "Too many modified files", {
      cap: "files", max: BOARD_FILES_LIMIT,
    })
  }
  for (const file of input.filesModified) {
    boardString(file, "filesModified[]", 1024)
  }
  if (!Array.isArray(input.tests) || input.tests.length > BOARD_TESTS_LIMIT) {
    throw new BoardError("cap_reached", "Too many test results", {
      cap: "tests", max: BOARD_TESTS_LIMIT,
    })
  }
  for (const test of input.tests) {
    if (!test || !TEST_RESULTS.includes(test.result)) {
      throw new BoardError("invalid_transition", "Invalid test result")
    }
    boardString(test.name, "tests[].name", 200)
  }
  if (input.references !== undefined) {
    if (!Array.isArray(input.references) || input.references.length > BOARD_REFERENCES_LIMIT) {
      throw new BoardError("cap_reached", "Too many references", {
        cap: "references", max: BOARD_REFERENCES_LIMIT,
      })
    }
    for (const reference of input.references) {
      boardString(reference, "references[]", 2048)
    }
  }
}

function applyReportRetention(board: Board, taskId: string) {
  const reports = board.executions
    .filter((execution) => execution.taskId === taskId &&
      execution.report && !(execution.report as ReportStub).stub)
    .sort((left, right) => {
      const a = (left.report as ExecutionReport).submittedAt
      const b = (right.report as ExecutionReport).submittedAt
      return a === b ? right.id.localeCompare(left.id) : b.localeCompare(a)
    })
  for (const execution of reports.slice(3)) {
    const full = execution.report as ExecutionReport
    execution.report = {
      stub: true,
      outcome: full.outcome,
      submittedAt: full.submittedAt,
      hash: reportHash(full),
    }
  }
}

export function createTask(
  team: TeamDocument,
  actorMemberId: string,
  input: { title: string; description?: string; assigneeMemberId?: string },
  now: string,
): Task {
  if (!canCreateTask(team, actorMemberId, input.assigneeMemberId)) {
    throw new BoardError("unauthorized", "Actor cannot create this task")
  }
  const title = assertTitle(input.title)
  const description = assertDescription(input.description ?? "")
  const { draft, board } = cloneDraft(team)
  if (board.tasks.length >= BOARD_MAX_TASKS) {
    throw new BoardError("cap_reached", "Task cap reached", {
      cap: "tasks", max: BOARD_MAX_TASKS,
    })
  }
  const task: Task = {
    id: newTaskId(board.tasks),
    runId: draft.teamRun.id,
    title,
    description,
    status: "todo",
    creatorMemberId: actorMemberId,
    createdAt: now,
    updatedAt: now,
  }
  if (input.assigneeMemberId !== undefined) {
    if (!draft.teamMembers.some((member) => member.id === input.assigneeMemberId)) {
      throw new BoardError("not_found", "Assignee is not in the run")
    }
    task.assigneeMemberId = input.assigneeMemberId
  }
  board.tasks.push(task)
  appendEvent(board, {
    type: "created", taskId: task.id, actorMemberId, at: now,
    detail: title,
  })
  commitDraft(team, draft, board, { revision: true })
  return task
}

export function assignTask(
  team: TeamDocument,
  actorMemberId: string,
  input: {
    taskId: string
    assigneeMemberId: string
    assignmentId: string
    review?: boolean
  },
  now: string,
): { task: Task; execution: TaskExecution; assignment: TeamAssignment } {
  const review = input.review === true
  boardString(input.taskId, "taskId", 64)
  boardString(input.assigneeMemberId, "assigneeMemberId", 200)
  boardString(input.assignmentId, "assignmentId", 200)
  const { draft, board } = cloneDraft(team)
  const task = findTask(board, input.taskId)
  if (!canManageTask(draft, actorMemberId, task, board)) {
    throw new BoardError("unauthorized", "Actor cannot manage this task")
  }
  const assignee = draft.teamMembers.find((member) =>
    member.id === input.assigneeMemberId)
  if (!assignee || !canAssignTeamTask(draft, actorMemberId, assignee.id)) {
    throw new BoardError("unauthorized", "Actor cannot assign this member")
  }
  if (task.status === "done" || task.status === "cancelled") {
    throw new BoardError("task_terminal", "Task is terminal")
  }
  if (review ? task.status !== "review" :
    task.status !== "todo" && task.status !== "doing") {
    throw new BoardError(
      "invalid_transition",
      review ? "Task is not in review" : "Task is not assignable",
    )
  }
  if (review) {
    if (activeExecutionForTask(board, task.id)) {
      throw new BoardError("active_execution", "Task already has an active execution")
    }
    if (latestReport(board, task.id)?.outcome !== "completed") {
      throw new BoardError(
        "invalid_transition",
        "A review can only be assigned after a completed work report",
      )
    }
    if (latestExecution(board, task.id)?.memberId === assignee.id) {
      throw new BoardError("self_review", "The last assignee cannot review their own work")
    }
  }
  if (draft.teamMembers.some((member) => member.assignment?.id === input.assignmentId)) {
    throw new BoardError("duplicate_id", "Assignment ID is already used")
  }
  if (assignee.assignment &&
    ACTIVE_EXECUTION.includes(executionStatusOf(assignee.assignment)) &&
    assignee.assignment.taskId !== task.id) {
    throw new BoardError("active_execution", "Member has another active assignment", {
      assignmentId: assignee.assignment.id,
    })
  }
  if (board.executions.length >= BOARD_MAX_EXECUTIONS) {
    throw new BoardError("cap_reached", "Execution cap reached", {
      cap: "executions", max: BOARD_MAX_EXECUTIONS,
    })
  }
  const taskExecutions = board.executions.filter((execution) =>
    execution.taskId === task.id).length
  if (taskExecutions >= BOARD_MAX_EXECUTIONS_PER_TASK) {
    throw new BoardError("cap_reached", "Per-task execution cap reached", {
      cap: "executions_per_task", max: BOARD_MAX_EXECUTIONS_PER_TASK,
    })
  }

  const previous = activeExecutionForTask(board, task.id)
  const previousAssignee = task.assigneeMemberId
  if (previous) {
    previous.status = "interrupted"
    previous.endedAt = now
    previous.interruptedReason = "Reassigned"
    for (const member of draft.teamMembers) {
      if (member.assignment?.executionId === previous.id) {
        member.assignment.status = "blocked"
        member.assignment.summary = "Reassigned"
        member.assignment.updatedAt = now
      }
    }
  }

  const execution: TaskExecution = {
    id: newExecutionId(board.executions),
    runId: draft.teamRun.id,
    taskId: task.id,
    memberId: assignee.id,
    transportId: input.assignmentId,
    status: "pending_ack",
    createdAt: now,
  }
  const assignment: TeamAssignment = {
    id: input.assignmentId,
    assignedByMemberId: actorMemberId,
    task: task.title,
    status: "pending_ack",
    createdAt: now,
    updatedAt: now,
    taskId: task.id,
    executionId: execution.id,
  }
  assignee.assignment = assignment
  task.assigneeMemberId = assignee.id
  if (!review) task.status = "doing"
  task.updatedAt = now
  board.executions.push(execution)
  appendEvent(board, {
    type: review || previous ||
      (!!previousAssignee && previousAssignee !== assignee.id)
      ? "reassigned"
      : "assigned",
    taskId: task.id,
    executionId: execution.id,
    actorMemberId,
    at: now,
    detail: `${review ? "Review: " : ""}${assignee.name}`,
  })
  commitDraft(team, draft, board, { revision: true })
  return { task, execution, assignment }
}

function executionStatusOf(assignment: TeamAssignment): ExecutionStatus {
  return assignment.status === "pending_ack" || assignment.status === "started"
    ? assignment.status
    : assignment.status === "blocked" ? "interrupted" : "concluded"
}

export function acknowledgeTask(
  team: TeamDocument,
  memberSessionId: string,
  assignmentId: string,
  status: "started" | "blocked",
  summary: string | undefined,
  now: string,
): { task: Task; execution: TaskExecution; assignment: TeamAssignment } {
  const member = memberBySession(team, memberSessionId)
  const { assignment } = assignmentFor(team, member.id, assignmentId)
  if (assignment.status !== "pending_ack") {
    throw new BoardError("invalid_transition", "Assignment is not pending")
  }
  const { draft, board } = cloneDraft(team)
  const draftMember = draft.teamMembers.find((candidate) => candidate.id === member.id)!
  const draftAssignment = draftMember.assignment!
  const execution = executionForAssignment(board, draftAssignment)
  if (execution.status !== "pending_ack") {
    throw new BoardError("invalid_transition", "Execution is not pending")
  }
  const task = findTask(board, execution.taskId)

  if (status === "started") {
    const readiness = evaluateDependencies(board, task.id)
    if (!readiness.ready) {
      throw new BoardError(
        "dependencies_unresolved",
        "Blocking dependencies are unresolved",
        { blockedBy: readiness.blockedBy },
      )
    }
    if (board.executions.some((candidate) =>
      candidate.id !== execution.id &&
      candidate.taskId === task.id &&
      ACTIVE_EXECUTION.includes(candidate.status))) {
      throw new BoardError("active_execution", "Task already has an active execution")
    }
    if (board.executions.some((candidate) =>
      candidate.id !== execution.id &&
      candidate.memberId === member.id &&
      ACTIVE_EXECUTION.includes(candidate.status))) {
      throw new BoardError("active_execution", "Member already has an active execution")
    }
    execution.status = "started"
    execution.startedAt = now
    draftAssignment.status = "started"
    draftAssignment.updatedAt = now
    task.updatedAt = now
    appendEvent(board, {
      type: "acknowledged",
      taskId: task.id,
      executionId: execution.id,
      actorMemberId: member.id,
      at: now,
    })
  } else {
    const reason = summary?.trim() || "Blocked by assignee"
    assertSummary(reason)
    execution.status = "interrupted"
    execution.endedAt = now
    execution.interruptedReason = reason
    draftAssignment.status = "blocked"
    draftAssignment.summary = reason
    draftAssignment.updatedAt = now
    delete task.assigneeMemberId
    task.updatedAt = now
    appendEvent(board, {
      type: "blocked",
      taskId: task.id,
      executionId: execution.id,
      actorMemberId: member.id,
      at: now,
      detail: reason,
    })
  }
  commitDraft(team, draft, board, { revision: true })
  return { task, execution, assignment: draftAssignment }
}

export function reportTask(
  team: TeamDocument,
  memberSessionId: string,
  assignmentId: string,
  input: {
    outcome: ReportOutcome
    summary: string
    filesModified: string[]
    tests: Array<{ name: string; result: "passed" | "failed" | "not_run" }>
    references?: string[]
  },
  now: string,
): { task: Task; execution: TaskExecution; assignment: TeamAssignment } {
  validateReportInput(input)
  const member = memberBySession(team, memberSessionId)
  const { assignment } = assignmentFor(team, member.id, assignmentId)
  // Resolve from the persisted board for idempotency.
  const storedBoard = assertWritableBoard(team.board)
  const storedExecution = assignment.executionId
    ? storedBoard.executions.find((candidate) => candidate.id === assignment.executionId)
    : undefined
  if (!storedExecution) throw new BoardError("not_found", "Execution not found")
  const canonical = canonicalReport(input)
  if (storedExecution.report) {
    const existing = storedExecution.report
    const identical = (existing as ReportStub).stub
      ? (existing as ReportStub).hash === fnv1a(JSON.stringify(canonical))
      : JSON.stringify(canonicalReport(existing as ExecutionReport)) ===
        JSON.stringify(canonical)
    if (!identical) {
      throw new BoardError("report_conflict", "A different report already exists")
    }
    return {
      task: findTask(storedBoard, storedExecution.taskId),
      execution: storedExecution,
      assignment,
    }
  }
  if (assignment.status !== "started" || storedExecution.status !== "started") {
    throw new BoardError("invalid_transition", "Assignment is not started")
  }
  const { draft, board } = cloneDraft(team)
  const draftMember = draft.teamMembers.find((candidate) => candidate.id === member.id)!
  const draftAssignment = draftMember.assignment!
  const execution = executionForAssignment(board, draftAssignment)
  const task = findTask(board, execution.taskId)
  execution.status = "concluded"
  execution.endedAt = now
  execution.report = {
    ...canonical,
    submittedAt: now,
  }
  task.status = "review"
  delete task.assigneeMemberId
  task.updatedAt = now
  draftAssignment.status = input.outcome === "blocked" ? "blocked" : "completed"
  draftAssignment.summary = canonical.summary
  draftAssignment.updatedAt = now
  appendEvent(board, {
    type: "reported",
    taskId: task.id,
    executionId: execution.id,
    actorMemberId: member.id,
    at: now,
    detail: input.outcome,
  })
  applyReportRetention(board, task.id)
  commitDraft(team, draft, board, { revision: true })
  return { task, execution, assignment: draftAssignment }
}

export function reviewTask(
  team: TeamDocument,
  actorMemberId: string,
  taskId: string,
  action: "accept" | "rework",
  summary: string | undefined,
  now: string,
): Task {
  const { draft, board } = cloneDraft(team)
  const task = findTask(board, taskId)
  if (!canManageTask(draft, actorMemberId, task, board)) {
    throw new BoardError("unauthorized", "Actor cannot review this task")
  }
  if (activeExecutionForTask(board, task.id)) {
    throw new BoardError("active_execution", "Review execution is still active")
  }
  if (action === "accept") {
    if (task.status === "done") return task
    if (task.status === "cancelled") throw new BoardError("task_terminal", "Task is cancelled")
    if (task.status !== "review") {
      throw new BoardError("invalid_transition", "Task is not in review")
    }
    const report = latestReport(board, task.id)
    if (report?.outcome !== "completed") {
      throw new BoardError("invalid_transition", "Latest report is not completed", {
        outcome: report?.outcome ?? null,
      })
    }
    task.status = "done"
    delete task.assigneeMemberId
    task.updatedAt = now
    appendEvent(board, {
      type: "accepted", taskId: task.id, actorMemberId, at: now,
      ...(summary ? { detail: assertSummary(summary) } : {}),
    })
  } else {
    if (task.status === "doing") return task
    if (task.status === "done" || task.status === "cancelled") {
      throw new BoardError("task_terminal", "Task is terminal")
    }
    if (task.status !== "review") {
      throw new BoardError("invalid_transition", "Task is not in review")
    }
    task.status = "doing"
    delete task.assigneeMemberId
    task.updatedAt = now
    appendEvent(board, {
      type: "reworked", taskId: task.id, actorMemberId, at: now,
      ...(summary ? { detail: assertSummary(summary) } : {}),
    })
  }
  commitDraft(team, draft, board, { revision: true })
  return task
}

export function interruptTask(
  team: TeamDocument,
  actorMemberId: string,
  taskId: string,
  reason: string,
  now: string,
): { task: Task; execution: TaskExecution; assignment?: TeamAssignment } {
  const explanation = assertSummary(reason, "reason")
  const { draft, board } = cloneDraft(team)
  const task = findTask(board, taskId)
  if (!canManageTask(draft, actorMemberId, task, board)) {
    throw new BoardError("unauthorized", "Actor cannot interrupt this task")
  }
  const execution = activeExecutionForTask(board, task.id)
  if (!execution) {
    throw new BoardError("no_active_execution", "Task has no active execution")
  }
  execution.status = "interrupted"
  execution.endedAt = now
  execution.interruptedReason = explanation
  let assignment: TeamAssignment | undefined
  for (const member of draft.teamMembers) {
    if (member.assignment?.executionId === execution.id) {
      member.assignment.status = "blocked"
      member.assignment.summary = explanation
      member.assignment.updatedAt = now
      assignment = member.assignment
    }
  }
  delete task.assigneeMemberId
  task.updatedAt = now
  appendEvent(board, {
    type: "interrupted", taskId: task.id, executionId: execution.id,
    actorMemberId, at: now, detail: explanation,
  })
  commitDraft(team, draft, board, { revision: true })
  return { task, execution, ...(assignment ? { assignment } : {}) }
}

export function cancelTask(
  team: TeamDocument,
  actorMemberId: string,
  taskId: string,
  reason: string,
  now: string,
): Task {
  const explanation = assertSummary(reason, "reason")
  const { draft, board } = cloneDraft(team)
  const task = findTask(board, taskId)
  if (!canManageTask(draft, actorMemberId, task, board)) {
    throw new BoardError("unauthorized", "Actor cannot cancel this task")
  }
  if (task.status === "done" || task.status === "cancelled") {
    throw new BoardError("task_terminal", "Task is terminal")
  }
  if (activeExecutionForTask(board, task.id)) {
    throw new BoardError("active_execution", "Interrupt the active execution first")
  }
  task.status = "cancelled"
  delete task.assigneeMemberId
  task.cancelledAt = now
  task.cancelledByMemberId = actorMemberId
  task.cancelledReason = explanation
  task.updatedAt = now
  appendEvent(board, {
    type: "cancelled", taskId: task.id, actorMemberId, at: now,
    detail: explanation,
  })
  commitDraft(team, draft, board, { revision: true })
  return task
}

export function deleteTask(
  team: TeamDocument,
  actorMemberId: string,
  taskId: string,
  now: string,
): void {
  if (actorMemberId !== team.teamRun.leadMemberId) {
    throw new BoardError("unauthorized", "Only the Team Lead may delete tasks")
  }
  const { draft, board } = cloneDraft(team)
  const task = findTask(board, taskId)
  if (board.executions.some((execution) => execution.taskId === task.id)) {
    throw new BoardError("invalid_transition", "Task has execution history")
  }
  if (board.dependencies.some((dependency) =>
    dependency.blockedByTaskId === task.id)) {
    throw new BoardError("invalid_transition", "Task has an incoming dependency")
  }
  board.tasks = board.tasks.filter((candidate) => candidate.id !== task.id)
  board.dependencies = board.dependencies.filter((dependency) =>
    dependency.taskId !== task.id)
  board.events = board.events.filter((event) => event.taskId !== task.id)
  void now
  commitDraft(team, draft, board, { revision: true })
}

export function addDependency(
  team: TeamDocument,
  actorMemberId: string,
  taskId: string,
  blockedByTaskId: string,
  now: string,
): Dependency {
  const { draft, board } = cloneDraft(team)
  const task = findTask(board, taskId)
  if (!canManageTask(draft, actorMemberId, task, board)) {
    throw new BoardError("unauthorized", "Actor cannot manage this task")
  }
  findTask(board, blockedByTaskId)
  if (taskId === blockedByTaskId) {
    throw new BoardError("dependency_self", "A task cannot block itself")
  }
  if (board.dependencies.some((dependency) =>
    dependency.taskId === taskId &&
    dependency.blockedByTaskId === blockedByTaskId)) {
    throw new BoardError("duplicate_id", "Dependency already exists")
  }
  if (board.dependencies.length >= BOARD_MAX_DEPENDENCIES) {
    throw new BoardError("cap_reached", "Dependency cap reached", {
      cap: "dependencies", max: BOARD_MAX_DEPENDENCIES,
    })
  }
  const blockers = board.dependencies.filter((dependency) =>
    dependency.taskId === taskId).length
  if (blockers >= BOARD_MAX_DEPENDENCIES_PER_TASK) {
    throw new BoardError("cap_reached", "Per-task dependency cap reached", {
      cap: "dependencies_per_task", max: BOARD_MAX_DEPENDENCIES_PER_TASK,
    })
  }
  if (hasDependencyPath(board.dependencies, blockedByTaskId, taskId)) {
    throw new BoardError("dependency_cycle", "Dependency would create a cycle")
  }
  const dependency = { taskId, blockedByTaskId }
  board.dependencies.push(dependency)
  appendEvent(board, {
    type: "dependency_added", taskId, actorMemberId, at: now,
    detail: blockedByTaskId,
  })
  commitDraft(team, draft, board, { revision: true })
  return dependency
}

export function removeDependency(
  team: TeamDocument,
  actorMemberId: string,
  taskId: string,
  blockedByTaskId: string,
  now: string,
): void {
  const { draft, board } = cloneDraft(team)
  const task = findTask(board, taskId)
  if (!canManageTask(draft, actorMemberId, task, board)) {
    throw new BoardError("unauthorized", "Actor cannot manage this task")
  }
  const index = board.dependencies.findIndex((dependency) =>
    dependency.taskId === taskId &&
    dependency.blockedByTaskId === blockedByTaskId)
  if (index < 0) throw new BoardError("not_found", "Dependency not found")
  board.dependencies.splice(index, 1)
  appendEvent(board, {
    type: "dependency_removed", taskId, actorMemberId, at: now,
    detail: blockedByTaskId,
  })
  commitDraft(team, draft, board, { revision: true })
}
