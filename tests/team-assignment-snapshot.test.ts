import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import {
  teamStorageKey,
  type Board,
  type TeamDocument,
} from "../src/core"
import { createActivationServer } from "../src/index"
import { createTeamRunTestStore } from "./team-run-test-store"

const rootSession = "session-main"
const dataDirectory = await realpath(
  await mkdtemp(join(homedir(), "orchestra-board-bridge-")),
)
const auditKey = `orchestra:audit:v1:${rootSession}`

function board(): Board {
  const createdAt = "2026-11-27T09:00:00.000Z"
  return {
    schemaVersion: 1,
    revision: 1,
    tasks: [
      {
        id: "TASK-000001",
        runId: "run-1",
        title: "Write the schema",
        description: "Describe the task board records.",
        status: "todo",
        creatorMemberId: "member-lead",
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "TASK-000002",
        runId: "run-1",
        title: "Implement the tools",
        description: "Wire the authorized task tools.",
        status: "doing",
        assigneeMemberId: "member-B",
        creatorMemberId: "member-lead",
        createdAt,
        updatedAt: createdAt,
      },
    ],
    dependencies: [
      { taskId: "TASK-000002", blockedByTaskId: "TASK-000001" },
    ],
    executions: [
      {
        id: "EXEC-000001",
        runId: "run-1",
        taskId: "TASK-000002",
        memberId: "member-B",
        transportId: "asg-B",
        status: "pending_ack",
        createdAt,
      },
    ],
    events: [],
  }
}

function teamDocument(options: { board?: unknown } = {}): TeamDocument {
  const createdAt = "2026-11-27T09:00:00.000Z"
  return {
    teamRun: {
      id: "run-1",
      leadMemberId: "member-lead",
      createdAt,
      originalAgent: "build",
    },
    teamMembers: [
      {
        id: "member-lead",
        runId: "run-1",
        name: "Team Lead",
        acronym: "TL",
        role: "lead",
        session: { id: rootSession, status: "started", updatedAt: createdAt },
      },
      {
        id: "member-A",
        runId: "run-1",
        name: "Developer A",
        acronym: "A",
        role: "developer",
        session: {
          id: "session-A",
          parentSessionId: rootSession,
          status: "started",
          updatedAt: createdAt,
        },
        assignment: {
          id: "asg-A",
          assignedByMemberId: "member-lead",
          task: "Legacy work",
          status: "started",
          createdAt,
          updatedAt: createdAt,
        },
      },
      {
        id: "member-B",
        runId: "run-1",
        name: "Developer B",
        acronym: "B",
        role: "developer",
        session: {
          id: "session-B",
          parentSessionId: rootSession,
          status: "started",
          updatedAt: createdAt,
        },
        assignment: {
          id: "asg-B",
          assignedByMemberId: "member-lead",
          task: "Implement the tools",
          status: "pending_ack",
          createdAt,
          updatedAt: createdAt,
          taskId: "TASK-000002",
          executionId: "EXEC-000001",
        },
      },
    ],
    domains: [],
    board: "board" in options ? options.board : board(),
  }
}

const sessions = new Map<string, {
  info: { id: string; parentID?: string }
  fails?: boolean
  hang?: boolean
}>()
sessions.set(rootSession, { info: { id: rootSession } })
sessions.set("session-A", { info: { id: "session-A", parentID: rootSession } })
sessions.set("session-B", { info: { id: "session-B", parentID: rootSession } })
sessions.set("session-other", { info: { id: "session-other" } })
sessions.set("session-hang", { info: { id: "session-hang" }, hang: true })

const sessionReads: string[] = []
const session = {
  async get({ sessionID }: { sessionID: string }) {
    sessionReads.push(sessionID)
    const entry = sessions.get(sessionID)
    if (!entry || entry.fails) throw new Error("Session is unavailable")
    if (entry.hang) return new Promise<never>(() => {})
    return entry.info
  },
} as Parameters<typeof createActivationServer>[1]

