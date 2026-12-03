import { connectHost } from "@openchamber/sdk"
import { applyHostReady } from "@openchamber/sdk/ui"
import { parse as parseYaml, stringify as stringifyYaml } from "yaml"
import { nextAcronym } from "../src/core"
import {
  activationDenied, buildActivationPrompt, createActivationRequestId,
  validateActivationHandoff,
} from "./activation"
import { parseAuditEvents, type AuditEvent } from "./audit"
import { parseAgentFrontmatter } from "./agent-frontmatter"
import {
  BOARD_COLUMNS, TASK_STATUSES, activeTeamView, applyBoardFailure,
  applyBoardResponse, boardSignature, parseBoardResponse, parseTaskDetail, pollDelay,
  shouldApplyBoardRead, shouldPollBoard,
  type BoardState, type BoardTask, type TaskDetail, type TaskStatus,
} from "./board"
import {
  initialVisibleTaskCount, nextVisibleTaskCount, renderBoard, sortTasks,
  TASKS_PER_BATCH, updateTaskRuntimes,
} from "./board-view"
import {
  panelTabForKey, panelTabState, type PanelTab,
} from "./tabs"

type Agent = {
  id: string
  name: string
  description?: string
  mode: "primary" | "subagent" | "all"
  hidden: boolean
}
type Member = { name: string; agent: string }
type Domain = { name: string; lead: string; members: string[] }
type Config = {
  lead?: string
  solo?: boolean
  roster?: Member[]
  domains?: Domain[]
  teamGuideExists?: boolean
  teamGuideMode?: "append" | "overwrite"
}
type Preview = {
  members: Array<{
    name: string
    role: string
    acronym: string
    parent: string | null
  }>
  domains: Domain[]
}
type SavedTeam = {
  id: string
  name: string
  solo?: boolean
  lead: { name: string; agent: string }
  roster: Member[]
  domains: Domain[]
}
type TeamStore = { version: 1; teams: SavedTeam[] }
type SessionTeamStatus = {
  active: boolean
  legacy?: boolean
  savedTeamId?: string
  lead?: string
  roster?: Member[]
  domains?: Domain[]
}
type ActivationStatus = {
  requestId: string
  teamId: string
  teamName: string
  lead: string
  roster: Member[]
  domains: Domain[]
  startedAt: number
  state: "pending" | "activated" | "failed" | "denied" | "unknown"
  error?: string
}

const host = connectHost()
const root = document.querySelector<HTMLElement>("#app")!
let activation: ActivationStatus | null = null
let auditEvents: AuditEvent[] = []
let auditError: string | null = null
let pollGeneration = 0
let projectDirectory: string | null = null
let readyDirectory: string | null = null
let readySessionId: string | null = null
let initialized = false
let contextGeneration = 0
let teamRequestGeneration = 0
let teamStore: TeamStore | null = null
let teamStoreError = ""
let managerRead = 0
let agentError = ""
let selectedTeamId = ""
let activeTeamId = ""
let sessionTeamActive = false
let legacyTeamInSession = false
let teamClosed = false
let activePanelTab: PanelTab = "team"
type BoardSnap = { status: TaskStatus; blocked: boolean }
type PanelBoard = Omit<BoardState, "activeTeamId" | "sessionTeamActive">

function emptyBoard(): PanelBoard {
  return {
    run: null,
    tasks: [],
    members: [],
    truncated: false,
    tasksTruncated: false,
    boardError: null,
    boardErrorAlert: false,
  }
}

let board = emptyBoard()
let boardInFlight = false
let boardRefreshQueued = false
let boardGeneration = 0
let boardPolling = false
let boardTimer: ReturnType<typeof setTimeout> | undefined
let boardNode: HTMLElement | null = null
let boardKey = ""
let lastBoardReadAt: number | null = null
let consecutiveFailures = 0
let lastSnap: Map<string, BoardSnap> | null = null
let visibleTaskCounts: Partial<Record<TaskStatus, number>> = {}
let openTaskId: string | null = null
let detail: TaskDetail | null = null
let detailFailed = false
let detailToken = 0
let projectAgents: Agent[] = []

function parse<T>(value: string | undefined, fallback: T): T {
  if (!value) return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

function parseAgents(value: string | undefined, stage: string) {
  const parsed = parse<unknown>(value, {})
  if (Array.isArray(parsed)) {
    return stage === "lead"
      ? { lead: parsed as Agent[], roster: [] as Agent[] }
      : { lead: [] as Agent[], roster: parsed as Agent[] }
  }
  if (!parsed || typeof parsed !== "object") {
    return { lead: [] as Agent[], roster: [] as Agent[] }
  }
  const agents = parsed as { lead?: unknown; roster?: unknown }
  return {
    lead: Array.isArray(agents.lead) ? agents.lead as Agent[] : [],
    roster: Array.isArray(agents.roster) ? agents.roster as Agent[] : [],
  }
}

function esc(value: unknown): string {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]!)
}

function showError(message: string) {
  const status = root.querySelector<HTMLElement>("[data-status]")
  if (status) status.textContent = message
}

function drawActivationStatus() {
  const target = root.querySelector<HTMLElement>("[data-activation]")
  if (!target || !activation) return
  const detailsOpen = target.querySelector<HTMLDetailsElement>(
    ".activation-details",
  )?.open ?? false
  const memberCount = activation.roster.length
  const domainCount = activation.domains.length
  const text = activation.state === "pending"
    ? `Activating “${activation.teamName}”…`
    : activation.state === "activated"
      ? `Team “${activation.teamName}” activated.`
      : activation.state === "failed"
        ? "Activation failed. Check the configuration and try again."
        : activation.state === "denied"
          ? `Activation denied for “${activation.teamName}”. The permission request was declined, so no team was created.`
          : `Status unavailable for “${activation.teamName}”. ${activation.error ?? "The service may be unauthorized or unreachable."}`
  target.innerHTML = `<article class="activation-status" data-state="${activation.state}">
    <div class="activation-status-line" role="status">
      <span class="activation-status-dot" aria-hidden="true"></span>
      <strong>${esc(text)}</strong>
    </div>
    <details class="activation-details"${detailsOpen ? " open" : ""}>
      <summary><strong>Team composition</strong><span>${memberCount} members · ${domainCount} domains</span></summary>
      <div class="activation-details-body">
        <div class="activation-lead"><span>Team lead</span><strong>${esc(activation.lead)}</strong></div>
        <section class="activation-group">
          <h3>Members <span>${memberCount}</span></h3>
          <ul class="activation-members">${activation.roster.map((member) =>
            `<li><strong>${esc(member.name)}</strong><code>${esc(member.agent)}</code></li>`,
          ).join("") || '<li class="activation-empty">No additional members</li>'}</ul>
        </section>
        <section class="activation-group">
          <h3>Domains <span>${domainCount}</span></h3>
          <div class="activation-domains">${activation.domains.map((domain) =>
            `<article class="activation-domain">
              <div class="activation-domain-heading"><strong>${esc(domain.name)}</strong><span>Lead · ${esc(domain.lead)}</span></div>
              <div class="activation-chips">${domain.members.map((member) =>
                `<span>${esc(member)}</span>`,
              ).join("")}</div>
            </article>`,
          ).join("") || '<p class="activation-empty">No domains configured</p>'}</div>
        </section>
      </div>
    </details>
    </article>${
    activation.state === "unknown"
      ? '<button type="button" data-recheck>Check again</button>' : ""
  }`
  target.querySelector<HTMLButtonElement>("[data-recheck]")
    ?.addEventListener("click", () => void pollActivation(true))
}

function teamSignature(team: {
  lead: string
  roster: Member[]
  domains: Domain[]
}) {
  const members = team.roster.map(({ name, agent }) =>
    [name.trim().toLowerCase(), agent] as const,
  ).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  const domains = team.domains.map(({ name, lead, members }) => [
    name.trim().toLowerCase(),
    lead.trim().toLowerCase(),
    members.map((member) => member.trim().toLowerCase()).sort(),
  ] as const).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  return JSON.stringify([team.lead, members, domains])
}

async function readActiveTeam(
  sessionId: string,
  generation: number,
): Promise<string> {
  if (generation !== contextGeneration) return ""
  const requestGeneration = ++teamRequestGeneration
  try {
    const response = await host.serviceRequest({
      method: "GET",
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/team`,
    })
    if (generation !== contextGeneration ||
      requestGeneration !== teamRequestGeneration) return ""
    if (response.status !== 200) throw new Error("Could not read session team")
    const status = JSON.parse(response.body) as SessionTeamStatus
    if (!status.active) {
      const previouslyActive = sessionTeamActive || !!board.run
      activeTeamId = ""
      sessionTeamActive = false
      legacyTeamInSession = status.legacy === true
      teamClosed = activeTeamView({ active: false, previouslyActive }) === "closed"
      resetBoard()
      return ""
    }

    const matchById = status.savedTeamId
      ? teamStore?.teams.find((team) => team.id === status.savedTeamId)
      : undefined
    const matches = teamStore && status.lead && status.roster && status.domains
      ? teamStore.teams.filter((team) =>
        teamSignature({
          lead: team.lead.agent,
          roster: team.roster,
          domains: team.domains,
        }) === teamSignature({
          lead: status.lead!,
          roster: status.roster!,
          domains: status.domains!,
        }),
      )
      : []
    const match = matchById ?? (matches.length === 1 ? matches[0] : undefined)
    const nextActiveTeamId = match?.id ?? ""
    const changed = sessionTeamActive && activeTeamId !== nextActiveTeamId
    sessionTeamActive = true
    legacyTeamInSession = false
    activeTeamId = nextActiveTeamId
    teamClosed = false
    if (changed) resetBoard()
    if (match || !teamStore) {
      return ""
    }
    return "A team is active in this session, but it does not match a saved configuration."
  } catch {
    if (generation !== contextGeneration ||
      requestGeneration !== teamRequestGeneration) return ""
    return "The team status could not be verified. The Orchestra service is unavailable or unauthorized."
  }
}

function boardState(): BoardState {
  return { activeTeamId, sessionTeamActive, ...board }
}

function setBoard(next: BoardState) {
  board = {
    run: next.run,
    tasks: next.tasks,
    members: next.members,
    truncated: next.truncated,
    tasksTruncated: next.tasksTruncated,
    boardError: next.boardError,
    boardErrorAlert: next.boardErrorAlert,
  }
}

function resetBoard() {
  boardGeneration++
  boardRefreshQueued = boardInFlight
  board = emptyBoard()
  lastBoardReadAt = null
  consecutiveFailures = 0
  lastSnap = null
  visibleTaskCounts = {}
  openTaskId = null
  detail = null
  detailFailed = false
  detailToken++
  boardNode = null
  boardKey = ""
  drawConnectionStatus()
}

function invalidateBoardReads() {
  boardGeneration++
}

// The board is a separate read so a board failure never clears the active-team
// badge, which comes only from the unchanged /team contract.
async function readBoard(generation: number, force = false) {
  if (force) boardGeneration++
  const sessionId = readySessionId
  if (!sessionId || generation !== contextGeneration) return
  if (boardInFlight) {
    if (force) boardRefreshQueued = true
    return
  }
  const requestBoardGeneration = boardGeneration
  const requestRun = board.run
  boardRefreshQueued = false
  boardInFlight = true
  let next: BoardState | undefined
  let fresh = false
  let retryRunSwitch = false
  try {
    const response = await host.serviceRequest({
      method: "GET",
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/board`,
    })
    // A read started under a previous context must not touch this one.
    if (generation !== contextGeneration ||
      requestBoardGeneration !== boardGeneration) return
    if (response.status !== 200) throw new Error("Could not read the board")
    const state = boardState()
    const parsed = parseBoardResponse(response.body)
    const responseRun = parsed.active ? parsed.run : null
    if (!shouldApplyBoardRead({
      requestGeneration: requestBoardGeneration,
      currentGeneration: boardGeneration,
      requestRun,
      currentRun: board.run,
      responseRun,
      allowRunSwitch: force || requestRun === null,
    })) {
      retryRunSwitch = true
      throw new Error("The task board changed runs. Refreshing the board.")
    }
    const wasActive = state.sessionTeamActive || !!board.run
    next = applyBoardResponse(state, parsed)
    if (!parsed.active) {
      teamClosed = wasActive
    } else {
      teamClosed = false
    }
    fresh = true
  } catch {
    if (generation !== contextGeneration ||
      requestBoardGeneration !== boardGeneration) return
    const state = boardState()
    next = applyBoardFailure(state)
  } finally {
    boardInFlight = false
    if (boardRefreshQueued || retryRunSwitch) {
      boardRefreshQueued = false
      void readBoard(contextGeneration, true)
    }
  }
  if (!next) return
  const runChanged = next.run !== board.run
  activeTeamId = next.activeTeamId
  sessionTeamActive = next.sessionTeamActive
  setBoard(next)
  // A new run has its own tasks: an open detail and the previous (task, status)
  // set from the old run must not survive it.
  if (runChanged) {
    lastSnap = null
    visibleTaskCounts = {}
  }
  if (openTaskId &&
    (runChanged || !board.tasks.some((task) => task.id === openTaskId))) {
    closeDetail()
  }
  if (fresh) {
    lastBoardReadAt = Date.now()
    consecutiveFailures = 0
    announceDelta()
  } else {
    consecutiveFailures++
  }
  drawConnectionStatus()
  drawBoard()
}

function stopBoardPolling() {
  boardPolling = false
  if (boardTimer !== undefined) {
    clearTimeout(boardTimer)
    boardTimer = undefined
  }
}

function startBoardPolling() {
  boardPolling = true
  scheduleBoardPoll()
}

// setTimeout, not setInterval: the next delay depends on the failure count.
function scheduleBoardPoll() {
  if (!boardPolling) return
  if (boardTimer !== undefined) clearTimeout(boardTimer)
  boardTimer = setTimeout(async () => {
    boardTimer = undefined
    if (!boardPolling) return
    if (shouldPollBoard({
      hidden: document.hidden,
      sessionId: readySessionId,
      sectionPresent: !!root.querySelector("[data-assignments]"),
    })) await readBoard(contextGeneration)
    scheduleBoardPoll()
  }, pollDelay(consecutiveFailures))
}

async function pollActivation(recheck = false) {
  if (!activation || document.hidden) return
  const generation = ++pollGeneration
  const started = Date.now()
  activation.state = "pending"
  drawActivationStatus()
  while (generation === pollGeneration && activation?.state === "pending") {
    if (Date.now() - started > 600_000) {
      activation.state = "unknown"
      drawActivationStatus()
      return
    }
    try {
      const response = await host.serviceRequest({
        method: "GET",
        path: `/v1/activations/${activation.requestId}`,
      })
      if (response.status === 200) {
        const receipt = JSON.parse(response.body) as {
          state?: ActivationStatus["state"]; error?: string
        }
        if (receipt.state === "activated" || receipt.state === "failed") {
          activation.state = receipt.state
          activation.error = receipt.state === "failed" ? "plugin" : undefined
          if (receipt.state === "activated") {
            activeTeamId = activation.teamId
            sessionTeamActive = true
            teamClosed = false
            await readBoard(contextGeneration, true)
          }
          renderManager()
          drawActivationStatus()
          return
        }
      } else if (response.status !== 404 && response.status !== 503) {
        activation.state = "unknown"
        drawActivationStatus()
        return
      }
    } catch (error) {
      activation.state = "unknown"
      const code = (error as { code?: string })?.code
      activation.error = code === "NOT_GRANTED" || code === "NO_SERVICE"
        ? "Authorize the Orchestra service in the extension settings."
        : "The Orchestra service is unreachable."
      drawActivationStatus()
      return
    }
    if (!recheck) await new Promise((resolve) => setTimeout(resolve, 1500))
    else recheck = false
    await loadAudit()
    if (generation !== pollGeneration) return
    // A denied permission leaves no receipt; stop instead of polling for 10 min.
    if (activation && activationDenied(
      auditEvents, activation.requestId, readySessionId!, activation.startedAt,
    )) {
      activation.state = "denied"
      drawActivationStatus()
      return
    }
  }
}

async function loadAudit() {
  if (!readySessionId) return
  try {
    const response = await host.serviceRequest({
      method: "GET",
      path: `/v1/sessions/${encodeURIComponent(readySessionId)}/audit`,
    })
    if (response.status !== 200) throw new Error("Audit history is unavailable")
    auditEvents = parseAuditEvents(response.body)
    auditError = null
  } catch (error) {
    auditError = error instanceof Error
      ? error.message
      : "Audit history is unavailable."
  }
  drawAudit()
}

function boardErrorText() {
  if (!board.boardError) return null
  if (lastBoardReadAt === null) {
    return `${board.boardError} Retrying automatically.`
  }
  const time = new Date(lastBoardReadAt)
    .toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  return `${board.boardError} Last data from ${time}.`
}