const storageReads: string[] = []
const store = new Map<string, unknown>([
  [teamStorageKey(rootSession), teamDocument()],
  [teamStorageKey("session-bad"), teamDocument({ board: { schemaVersion: 2 } })],
  [teamStorageKey("session-broken"), teamDocument({ board: { schemaVersion: 1 } })],
  [auditKey, [{
    at: 1,
    operation: "activate_team",
    decision: "allowed",
    resources: ["team-run:run-1"],
    sessionID: rootSession,
    rootSessionID: rootSession,
  }]],
])
const storage = {
  async get(key: string) {
    storageReads.push(key)
    return store.get(key)
  },
  async set(key: string, value: unknown) {
    store.set(key, value)
  },
  async remove(key: string) {
    store.delete(key)
  },
}
const teamRunStore = createTeamRunTestStore(store)
const agents = {
  async list() {
    return {
      data: [{
        id: "developer",
        name: "Developer",
        mode: "subagent" as const,
        color: "#aabbcc",
      }],
    }
  },
}

let stop: () => Promise<void>
let endpoint = ""
let token = ""

beforeAll(async () => {
  process.env.ORCHESTRA_DATA_DIRECTORY = dataDirectory
  stop = await createActivationServer(storage, session, teamRunStore, agents)
  const discovery = JSON.parse(
    await readFile(join(dataDirectory, "activation-service.json"), "utf8"),
  ) as { url: string; token: string }
  endpoint = discovery.url
  token = discovery.token
})

afterAll(async () => {
  await stop()
  teamRunStore.close()
  delete process.env.ORCHESTRA_DATA_DIRECTORY
  await rm(dataDirectory, { recursive: true, force: true })
})

function request(path: string, authorization = `Bearer ${token}`) {
  return fetch(`${endpoint}${path}`, {
    headers: authorization ? { authorization } : {},
  })
}