function drawConnectionStatus() {
  const status = root.querySelector<HTMLElement>("[data-connection-status]")
  if (!status) return
  const disconnected = !!board.boardError || (initialized && !readySessionId)
  const label = disconnected
    ? board.boardError
      ? `Disconnected · retrying in ${pollDelay(consecutiveFailures) / 1000} s`
      : "Not connected"
    : lastBoardReadAt === null
      ? "Connecting…"
      : "Live · every 5 s"
  status.dataset.state = disconnected
    ? "error"
    : lastBoardReadAt === null
      ? "pending"
      : "connected"
  const text = status.querySelector<HTMLElement>("[data-connection-label]")
  if (text) text.textContent = label
}

// Everything the board markup depends on. Comparing it is what keeps focus,
// selection and the copied state across the five-second refresh.
function boardKeyOf() {
  const signature = board.run
    ? boardSignature({
      active: true,
      run: board.run,
      tasks: board.tasks,
      members: board.members,
      truncated: board.truncated,
      tasksTruncated: board.tasksTruncated,
    })
    : "inactive"
  return [
    signature,
    openTaskId ?? "",
    detail?.id ?? "",
    detailFailed ? 1 : 0,
    teamClosed ? 1 : 0,
    board.boardError ?? "",
    board.boardErrorAlert ? 1 : 0,
    lastBoardReadAt === null ? 1 : 0,
  ].join("#")
}

function drawBoard() {
  const target = root.querySelector<HTMLElement>("[data-assignments]")
  if (!target) return
  const closed = teamClosed
  const boardError = boardErrorText()
  if ((!readySessionId || lastBoardReadAt !== null) &&
    !sessionTeamActive && !activeTeamId && !closed && !boardError) {
    if (boardNode === target && boardKey === "no-team") return
    target.innerHTML = '<p class="muted">No active team. Tasks will appear here once a team is active and work is assigned.</p>'
    boardNode = target
    boardKey = "no-team"
    return
  }
  if (target === boardNode && boardKeyOf() === boardKey) return
  target.innerHTML = renderBoard({
    state: { ...boardState(), boardError },
    openTaskId,
    detail,
    detailFailed,
    closed,
    loading: lastBoardReadAt === null && !boardError,
    now: lastBoardReadAt ?? Date.now(),
    visibleTaskCounts,
  })
  updateTaskRuntimes(target, lastBoardReadAt ?? Date.now())
  // The alert is announced by that write and only once.
  board.boardErrorAlert = false
  boardNode = target
  boardKey = boardKeyOf()
}

function announce(message: string) {
  const status = root.querySelector<HTMLElement>("[data-board-status]")
  if (status) status.textContent = message
}

function columnLabel(status: TaskStatus) {
  return BOARD_COLUMNS.find((column) => column.status === status)?.label ??
    "Cancelled"
}

// Only the (task, status) set is announced: no titles, no focus moves, and
// nothing at all when a poll returns the same board.
function announceDelta() {
  const current = new Map<string, BoardSnap>(board.tasks.map((task) =>
    [task.id, { status: task.status, blocked: task.blocked }],
  ))
  const previous = lastSnap
  lastSnap = current
  if (!previous || !previous.size) return
  if (activePanelTab !== "tasks") return
  const moved = new Map<string, number>()
  let blocked = 0
  for (const [id, task] of current) {
    const was = previous.get(id)
    if (!was) continue
    if (was.status !== task.status) {
      const label = columnLabel(task.status)
      moved.set(label, (moved.get(label) ?? 0) + 1)
    }
    if (task.blocked && !was.blocked) blocked++
  }
  const parts = Array.from(moved, ([label, count]) =>
    `${count} ${count === 1 ? "task" : "tasks"} moved to ${label}.`)
  if (blocked) parts.push(`${blocked} blocked.`)
  if (parts.length) announce(parts.join(" "))
}

async function copyTaskId(taskId: string) {
  if (!taskId) return
  try {
    await host.writeClipboard(taskId)
    announce("Task ID copied")
  } catch {
    announce("Copy failed")
  }
}

function taskButton(taskId: string) {
  return root.querySelector<HTMLElement>(
    `.task-open[data-open="${CSS.escape(taskId)}"]`,
  )
}

function closeDetail(restoreFocus = false) {
  const taskId = openTaskId
  openTaskId = null
  detail = null
  detailFailed = false
  detailToken++
  drawBoard()
  if (restoreFocus && taskId) taskButton(taskId)?.focus()
}

async function openTask(taskId: string) {
  if (!taskId) return
  const generation = contextGeneration
  const token = ++detailToken
  openTaskId = taskId
  detail = null
  detailFailed = false
  drawBoard()
  taskButton(taskId)?.focus()
  const sessionId = readySessionId
  try {
    if (!sessionId) throw new Error("No session")
    const response = await host.serviceRequest({
      method: "GET",
      path: `/v1/sessions/${encodeURIComponent(sessionId)}` +
        `/tasks/${encodeURIComponent(taskId)}`,
    })
    // A newer open, a closed detail or a new context drops this read: the
    // service request carries no abort signal, so the token is the abort.
    if (token !== detailToken || generation !== contextGeneration) return
    if (response.status !== 200) throw new Error("Could not read the task")
    detail = parseTaskDetail(response.body)
    detailFailed = false
  } catch {
    if (token !== detailToken || generation !== contextGeneration) return
    detail = null
    detailFailed = true
  }
  drawBoard()
}

// One delegated handler survives every board redraw, so a poll never has to
// rebind listeners and no control moves focus on its own.
root.addEventListener("click", (event) => {
  const target = event.target as HTMLElement | null
  if (!target) return
  const taskCountControl = target.closest<HTMLButtonElement>(
    "[data-show-more], [data-hide-tasks]",
  )
  if (taskCountControl) {
    const hide = taskCountControl.dataset.hideTasks !== undefined
    const status = (
      taskCountControl.dataset.showMore ??
      taskCountControl.dataset.hideTasks
    ) as TaskStatus
    if (!TASK_STATUSES.includes(status)) return
    const ordered = sortTasks(
      board.tasks.filter((task) => task.status === status),
    )
    const previous = visibleTaskCounts[status] ?? TASKS_PER_BATCH
    const visible = hide
      ? initialVisibleTaskCount(ordered.length)
      : nextVisibleTaskCount(previous, ordered.length)
    if (visible === previous) return
    visibleTaskCounts = { ...visibleTaskCounts, [status]: visible }
    boardKey = ""
    drawBoard()
    const nextMore = root.querySelector<HTMLButtonElement>(
      `[data-show-more="${status}"]`,
    )
    if (nextMore) nextMore.focus()
    else if (status === "cancelled") {
      root.querySelector<HTMLElement>("#column-cancelled")?.focus()
    } else taskButton(ordered[visible - 1]?.id ?? "")?.focus()
    return
  }
  const copy = target.closest<HTMLElement>("[data-copy]")
  if (copy) {
    void copyTaskId(copy.dataset.copy ?? "")
    return
  }
  const taskId = target.closest<HTMLElement>("[data-open]")?.dataset.open
  if (!taskId) return
  // The same control opens and closes, so closing restores its own focus.
  if (taskId === openTaskId) closeDetail(true)
  else void openTask(taskId)
})

root.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !openTaskId) return
  event.preventDefault()
  closeDetail(true)
})

function drawAudit() {
  const target = root.querySelector<HTMLElement>("[data-audit]")
  if (!target) return
  const openOperations = new Set(
    [...target.querySelectorAll<HTMLDetailsElement>("details[data-audit-key]")]
      .filter((item) => item.open)
      .map((item) => item.dataset.auditKey!),
  )
  const labels = {
    activate_team: "Activate team",
    complete_team: "Close team",
    delete_agent: "Delete child agent",
  }
  const error = auditError
    ? `<p role="alert">${esc(auditError)} Showing the last retrieved entries.</p>`
    : ""
  const events = auditEvents.length
    ? auditEvents.map((event) => `
      <details class="audit-operation" data-audit-key="${esc(JSON.stringify([event.at, event.operation, event.resources]))}"${openOperations.has(JSON.stringify([event.at, event.operation, event.resources])) ? " open" : ""}>
        <summary>
          <strong>${labels[event.operation]}</strong>
          <span class="badge" data-decision="${event.decision}">Permission ${event.decision === "allowed" ? "allowed" : "denied"}</span>
        </summary>
        <dl>
          <div><dt>Time</dt><dd>${esc(new Date(event.at).toLocaleString())}</dd></div>
          <div><dt>Resources</dt><dd><ul>${event.resources.map((resource) => `<li>${esc(resource)}</li>`).join("")}</ul></dd></div>
        </dl>
      </details>`).join("")
    : '<p class="muted">No sensitive operations recorded for this session.</p>'
  target.innerHTML = `<h2>Recent sensitive operations</h2>${error}${events}`
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    pollGeneration++
    stopBoardPolling()
  } else {
    // Refresh team activity first, then issue exactly one forced board read.
    const generation = contextGeneration
    if (readySessionId && root.querySelector("[data-refresh]")) {
      stopBoardPolling()
      invalidateBoardReads()
      void (async () => {
        await readActiveTeam(readySessionId!, generation)
        if (generation !== contextGeneration || document.hidden) return
        await readBoard(generation, true)
        if (generation !== contextGeneration) return
        drawBoard()
        void loadAudit()
        startBoardPolling()
      })()
    } else startBoardPolling()
    if (activation?.state === "pending") void pollActivation()
  }
})
window.addEventListener("pagehide", () => {
  pollGeneration++
  stopBoardPolling()
})
setInterval(() => {
  if (!document.hidden) {
    const target = root.querySelector<HTMLElement>("[data-assignments]")
    if (target) updateTaskRuntimes(target)
  }
  if (!document.hidden && root.querySelector("[data-audit]")) {
    void loadAudit()
  }
}, 3000)

async function answer(value: unknown, button: HTMLButtonElement) {
  button.disabled = true
  try {
    await host.answerBlock(JSON.stringify(value))
  } catch {
    button.disabled = false
    showError("Could not submit this step. Please try again.")
  }
}

function button(label: string, primary = false) {
  return `<button type="button"${primary ? ' class="primary"' : ""}>${esc(label)}</button>`
}

const TEAM_FILE = ".team.yml"

function slug(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
}

async function readTeamStore(request: number) {
  teamStore = null
  teamStoreError = ""
  if (!projectDirectory) {
    teamStore = { version: 1, teams: [] }
    return
  }
  try {
    const { content } = await host.readFile(TEAM_FILE)
    if (request !== managerRead) return
    const parsed = parseYaml(content) as Partial<TeamStore>
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.teams)) {
      throw new Error("This project's .team.yml uses an unsupported format. Expected version: 1 and a teams list.")
    }
    const ids = new Set<string>()
    for (const team of parsed.teams) {
      if (!team || typeof team !== "object" || typeof team.id !== "string" ||
        !team.id || ids.has(team.id) || typeof team.name !== "string" ||
        !team.lead || typeof team.lead.name !== "string" ||
        typeof team.lead.agent !== "string" || !Array.isArray(team.roster) ||
        !Array.isArray(team.domains) ||
        team.roster.some((member) => !member ||
          typeof member.name !== "string" || typeof member.agent !== "string") ||
        team.domains.some((domain) => !domain ||
          typeof domain.name !== "string" || typeof domain.lead !== "string" ||
          !Array.isArray(domain.members) ||
          domain.members.some((member) => typeof member !== "string"))) {
        throw new Error("Invalid .team.yml format: check IDs, lead, roster, and domains.")
      }
      ids.add(team.id)
    }
    teamStore = parsed as TeamStore
  } catch (error) {
    if (request !== managerRead) return
    if ((error as { code?: string })?.code === "NOT_FOUND") {
      teamStore = { version: 1, teams: [] }
    } else {
      teamStoreError = `Couldn't load saved teams: ${error instanceof Error ? error.message : String(error)}`
    }
  }
}

async function writeTeamStore(store: TeamStore) {
  if (!projectDirectory) throw new Error("Open a project first.")
  if (store !== teamStore) throw new Error("Saved teams have changed or could not be loaded. Refresh before saving.")
  teamStore.teams.sort((a, b) => a.name.localeCompare(b.name))
  await host.writeFile(TEAM_FILE, stringifyYaml(teamStore, { lineWidth: 100 }))
}

const builtIns: Agent[] = [
  { id: "build", name: "Build", mode: "primary", hidden: false },
  { id: "plan", name: "Plan", mode: "primary", hidden: false },
  { id: "general", name: "General", mode: "subagent", hidden: false },
  { id: "explore", name: "Explore", mode: "subagent", hidden: false },
]

async function readProjectAgents() {
  if (!projectDirectory) return builtIns
  const files: string[] = []
  const walk = async (path: string): Promise<void> => {
    let entries: Array<{ name: string; kind: string }>
    try {
      ;({ entries } = await host.listDir(path))
    } catch (error) {
      if ((error as { code?: string }).code === "NOT_FOUND") return
      throw error
    }
    for (const entry of entries) {
      const child = `${path}/${entry.name}`
      if (entry.kind === "directory") await walk(child)
      else if (entry.kind === "file" && entry.name.toLowerCase().endsWith(".md")) {
        files.push(child)
      }
    }
  }
  await walk(".opencode/agents")
  const localAgents = await Promise.all(files.map(async (path) => {
    const id = path.slice(".opencode/agents/".length).replace(/\.md$/i, "")
    const { content } = await host.readFile(path)
    const frontmatter = content.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\s*\r?\n|$)/)
    const raw = frontmatter ? parseAgentFrontmatter(frontmatter[1]) : {}
    const metadata = raw && typeof raw === "object"
      ? raw as Record<string, unknown> : {}
    const mode = metadata.mode === "subagent" || metadata.mode === "all" ||
      metadata.mode === "primary" ? metadata.mode : "primary"
    return {
      id,
      name: typeof metadata.name === "string" ? metadata.name : id,
      description: typeof metadata.description === "string"
        ? metadata.description : undefined,
      mode,
      hidden: metadata.hidden === true || metadata.disabled === true,
    } satisfies Agent
  }))
  const merged = new Map(builtIns.map((agent) => [agent.id, agent]))
  for (const agent of localAgents) merged.set(agent.id, agent)
  return [...merged.values()].filter((agent) => !agent.hidden)
}

async function readManager(refresh: boolean) {
  const generation = contextGeneration
  const request = ++managerRead
  teamRequestGeneration++
  if (refresh) invalidateBoardReads()
  const [, agents] = await Promise.allSettled([readTeamStore(request), readProjectAgents()])
  if (request !== managerRead) return
  projectAgents = agents.status === "fulfilled" ? agents.value : builtIns
  agentError = agents.status === "rejected" ? `Couldn't load project roles: ${String(agents.reason)}` : ""
  const message = readySessionId ? await readActiveTeam(readySessionId, generation) : ""
  if (request !== managerRead) return
  await readBoard(generation, refresh)
  if (request !== managerRead) return
  if (refresh) {
    await loadAudit()
    if (request !== managerRead) return
  }
  renderManager(message || (refresh && teamStore && !agentError ? "Configurations and roles refreshed." : ""))
  if (!boardPolling && !document.hidden) startBoardPolling()
  if (!refresh) void loadAudit()
}

function agentOptions(
  mode: "lead" | "roster",
  selected = "",
) {
  const agents = projectAgents.filter((agent) =>
    mode === "lead"
      ? agent.mode === "primary" || agent.mode === "all"
      : (agent.mode === "subagent" || agent.mode === "all") &&
        agent.id !== "explore",
  )
  return `${selected && !agents.some((agent) => agent.id === selected)
    ? `<option value="${esc(selected)}" selected>${esc(selected)} (non disponibile)</option>`
    : ""}${agents.map((agent) =>
    `<option value="${esc(agent.id)}"${agent.id === selected ? " selected" : ""}>${esc(agent.id.includes("/") ? agent.id : agent.name)}</option>`,
  ).join("")}`
}

function suggestedMemberNames(roster: Member[]) {
  const counts = new Map<string, number>()
  const positions = new Map<string, number>()
  roster.forEach(({ agent }) => counts.set(agent, (counts.get(agent) ?? 0) + 1))
  return roster.map(({ agent }) => {
    const label = projectAgents.find((item) => item.id === agent)?.name ?? agent
    const position = (positions.get(agent) ?? 0) + 1
    positions.set(agent, position)
    return counts.get(agent)! > 1 ? `${label} ${position}` : label
  })
}

function selectPanelTab(tab: PanelTab, focus = false) {
  activePanelTab = tab
  for (const candidate of ["team", "tasks"] as const) {
    const button = root.querySelector<HTMLButtonElement>(
      `[data-panel-tab="${candidate}"]`,
    )
    const panel = root.querySelector<HTMLElement>(
      `[data-tab-panel="${candidate}"]`,
    )
    if (!button || !panel) continue
    const state = panelTabState(tab, candidate)
    button.setAttribute("aria-selected", String(state.selected))
    button.tabIndex = state.tabIndex
    panel.hidden = !state.selected
    if (state.selected && focus) button.focus()
  }
}