describe("task board bridge", () => {
  test("requires the bridge bearer token", async () => {
    for (const authorization of ["", "Bearer wrong-token", token]) {
      for (const route of ["team", "board"]) {
        const response = await request(
          `/v1/sessions/${rootSession}/${route}`,
          authorization,
        )
        expect({ authorization, route, status: response.status })
          .toEqual({ authorization, route, status: 401 })
      }
    }
  })

  test("keeps the /team contract byte-compatible", async () => {
    const response = await request(`/v1/sessions/${rootSession}/team`)
    expect(response.status).toBe(200)
    const body = await response.json() as Record<string, unknown>
    expect(Object.keys(body).sort()).toEqual([
      "active", "domains", "lead", "roster",
    ])
    expect(body).not.toHaveProperty("members")
    expect(body).not.toHaveProperty("schemaVersion")
  })

  test("serves the board without reading any member session", async () => {
    sessionReads.length = 0
    const response = await request(`/v1/sessions/${rootSession}/board`)
    expect(response.status).toBe(200)
    expect(sessionReads).toEqual([rootSession])
    const body = await response.json() as {
      active: boolean
      schemaVersion: number
      tasksTruncated: boolean
      members: Array<{
        acronym: string
        liveStatus: string
        assignment: null | { task: string }
      }>
      tasks: Array<{
        id: string
        status: string
        blocked: boolean
        dependsOn: string[]
        assignee: null | { acronym: string; color?: string }
      }>
    }
    expect(body.active).toBe(true)
    expect(body.schemaVersion).toBe(1)
    expect(body.tasksTruncated).toBe(false)
    expect(body.members.every((member) => member.liveStatus === "unknown")).toBe(true)
    expect(body.tasks.map((task) => task.id)).toEqual(["TASK-000001", "TASK-000002"])
    expect(body.tasks[1]).toMatchObject({
      status: "doing",
      blocked: true,
      dependsOn: ["TASK-000001"],
      assignee: { acronym: "B", color: "#aabbcc" },
    })
  })

  test("keeps task-linked and legacy assignments distinct", async () => {
    const response = await request(`/v1/sessions/${rootSession}/board`)
    const body = await response.json() as {
      members: Array<{
        acronym: string
        assignment: null | { task: string; status: string; taskId?: string }
      }>
    }
    const a = body.members.find((member) => member.acronym === "A")!
    const b = body.members.find((member) => member.acronym === "B")!
    expect(a.assignment).toMatchObject({ task: "Legacy work", status: "started" })
    expect(a.assignment).not.toHaveProperty("taskId")
    expect(b.assignment).toMatchObject({
      task: "Implement the tools",
      status: "pending_ack",
      taskId: "TASK-000002",
    })
  })

  test("scopes a child session to its team without member fan-out", async () => {
    sessionReads.length = 0
    const response = await request(`/v1/sessions/session-A/board`)
    expect(response.status).toBe(200)
    expect(sessionReads).toEqual(["session-A", rootSession])
    expect((await response.json() as { active: boolean }).active).toBe(true)
  })

  test("scopes an unrelated session to no active team", async () => {
    sessionReads.length = 0
    const team = await request(`/v1/sessions/session-other/team`)
    expect(team.status).toBe(200)
    expect(await team.json()).toEqual({ active: false })

    const boardResponse = await request(`/v1/sessions/session-other/board`)
    expect(boardResponse.status).toBe(200)
    expect(await boardResponse.json()).toEqual({ active: false })
    expect(sessionReads).toEqual(["session-other", "session-other"])
  })

  test("fails closed when the requested session cannot be read", async () => {
    const team = await request(`/v1/sessions/session-missing/team`)
    expect(team.status).toBe(503)
    expect(await team.json()).toEqual({ error: "session_status_unavailable" })

    const boardResponse = await request(`/v1/sessions/session-missing/board`)
    expect(boardResponse.status).toBe(503)
    expect(await boardResponse.json()).toEqual({ error: "board_unavailable" })
  })

  test("returns 503 for an unsupported or malformed board", async () => {
    for (const sessionID of ["session-bad", "session-broken"]) {
      const boardResponse = await request(`/v1/sessions/${sessionID}/board`)
      expect({ sessionID, status: boardResponse.status })
        .toEqual({ sessionID, status: 503 })
      expect(await boardResponse.json()).toEqual({ error: "board_unavailable" })
      const detail = await request(`/v1/sessions/${sessionID}/tasks/TASK-000001`)
      expect({ sessionID, status: detail.status })
        .toEqual({ sessionID, status: 503 })
    }
  })

  test("reads one task detail with top-level description", async () => {
    const response = await request(
      `/v1/sessions/${rootSession}/tasks/TASK-000002`,
    )
    expect(response.status).toBe(200)
    const body = await response.json() as {
      schemaVersion: number
      task: { id: string; description?: string }
      description: string
      execution: { id: string; status: string } | null
      dependencies: Array<{ id: string; status: string }>
      report: unknown
    }
    expect(body.schemaVersion).toBe(1)
    expect(body.task.id).toBe("TASK-000002")
    expect(body.task.description).toBeUndefined()
    expect(body.description).toBe("Wire the authorized task tools.")
    expect(body.execution).toEqual({ id: "EXEC-000001", status: "pending_ack" })
    expect(body.dependencies).toEqual([
      { id: "TASK-000001", title: "Write the schema", status: "todo" },
    ])
    expect(body.report).toBeNull()
  })

  test("returns 404 for an unknown task and no team", async () => {
    const unknown = await request(
      `/v1/sessions/${rootSession}/tasks/TASK-999999`,
    )
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toEqual({ error: "task_not_found" })

    const noTeam = await request(
      `/v1/sessions/session-other/tasks/TASK-000001`,
    )
    expect(noTeam.status).toBe(404)
    expect(await noTeam.json()).toEqual({ error: "no_active_team" })
  })

  test("scopes /audit to the active team and never another run", async () => {
    const inTeam = await request(`/v1/sessions/session-A/audit`)
    expect(inTeam.status).toBe(200)
    const events = (await inTeam.json() as { events: Array<{ rootSessionID: string }> })
      .events
    expect(events).toHaveLength(1)
    expect(events[0].rootSessionID).toBe(rootSession)

    storageReads.length = 0
    const noTeam = await request(`/v1/sessions/session-other/audit`)
    expect(noTeam.status).toBe(200)
    expect(await noTeam.json()).toEqual({ events: [] })
    expect(storageReads).not.toContain(auditKey)
  })

  test("rejects encoded or unsafe session segments before any session read", async () => {
    for (const segment of ["%2E%2E", "a%2Fb", "..%2Fetc", "%00", ".", "session%2Dmain"]) {
      for (const route of ["team", "board", "audit"]) {
        sessionReads.length = 0
        const response = await request(`/v1/sessions/${segment}/${route}`)
        // URL normalization may drop a dot segment before routing; either way
        // the request is rejected without a host read.
        expect([400, 404]).toContain(response.status)
        expect({ segment, route, reads: sessionReads })
          .toEqual({ segment, route, reads: [] })
      }
    }
  })

  test("answers 503 instead of hanging when a host read exceeds the deadline", async () => {
    const started = Date.now()
    const response = await request(`/v1/sessions/session-hang/team`)
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ error: "session_status_unavailable" })
    expect(Date.now() - started).toBeLessThan(2_500)
  })
})