function bindPanelTabs() {
  root.querySelectorAll<HTMLButtonElement>("[data-panel-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      selectPanelTab(button.dataset.panelTab as PanelTab)
    })
    button.addEventListener("keydown", (event) => {
      const current = button.dataset.panelTab as PanelTab
      const next = panelTabForKey(current, event.key)
      if (!next) return
      event.preventDefault()
      selectPanelTab(next, true)
    })
  })
}

function renderManager(message = "") {
  const store = teamStore
  const cards = store?.teams.map((team) => `
    <article class="card team-card${team.id === selectedTeamId ? " selected" : ""}" data-team="${esc(team.id)}">
      <div class="team-top"><strong>${esc(team.name)}</strong>${team.id === activeTeamId ? '<span class="badge">Active</span>' : ""}</div>
      <p class="muted">Lead: ${esc(team.lead.name)} · ${team.roster.length} members · ${team.domains.length} domains</p>
      <div class="actions">
        <button class="primary" data-activate="${esc(team.id)}"${legacyTeamInSession ? " disabled" : ""}>Activate team</button>
        <button data-edit="${esc(team.id)}">Edit</button>
        <button class="danger" data-delete="${esc(team.id)}">Delete</button>
      </div>
    </article>`).join("")
  root.innerHTML = `
    <header class="brand"><img class="brand-icon" src="./logo.svg" alt="" aria-hidden="true"><div><h1>Orchestra</h1><small>Team management</small></div><div class="brand-status"><span class="connection-status" data-state="pending" data-connection-status role="status"><span class="connection-dot" aria-hidden="true"></span><span data-connection-label>Connecting…</span></span><span class="project">⌂ ${esc(projectDirectory?.split(/[\\/]/).filter(Boolean).pop() ?? "No project")}</span></div></header>
    <div class="panel-tabs" role="tablist" aria-label="Team workspace">
      <button type="button" id="tab-team" role="tab" data-panel-tab="team"
        aria-controls="panel-team" aria-selected="true" tabindex="0">Team</button>
      <button type="button" id="tab-tasks" role="tab" data-panel-tab="tasks"
        aria-controls="panel-tasks" aria-selected="false" tabindex="-1">Tasks</button>
    </div>
    <section id="panel-team" role="tabpanel" aria-labelledby="tab-team"
      data-tab-panel="team" tabindex="0">
      ${legacyTeamInSession ? '<p class="legacy-team-alert" role="alert"><strong>Team saved by an earlier version</strong><br>This session has an Orchestra team saved by an earlier version. Open it with that version, or start a new root session to create a team with the current version. The old team is unchanged.</p>' : ""}
      ${store ? `<p class="intro">${projectDirectory ? "Choose a configuration to activate in the current project." : "Open a project to manage configurations."}</p>` : ""}
      <div class="actions">${store ? '<button class="primary" data-new>＋ New team</button>' : ""}<button data-refresh>Refresh</button></div>
      <h2>Saved teams${store ? ` <span class="muted">(${store.teams.length})</span>` : ""}</h2>
      ${teamStoreError ? `<p class="error" role="alert">${esc(teamStoreError)}</p>` :
        store ? cards || '<p class="muted">No saved teams. Create one to get started.</p>' : '<p class="muted">Loading saved teams…</p>'}
       ${agentError ? `<p class="error" role="alert">${esc(agentError)}</p>` : ""}
       <p class="muted" role="status" data-status>${esc(message)}</p>
       <section data-audit aria-live="polite"></section>
       <p class="footnote">Sensitive operations use the native OpenCode permission prompt. This panel shows operation details and a local audit history; it does not approve actions.</p>
       <section data-activation aria-live="polite"></section>
    </section>
    <section id="panel-tasks" role="tabpanel" aria-labelledby="tab-tasks"
      data-tab-panel="tasks" tabindex="0" hidden>
      <p class="visually-hidden" role="status" data-board-status></p>
      <section data-assignments aria-live="off"></section>
    </section>`
  selectPanelTab(activePanelTab)
  bindPanelTabs()
  drawConnectionStatus()
  drawActivationStatus()
  drawAudit()
  drawBoard()
  root.querySelector("[data-new]")?.addEventListener("click", () => renderEditor())
  root.querySelector("[data-refresh]")?.addEventListener("click", () => readManager(true))
  root.querySelectorAll<HTMLElement>(".team-card").forEach((card) => {
    card.addEventListener("click", (event) => {
      if ((event.target as HTMLElement).closest("button")) return
      selectedTeamId = card.dataset.team ?? ""
      renderManager()
    })
  })
  root.querySelectorAll<HTMLButtonElement>("[data-edit]").forEach((item) =>
    item.addEventListener("click", () => renderEditor(item.dataset.edit)))
  root.querySelectorAll<HTMLButtonElement>("[data-delete]").forEach((item) =>
    item.addEventListener("click", async () => {
      const team = store?.teams.find((entry) => entry.id === item.dataset.delete)
      if (!store || !team || !confirm(`Delete “${team.name}” from .team.yml?`)) return
      store.teams = store.teams.filter((entry) => entry.id !== team.id)
      if (selectedTeamId === team.id) selectedTeamId = ""
      if (activeTeamId === team.id) activeTeamId = ""
      try { await writeTeamStore(store); renderManager("Team deleted.") }
      catch (error) { renderManager(error instanceof Error ? error.message : String(error)) }
    }))
  root.querySelectorAll<HTMLButtonElement>("[data-activate]").forEach((item) =>
    item.addEventListener("click", async () => {
      const team = teamStore?.teams.find((entry) => entry.id === item.dataset.activate)
      if (!team) return
      selectedTeamId = team.id
      item.disabled = true
      try {
        const requestId = createActivationRequestId()
        const startedAt = Date.now()
        const request = buildActivationPrompt(validateActivationHandoff({
          requestId, savedTeamId: team.id, teamName: team.name,
          lead: team.lead.agent, roster: team.roster, domains: team.domains,
        }))
        await host.prompt({ text: request, send: true })
        activation = {
          requestId,
          teamId: team.id,
          teamName: team.name,
          lead: team.lead.agent,
          roster: team.roster,
          domains: team.domains,
          startedAt,
          state: "pending",
        }
        renderManager("Request sent to chat.")
        void pollActivation()
      } catch (error) {
        item.disabled = false
        renderManager(error instanceof Error ? error.message : String(error))
      }
    }))
}

function renderEditor(id?: string) {
  const store = teamStore
  if (!store) return renderManager()
  activePanelTab = "team"
  const current = store.teams.find((team) => team.id === id)
  const draft: SavedTeam = current ? structuredClone(current) : {
    id: "", name: "", solo: false, lead: { name: "Team Lead", agent: "" }, roster: [], domains: [],
  }
  let stage = 0
  const draw = () => {
    const stageNames = ["Team Lead", "Members", "Domains", "Review"]
    root.innerHTML = `
      <header class="brand"><img class="brand-icon" src="./logo.svg" alt="" aria-hidden="true"><div><h1>Orchestra</h1><small>Team management</small></div><div class="brand-status"><span class="connection-status" data-state="pending" data-connection-status role="status"><span class="connection-dot" aria-hidden="true"></span><span data-connection-label>Connecting…</span></span><span class="project">⌂ ${esc(projectDirectory?.split(/[\\/]/).filter(Boolean).pop() ?? "No project")}</span></div></header>
      <section class="editor">
      <div class="back"><button data-back>‹ Saved teams</button></div>
      <h1>${current ? "Edit team" : "Create a team"}</h1>
      <p class="muted">Set it up in a few steps. Save it and activate it whenever you need.</p>
      <nav class="wizard">${stageNames.map((name, index) => `<span class="${index === stage ? "current" : index < stage ? "done" : ""}">${index < stage ? "✓" : index + 1} ${name}</span>`).join("<i>›</i>")}</nav>
      <section data-form></section><p class="error" data-status role="status"></p>
      <div class="actions"><button data-cancel>Cancel</button>${stage > 0 ? '<button data-prev>← Back</button>' : ""}<button class="primary" data-next>${stage === 3 ? "Save team" : "Continue →"}</button></div></section>
       <p class="step-note">Step ${stage + 1} of 4 · No sessions will start until you select “Activate team”.</p>`
    drawConnectionStatus()
    root.querySelector("[data-back]")!.addEventListener("click", () => renderManager())
    root.querySelector("[data-cancel]")!.addEventListener("click", () => renderManager())
    root.querySelector("[data-prev]")?.addEventListener("click", () => {
      stage = draft.solo && stage === 3 ? 0 : stage - 1
      draw()
    })
    const form = root.querySelector<HTMLElement>("[data-form]")!
    if (stage === 0) {
      const leadRoles = projectAgents.some((agent) =>
        (agent.mode === "primary" || agent.mode === "all") &&
        agent.id === draft.lead.agent,
      )
      if (!leadRoles && !current) {
        const lead = projectAgents.find((agent) =>
          agent.mode === "primary" || agent.mode === "all",
        )
        draft.lead.agent = lead?.id ?? ""
        draft.lead.name = lead?.name ?? ""
      }
      const leadAgent = projectAgents.find((agent) => agent.id === draft.lead.agent)
      if (!current && leadAgent && !draft.lead.name) draft.lead.name = leadAgent.name
      form.innerHTML = `<h2>Team Lead</h2><p class="muted">Choose who will coordinate the team.</p>
        <label class="field">Team Lead role<select data-lead-role><option value="">Choose a role…</option>${projectAgents.filter((agent) => agent.mode === "primary" || agent.mode === "all").map((agent) => `<option value="${esc(agent.id)}"${agent.id === draft.lead.agent ? " selected" : ""}>${esc(agent.name)}</option>`).join("")}</select></label>
        <label class="field">Team Lead name<input data-lead-name value="${esc(draft.lead.name)}"></label>
        ${leadRoles || projectAgents.some((agent) => agent.mode === "primary" || agent.mode === "all")
          ? "" : '<p class="error">No eligible Team Lead agents found. Add a primary agent file in .opencode/agents/ and refresh.</p>'}
        <label class="row"><input type="checkbox" data-solo${draft.solo ? " checked" : ""}> Solo team</label>`
      form.querySelector<HTMLSelectElement>("[data-lead-role]")!.addEventListener("change", (event) => {
        const agent = projectAgents.find((item) => item.id === (event.currentTarget as HTMLSelectElement).value)
        if (agent) form.querySelector<HTMLInputElement>("[data-lead-name]")!.value = agent.name
      })
    } else if (stage === 1) {
      const rosterRoles = projectAgents.filter((agent) =>
        (agent.mode === "subagent" || agent.mode === "all") &&
        agent.id !== "explore",
      )
      const suggested = suggestedMemberNames(draft.roster)
      form.innerHTML = `<h2>Build the roster</h2><p class="muted">Add members and assign an agent role to each one.</p><div data-members>${draft.roster.map((member, i) => `<div class="member-row"><label class="field">Name<input data-member-name="${i}" data-auto-name="${member.name === suggested[i]}" maxlength="80" value="${esc(member.name)}" placeholder="e.g. API Engineer"></label><label class="field">Role<select data-member-agent="${i}" data-previous-agent="${esc(member.agent)}"><option value="">Choose a role…</option>${agentOptions("roster", member.agent)}</select></label><button class="member-remove" data-remove="${i}" aria-label="Remove member">−</button></div>`).join("")}</div>${rosterRoles.length ? "" : '<p class="error">No eligible member agents found. Add a subagent file in .opencode/agents/ and refresh.</p>'}<button data-add${rosterRoles.length ? "" : " disabled"}>＋ Add member</button>`
      form.querySelectorAll<HTMLInputElement>("[data-member-name]").forEach((input) =>
        input.addEventListener("input", () => { input.dataset.autoName = "false" }))
      form.querySelectorAll<HTMLSelectElement>("[data-member-agent]").forEach((select) =>
        select.addEventListener("change", () => {
          const oldRoster = [...form.querySelectorAll<HTMLSelectElement>("[data-member-agent]")].map((item, i) => ({
            name: form.querySelector<HTMLInputElement>(`[data-member-name="${i}"]`)!.value,
            agent: item.dataset.previousAgent ?? item.value,
          }))
          const nextRoster = [...form.querySelectorAll<HTMLSelectElement>("[data-member-agent]")].map((item, i) => ({
            name: form.querySelector<HTMLInputElement>(`[data-member-name="${i}"]`)!.value,
            agent: item.value,
          }))
          const oldSuggestions = suggestedMemberNames(oldRoster)
          const nextSuggestions = suggestedMemberNames(nextRoster)
          const changedIndex = Number(select.dataset.memberAgent)
          nextRoster.forEach((_, i) => {
            const input = form.querySelector<HTMLInputElement>(`[data-member-name="${i}"]`)!
            if (i === changedIndex || input.dataset.autoName === "true" ||
              input.value === oldSuggestions[i]) {
              input.value = nextSuggestions[i]
              input.dataset.autoName = "true"
            }
          })
          select.dataset.previousAgent = select.value
        }))
      form.querySelector("[data-add]")!.addEventListener("click", () => {
        const previous = [...form.querySelectorAll<HTMLInputElement>("[data-member-name]")].map((name) => ({
          name: name.value,
          agent: form.querySelector<HTMLSelectElement>(`[data-member-agent="${name.dataset.memberName}"]`)?.value ?? "",
        }))
        const autoNames = [...form.querySelectorAll<HTMLInputElement>("[data-member-name]")]
          .map((name) => name.dataset.autoName === "true")
        draft.roster = [...previous, { name: "", agent: rosterRoles[0]?.id ?? "" }]
        const names = suggestedMemberNames(draft.roster)
        draft.roster.forEach((member, i) => {
          if (i === draft.roster.length - 1 || autoNames[i]) member.name = names[i]
        })
        draw()
      })
      form.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((remove) =>
        remove.addEventListener("click", () => {
          const entries = [...form.querySelectorAll<HTMLInputElement>("[data-member-name]")].map((name) => ({
            member: {
              name: name.value,
              agent: form.querySelector<HTMLSelectElement>(`[data-member-agent="${name.dataset.memberName}"]`)!.value,
            },
            autoName: name.dataset.autoName === "true",
          })).filter((_, i) => i !== Number(remove.dataset.remove))
          const suggestions = suggestedMemberNames(entries.map(({ member }) => member))
          draft.roster = entries.map(({ member, autoName }, i) => ({
            ...member,
            name: autoName ? suggestions[i] : member.name,
          }))
          draw()
        }))
    } else if (stage === 2) {
      const members = draft.roster.map((member) => member.name)
      form.innerHTML = `<h2>Define domains</h2><p class="muted">Optional. Each member can belong to only one domain.</p><div data-domains>${draft.domains.map((domain, i) => `<div class="card"><div class="row domain-heading"><label class="field">Domain name<input data-domain-name="${i}" value="${esc(domain.name)}" placeholder="e.g. API"></label><button class="domain-remove" data-domain-remove="${i}" aria-label="Remove domain">−</button></div><div class="choices">${members.map((member) => `<label class="row"><input type="checkbox" data-domain-member="${i}" value="${esc(member)}"${domain.members.includes(member) ? " checked" : ""}>${esc(member)}</label>`).join("")}</div><label class="field">Domain Lead<select data-domain-lead="${i}"><option value="">Choose a member…</option>${domain.members.map((member) => `<option value="${esc(member)}"${domain.lead === member ? " selected" : ""}>${esc(member)}</option>`).join("")}</select></label></div>`).join("")}</div><button data-domain-add>＋ Add domain</button>`
      form.querySelectorAll<HTMLInputElement>("[data-domain-name]").forEach((input) =>
        input.addEventListener("input", () => {
          draft.domains[Number(input.dataset.domainName)].name = input.value
        }))
      form.querySelectorAll<HTMLInputElement>("[data-domain-member]").forEach((checkbox) =>
        checkbox.addEventListener("change", () => {
          const index = Number(checkbox.dataset.domainMember)
          const name = checkbox.value
          if (checkbox.checked && draft.domains.some((domain, i) =>
            i !== index && domain.members.includes(name),
          )) {
            checkbox.checked = false
            showError("Each member can belong to only one domain.")
            return
          }
          const domain = draft.domains[index]
          domain.members = checkbox.checked
            ? [...domain.members, name]
            : domain.members.filter((member) => member !== name)
          if (!domain.members.includes(domain.lead)) domain.lead = ""
          draw()
        }))
      form.querySelectorAll<HTMLSelectElement>("[data-domain-lead]").forEach((select) =>
        select.addEventListener("change", () => {
          draft.domains[Number(select.dataset.domainLead)].lead = select.value
        }))
      form.querySelector("[data-domain-add]")!.addEventListener("click", () => { draft.domains.push({ name: "", lead: "", members: [] }); draw() })
      form.querySelectorAll<HTMLButtonElement>("[data-domain-remove]").forEach((remove) => remove.addEventListener("click", () => { draft.domains.splice(Number(remove.dataset.domainRemove), 1); draw() }))
    } else {
      if (!draft.name) draft.name = `${draft.lead.name || "Orchestra"} Team`
      const assigned = new Set(draft.domains.flatMap((domain) => domain.members))
      const usedAcronyms = new Set<string>()
      const leadAcronym = nextAcronym("Team Lead", usedAcronyms)
      const memberAcronyms = new Map<string, string>()
      draft.roster.forEach((member) =>
        memberAcronyms.set(member.name, nextAcronym(member.name, usedAcronyms)))
       form.innerHTML = `<h2>Review the team</h2><label class="field">Team name<input data-name maxlength="80" value="${esc(draft.name)}" placeholder="e.g. Product Platform"></label><div class="card"><strong>${esc(draft.name)}</strong><p>Team hierarchy</p><ul><li>${esc(leadAcronym)} · ${esc(draft.lead.name)} <span class="muted">(${esc(draft.lead.agent)})</span><ul>${draft.domains.map((domain) => `<li>${esc(domain.name)} — Lead: ${esc(memberAcronyms.get(domain.lead) ?? "")} · ${esc(domain.lead)}<ul>${domain.members.filter((member) => member !== domain.lead).map((member) => `<li>${esc(memberAcronyms.get(member) ?? "")} · ${esc(member)}</li>`).join("")}</ul></li>`).join("")}${draft.roster.filter((member) => !assigned.has(member.name)).map((member) => `<li>${esc(memberAcronyms.get(member.name) ?? "")} · ${esc(member.name)} <span class="muted">(${esc(member.agent)})</span></li>`).join("")}</ul></li></ul></div><p class="muted">The configuration will be saved to .team.yml. No sessions start until you select “Activate team”.</p>`
      form.querySelector<HTMLInputElement>("[data-name]")!.addEventListener("input", (event) => {
        draft.name = (event.currentTarget as HTMLInputElement).value
        const heading = form.querySelector("strong")
        if (heading) heading.textContent = draft.name || "New team"
      })
    }
    root.querySelector("[data-next]")!.addEventListener("click", async () => {
      const status = root.querySelector<HTMLElement>("[data-status]")!
      if (stage === 0) {
        draft.lead.name = root.querySelector<HTMLInputElement>("[data-lead-name]")!.value.trim()
        draft.lead.agent = root.querySelector<HTMLSelectElement>("[data-lead-role]")!.value
        draft.solo = root.querySelector<HTMLInputElement>("[data-solo]")!.checked
        if (draft.solo) { draft.roster = []; draft.domains = [] }
        if (!draft.lead.name || !draft.lead.agent) { status.textContent = "Enter a name and select a valid role for the Team Lead."; return }
        if (draft.solo) { stage = 3; draw(); return }
      }
      if (stage === 1) {
        if (draft.solo) { stage++; draw(); return }
        draft.roster = [...form.querySelectorAll<HTMLElement>("[data-member-name]")].map((name) => ({
          name: (name as HTMLInputElement).value.trim(),
          agent: (form.querySelector<HTMLSelectElement>(`[data-member-agent="${name.dataset.memberName}"]`)?.value ?? "").trim(),
        }))
        if (draft.roster.some((member) => !member.name || !member.agent)) { status.textContent = "Enter a name and role for every member."; return }
        if (!draft.roster.length) { status.textContent = "Add at least one member or select Solo team."; return }
        if (new Set(draft.roster.map((member) => member.name.toLocaleLowerCase())).size !== draft.roster.length) {
          status.textContent = "Member names must be unique."
          return
        }
      }
      if (stage === 2) {
        draft.domains = draft.domains.map((domain) => ({
          ...domain, name: domain.name.trim(), lead: domain.lead.trim(),
        }))
        if (draft.domains.some((domain) => !domain.name || !domain.lead || !domain.members.length)) { status.textContent = "Complete each domain or remove empty domains."; return }
        const rosterNames = new Set(draft.roster.map((member) => member.name.toLocaleLowerCase()))
        const assigned = new Set<string>()
        for (const domain of draft.domains) {
          const normalizedMembers = domain.members.map((member) => member.toLocaleLowerCase())
          if (!rosterNames.has(domain.lead.toLocaleLowerCase()) ||
            !normalizedMembers.includes(domain.lead.toLocaleLowerCase()) ||
            normalizedMembers.some((member) => !rosterNames.has(member)) ||
            new Set(normalizedMembers).size !== normalizedMembers.length ||
            normalizedMembers.some((member) => assigned.has(member))) {
            status.textContent = `Check the members and lead for the “${domain.name}” domain.`
            return
          }
          normalizedMembers.forEach((member) => assigned.add(member))
        }
      }
      if (stage === 3) {
        draft.name = root.querySelector<HTMLInputElement>("[data-name]")!.value.trim()
        if (!draft.name) { status.textContent = "Enter a team name."; return }
      }
      if (stage < 3) { stage++; draw(); return }
      draft.id = current?.id ?? slug(draft.name)
      if (!draft.id) { status.textContent = "The team name must contain at least one letter or number."; return }
      if (store.teams.some((team) => team.id === draft.id && team.id !== current?.id)) { status.textContent = "A team with this name already exists."; return }
      const wasEditing = !!current
      if (current) store.teams = store.teams.map((team) => team.id === current.id ? draft : team)
      else store.teams.push(draft)
      try {
        await writeTeamStore(store)
        selectedTeamId = draft.id
        if (wasEditing && activeTeamId === draft.id) activeTeamId = ""
        renderManager(wasEditing ? "Changes saved." : "Team created and saved.")
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : String(error)
      }
    })
  }
  draw()
}

function renderLead(config: Config, agents: { lead: Agent[] }) {
  if (!agents.lead.length) throw new Error("No eligible Team Lead roles were provided.")
  const options = agents.lead.map((agent) =>
    `<option value="${esc(agent.id)}"${agent.id === config.lead ? " selected" : ""}>${esc(agent.name)}</option>`,
  ).join("")
  root.innerHTML = `
    <h1>Set up an Orchestra team</h1>
    <p>Choose the Team Lead and whether this is a solo team.</p>
    <label class="field">Team Lead
      <select data-lead><option value="">Choose a role</option>${options}</select>
    </label>
    <label class="row"><input type="checkbox" data-solo${config.solo ? " checked" : ""}> Solo team</label>
    <p class="error" data-status role="status"></p>
    <div class="actions">${button("Continue", true)}</div>`
  root.querySelector("button")!.addEventListener("click", (event) => {
    const submit = event.currentTarget as HTMLButtonElement
    const lead = root.querySelector<HTMLSelectElement>("[data-lead]")!.value
    if (!lead) return showError("Choose a Team Lead role.")
    void answer({
      action: "team-setup",
      config: { ...config, lead, solo: root.querySelector<HTMLInputElement>("[data-solo]")!.checked },
    }, submit)
  })
}

function renderRoster(config: Config, agents: { roster: Agent[] }) {
  if (!agents.roster.length) {
    throw new Error("No eligible roster roles were provided. Retry with agents.roster.")
  }
  const roster = config.roster ?? []
  root.innerHTML = `
    <h1>Build the roster</h1>
    <p>Add one or more agents and choose a role for each.</p>
    <div data-rows></div>
    <p class="error" data-status role="status"></p>
    <div class="actions">${button("Add agent")}${button("Continue", true)}</div>`
  const rows = root.querySelector<HTMLElement>("[data-rows]")!
  const draw = () => {
    rows.innerHTML = roster.map((member, index) => `
      <section class="card row">
        <label class="field">Name
          <input data-name="${index}" maxlength="80" value="${esc(member.name)}">
        </label>
        <label class="field">Role
          <select data-role="${index}">${agents.roster.map((agent) =>
            `<option value="${esc(agent.id)}"${member.agent === agent.id ? " selected" : ""}>${esc(agent.name)}</option>`,
          ).join("")}</select>
        </label>
        <button type="button" data-remove="${index}" aria-label="Remove agent">−</button>
      </section>`).join("")
    rows.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((remove) =>
      remove.addEventListener("click", () => {
        roster.splice(Number(remove.dataset.remove), 1)
        draw()
      }),
    )
  }
  draw()
  root.querySelector(".actions button")!.addEventListener("click", () => {
    roster.push({ name: "", agent: agents.roster[0].id })
    draw()
  })
  root.querySelector<HTMLButtonElement>(".actions button.primary")!.addEventListener("click", (event) => {
    const submit = event.currentTarget as HTMLButtonElement
    const next = roster.map((member, index) => ({
      name: root.querySelector<HTMLInputElement>(`[data-name="${index}"]`)!.value.trim(),
      agent: root.querySelector<HTMLSelectElement>(`[data-role="${index}"]`)!.value,
    }))
    if (next.some((member) => !member.name || !member.agent)) {
      return showError("Give every agent a name and role.")
    }
    if (new Set(next.map((member) => member.name.toLocaleLowerCase())).size !== next.length) {
      return showError("Agent names must be unique.")
    }
    void answer({ action: "team-setup", config: { ...config, roster: next } }, submit)
  })
}

function renderDomains(config: Config) {
  const roster = config.roster ?? []
  if (!roster.length) throw new Error("A non-empty roster is required for domains.")
  const domains = structuredClone(config.domains ?? [])
  root.innerHTML = `
    <h1>Define domains</h1>
    <p>Domains are optional. Each roster member can belong to at most one domain.</p>
    <div data-rows></div>
    <p class="error" data-status role="status"></p>
    <div class="actions">${button("Add domain")}${button("Continue", true)}</div>`
  const rows = root.querySelector<HTMLElement>("[data-rows]")!
  const draw = () => {
    rows.innerHTML = domains.map((domain, index) => `
      <section class="card">
        <div class="row">
          <label class="field">Domain name
            <input data-name="${index}" value="${esc(domain.name)}">
          </label>
          <button type="button" data-remove="${index}" aria-label="Remove domain">−</button>
        </div>
        <div class="choices">${roster.map((member) => `
          <label class="row">
            <input type="checkbox" data-member="${index}" value="${esc(member.name)}"${domain.members.includes(member.name) ? " checked" : ""}>
            ${esc(member.name)}
          </label>`).join("")}</div>
        <label class="field">Domain Lead
          <select data-lead="${index}">
            <option value="">Choose a member</option>
            ${domain.members.map((name) => `<option${domain.lead === name ? " selected" : ""}>${esc(name)}</option>`).join("")}
          </select>
        </label>
      </section>`).join("")
    rows.querySelectorAll<HTMLButtonElement>("[data-remove]").forEach((remove) =>
      remove.addEventListener("click", () => {
        domains.splice(Number(remove.dataset.remove), 1)
        draw()
      }),
    )
    rows.querySelectorAll<HTMLInputElement>("[data-name]").forEach((input) =>
      input.addEventListener("input", () => {
        roster[Number(input.dataset.name)].name = input.value
      }),
    )
    rows.querySelectorAll<HTMLSelectElement>("[data-role]").forEach((select) =>
      select.addEventListener("change", () => {
        roster[Number(select.dataset.role)].agent = select.value
      }),
    )
    rows.querySelectorAll<HTMLInputElement>("[data-member]").forEach((checkbox) =>
      checkbox.addEventListener("change", () => {
        const index = Number(checkbox.dataset.member)
        const selected = [...rows.querySelectorAll<HTMLInputElement>(`[data-member="${index}"]:checked`)]
          .map((item) => item.value)
        const otherMembers = new Set(domains.flatMap((domain, i) => i === index ? [] : domain.members))
        if (selected.some((name) => otherMembers.has(name))) {
          checkbox.checked = false
          showError("A member can belong to only one domain.")
          return
        }
        domains[index].members = selected
        if (!selected.includes(domains[index].lead)) domains[index].lead = ""
        draw()
      }),
    )
    rows.querySelectorAll<HTMLInputElement>("[data-name]").forEach((input) =>
      input.addEventListener("input", () => {
        domains[Number(input.dataset.name)].name = input.value
      }),
    )
    rows.querySelectorAll<HTMLSelectElement>("[data-lead]").forEach((select) =>
      select.addEventListener("change", () => {
        domains[Number(select.dataset.lead)].lead = select.value
      }),
    )
  }
  draw()
  root.querySelector(".actions button")!.addEventListener("click", () => {
    domains.push({ name: "", lead: "", members: [] })
    draw()
  })
  root.querySelector<HTMLButtonElement>(".actions button.primary")!.addEventListener("click", (event) => {
    const submit = event.currentTarget as HTMLButtonElement
    const next = domains.map((domain, index) => ({
      name: root.querySelector<HTMLInputElement>(`[data-name="${index}"]`)!.value.trim(),
      lead: root.querySelector<HTMLSelectElement>(`[data-lead="${index}"]`)!.value,
      members: [...root.querySelectorAll<HTMLInputElement>(`[data-member="${index}"]:checked`)]
        .map((item) => item.value),
    }))
    if (next.some((domain) => !domain.name || !domain.members.length || !domain.lead)) {
      return showError("Each domain needs a name, members, and a lead.")
    }
    void answer({ action: "team-setup", config: { ...config, domains: next } }, submit)
  })
}

function renderReview(config: Config, preview: Preview) {
  if (!preview.members?.length) throw new Error("A validated Team preview is required.")
  const guide = config.teamGuideExists
    ? `<label class="field">TEAM.md
        <select data-guide>
          <option value="">Choose how to update the file</option>
          <option value="append"${config.teamGuideMode === "append" ? " selected" : ""}>Append Orchestra rules</option>
          <option value="overwrite"${config.teamGuideMode === "overwrite" ? " selected" : ""}>Overwrite</option>
        </select>
      </label>`
    : ""
  root.innerHTML = `
    <h1>Review and approve</h1>
    <p>Check the exact roster and hierarchy before the plugin creates sessions.</p>
    <section class="card"><strong>Team</strong><ul>${preview.members.map((member) =>
      `<li><strong>${esc(member.acronym)} · ${esc(member.name)}</strong> — ${esc(member.role)}; parent: ${esc(member.parent ?? "none")}</li>`,
    ).join("")}</ul></section>
    <section class="card"><strong>Domains</strong>${preview.domains.length
      ? `<ul>${preview.domains.map((domain) =>
        `<li>${esc(domain.name)} — lead: ${esc(domain.lead)}; members: ${domain.members.map(esc).join(", ")}</li>`,
      ).join("")}</ul>`
      : '<p class="muted">No domains</p>'}</section>
    ${guide}
    <p class="error" data-status role="status"></p>
    <div class="actions">${button("Cancel")}${button("Approve team", true)}</div>`
  const buttons = root.querySelectorAll<HTMLButtonElement>("button")
  buttons[0].addEventListener("click", (event) => {
    void answer({ action: "team-setup", approved: false }, event.currentTarget as HTMLButtonElement)
  })
  buttons[1].addEventListener("click", (event) => {
    const submit = event.currentTarget as HTMLButtonElement
    const teamGuideMode = config.teamGuideExists
      ? root.querySelector<HTMLSelectElement>("[data-guide]")!.value
      : undefined
    if (config.teamGuideExists && !teamGuideMode) {
      return showError("Choose how to update TEAM.md.")
    }
    void answer({
      action: "team-setup",
      config: { ...config, teamGuideMode },
      preview,
    }, submit)
  })
}

host.onReady(async (context) => {
  applyHostReady(context, document.documentElement)
  const sessionId = context.session?.id ?? null
  if (initialized && context.directory === readyDirectory &&
    sessionId === readySessionId) return
  contextGeneration++
  if (initialized) {
    pollGeneration++
    stopBoardPolling()
    activeTeamId = ""
    selectedTeamId = ""
    activation = null
    sessionTeamActive = false
    legacyTeamInSession = false
    teamClosed = false
    projectAgents = builtIns
    agentError = ""
    resetBoard()
  }
  initialized = true
  readyDirectory = context.directory
  readySessionId = sessionId
  projectDirectory = context.directory
  await readManager(false)
})

host.onBlock((block) => {
  if (block.name !== "TeamSetup" || block.answered) return
  try {
    const config = parse<Config>(block.args.config, {})
    const agents = parseAgents(block.args.agents, block.args.stage)
    const preview = parse<Preview>(block.args.preview, { members: [], domains: [] })
    switch (block.args.stage) {
      case "lead":
        renderLead(config, agents)
        break
      case "roster":
        renderRoster(config, agents)
        break
      case "domains":
        renderDomains(config)
        break
      case "review":
        renderReview(config, preview)
        break
      default:
        throw new Error("Unknown Team setup stage.")
    }
  } catch (error) {
    root.innerHTML = `<h1>Team setup unavailable</h1><p class="error">${esc(error instanceof Error ? error.message : error)}</p>`
  }
})
