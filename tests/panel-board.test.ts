import { expect, test } from "bun:test"
import {
  activeTeamView, applyBoardFailure, applyBoardResponse, boardSignature,
  legacyAssignments, parseBoardResponse, parseTaskDetail, pollDelay,
  shouldApplyBoardRead,
  type BoardState,
} from "../panel/board"

const member = {
  acronym: "A",
  name: "Developer A",
  role: "developer",
  liveStatus: "busy",
  assignment: {
    task: "Implement the change",
    status: "started",
    updatedAt: "2026-11-13T09:02:00.000Z",
  },
}

const task = {
  id: "TASK-a81f2c",
  title: "Define the event schema",
  status: "doing",
  assignee: { acronym: "WA", name: "Workflow Architect" },
  blocked: false,
  dependsOn: ["TASK-93bd10"],
  createdAt: "2026-11-12T09:00:00.000Z",
  updatedAt: "2026-11-13T09:02:00.000Z",
}

function board(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    active: true,
    schemaVersion: 1,
    run: "run-1",
    members: [member],
    tasks: [task],
    truncated: false,
    tasksTruncated: false,
    ...overrides,
  })
}

test("parses the board with tasks, legacy members and flags", () => {
  const parsed = parseBoardResponse(board({
    tasks: [
      {
        ...task,
        executionStatus: "started",
        startedAt: "2026-11-13T09:01:00.000Z",
      },
      { ...task, id: "TASK-4d2e91", status: "todo", blocked: true },
      { ...task, id: "TASK-7c30a4", status: "cancelled" },
    ],
    tasksTruncated: true,
  }))
  expect(parsed.active).toBe(true)
  if (!parsed.active) return
  expect(parsed.run).toBe("run-1")
  expect(parsed.tasks.map((item) => item.status))
    .toEqual(["doing", "todo", "cancelled"])
  expect(parsed.tasks[1].blocked).toBe(true)
  expect(parsed.tasks[0].dependsOn).toEqual(["TASK-93bd10"])
  expect(parsed.tasks[0].createdAt).toBe("2026-11-12T09:00:00.000Z")
  expect(parsed.tasks[0].executionStatus).toBe("started")
  expect(parsed.tasks[0].startedAt).toBe("2026-11-13T09:01:00.000Z")
  expect(parsed.members).toEqual([member])
  expect(parsed.tasksTruncated).toBe(true)
})

test("accepts supported assignee colors and drops unsafe color strings", () => {
  const color = parseBoardResponse(board({
    tasks: [{
      ...task,
      assignee: { ...task.assignee, color: "#AABBCC" },
    }],
  }))
  if (!color.active) throw new Error("expected an active board")
  expect(color.tasks[0].assignee?.color).toBe("#AABBCC")

  const unsafe = parseBoardResponse(board({
    tasks: [{
      ...task,
      assignee: { ...task.assignee, color: "red; background:url(javascript:)" },
    }],
  }))
  if (!unsafe.active) throw new Error("expected an active board")
  expect(unsafe.tasks[0].assignee?.color).toBeUndefined()
})

test("parses only the supported latest report outcomes", () => {
  const parsed = parseBoardResponse(board({
    tasks: [{ ...task, reportOutcome: "partial" }],
  }))
  if (!parsed.active) throw new Error("expected an active board")
  expect(parsed.tasks[0].reportOutcome).toBe("partial")

  expect(() => parseBoardResponse(board({
    tasks: [{ ...task, reportOutcome: "unknown" }],
  }))).toThrow("Invalid task board response")
})

test("an older board without tasks still parses", () => {
  const parsed = parseBoardResponse(JSON.stringify({
    active: true,
    schemaVersion: 1,
    run: "run-1",
    members: [member],
    truncated: false,
  }))
  if (!parsed.active) throw new Error("expected an active board")
  expect(parsed.tasks).toEqual([])
  expect(parsed.tasksTruncated).toBe(false)
})

test("rejects a malformed or unbounded board instead of rendering it", () => {
  for (const body of [
    "{",
    JSON.stringify({ active: true, run: "run-1", members: [member], tasks: {} }),
    board({ schemaVersion: 2 }),
    board({ schemaVersion: "1" }),
    board({ schemaVersion: undefined }),
    JSON.stringify({
      active: true, run: "run-1", members: [member], tasks: [],
    }),
    board({ run: "" }),
    board({ truncated: "yes" }),
    board({ tasksTruncated: 1 }),
    board({ tasks: [{ ...task, id: "task-a81f2c" }] }),
    board({ tasks: [{ ...task, id: "TASK-A81F2C" }] }),
    board({ tasks: [{ ...task, id: "TASK-a81f2c" }, { ...task }] }),
    board({ tasks: [{ ...task, status: "blocked" }] }),
    board({ tasks: [{ ...task, title: "x".repeat(201) }] }),
    board({ tasks: [{ ...task, title: "" }] }),
    board({ tasks: [{ ...task, blocked: "true" }] }),
    board({ tasks: [{ ...task, assignee: { acronym: "WA" } }] }),
    board({ tasks: Array.from({ length: 201 }, () => task) }),
    board({ tasks: Array.from({ length: 26 }, (_, index) => ({
      ...task, dependsOn: [`TASK-00000${index % 10}`],
    })) }),
  ]) {
    expect(() => parseBoardResponse(body)).toThrow("Invalid task board response")
  }
})

test("an invalid task timestamp is treated as missing, not dropped", () => {
  const parsed = parseBoardResponse(board({
    tasks: [{ ...task, updatedAt: "not a date" }],
  }))
  if (!parsed.active) throw new Error("expected an active board")
  expect(parsed.tasks).toHaveLength(1)
  expect(parsed.tasks[0].updatedAt).toBeUndefined()
})

test("a dependency list longer than the cap is rejected", () => {
  const dependsOn = Array.from({ length: 26 }, (_, index) =>
    `TASK-00000${index % 10}`)
  expect(() => parseBoardResponse(board({ tasks: [{ ...task, dependsOn }] })))
    .toThrow("Invalid task board response")
})

test("repeated dependency references collapse", () => {
  const parsed = parseBoardResponse(board({
    tasks: [{ ...task, dependsOn: [task.dependsOn[0], task.dependsOn[0]] }],
  }))
  if (!parsed.active) throw new Error("expected an active board")
  expect(parsed.tasks[0].dependsOn).toEqual(["TASK-93bd10"])
})

test("strips control characters from task text", () => {
  const parsed = parseBoardResponse(board({
    tasks: [{ ...task, title: "Line one\n\u202eLine two" }],
  }))
  if (!parsed.active) throw new Error("expected an active board")
  expect(parsed.tasks[0].title).toBe("Line one Line two")
})

test("parses a task detail with execution, dependencies and report", () => {
  const detail = parseTaskDetail(JSON.stringify({
    schemaVersion: 1,
    task,
    description: "Persist tasks and executions separately.",
    execution: { id: "EXEC-2b7d10", status: "started" },
    dependencies: [
      { id: "TASK-93bd10", title: "Document the review flow", status: "done" },
    ],
    report: {
      outcome: "partial",
      summary: "Structure done, concurrency open.",
      filesModified: ["src/core.ts"],
      tests: [{ name: "bun test", result: "passed" }],
      references: ["PR #12"],
      submittedAt: "2026-11-13T09:05:00.000Z",
    },
  }))
  expect(detail.id).toBe("TASK-a81f2c")
  expect(detail.createdAt).toBe("2026-11-12T09:00:00.000Z")
  expect(detail.description).toContain("Persist tasks")
  expect(detail.execution).toEqual({ id: "EXEC-2b7d10", status: "started" })
  expect(detail.dependencies[0].status).toBe("done")
  expect(detail.report?.outcome).toBe("partial")
  expect(detail.report?.tests[0].result).toBe("passed")
  expect(detail.report?.references).toEqual(["PR #12"])
})

test("a detail without execution or report is valid", () => {
  const detail = parseTaskDetail(JSON.stringify({
    schemaVersion: 1,
    task, description: "", execution: null, dependencies: [], report: null,
  }))
  expect(detail.execution).toBeNull()
  expect(detail.report).toBeNull()
  expect(detail.dependencies).toEqual([])
})

test("a detail without a schema version is rejected", () => {
  expect(() => parseTaskDetail(JSON.stringify({
    task, description: "", execution: null, dependencies: [], report: null,
  }))).toThrow("Invalid task board response")
})

test("rejects an out-of-contract detail", () => {
  for (const body of [
    "{",
    JSON.stringify({ task: { ...task, id: "EXEC-000000" } }),
    JSON.stringify({ task, execution: { id: "0000", status: "started" } }),
    JSON.stringify({ task, execution: { id: "EXEC-000000", status: "done" } }),
    JSON.stringify({ task, report: { outcome: "ok" } }),
    JSON.stringify({ task, report: { outcome: "completed", summary: "x".repeat(4001) } }),
    JSON.stringify({ task, report: { outcome: "completed", references: Array.from({ length: 21 }, () => "r") } }),
    JSON.stringify({ task, dependencies: [{ id: "TASK-93bd10", title: "x", status: "open" }] }),
  ]) {
    expect(() => parseTaskDetail(body)).toThrow("Invalid task board response")
  }
})

test("a linked assignment is rejected when its task id is malformed", () => {
  expect(() => parseBoardResponse(board({
    members: [{
      ...member,
      assignment: { ...member.assignment, taskId: "task-1" },
    }],
  }))).toThrow("Invalid task board response")
})

test("legacy assignments are the active ones without a task", () => {
  const members = [
    member,
    { ...member, acronym: "B", assignment: { ...member.assignment, status: "completed" } },
    { ...member, acronym: "C", assignment: null },
    { ...member, acronym: "D", assignment: { ...member.assignment, status: "pending_ack" } },
    {
      ...member,
      acronym: "E",
      assignment: { ...member.assignment, taskId: "TASK-a81f2c" },
    },
  ]
  // E is linked to a Task and already on the board, so it is not repeated.
  expect(legacyAssignments(members).map((item) => item.acronym))
    .toEqual(["A", "D"])
})

test("the signature is stable for identical polls and changes with state", () => {
  const first = parseBoardResponse(board())
  const same = parseBoardResponse(board())
  const moved = parseBoardResponse(board({
    tasks: [{ ...task, status: "review" }],
  }))
  expect(boardSignature(first)).toBe(boardSignature(same))
  expect(boardSignature(first)).not.toBe(boardSignature(moved))
})

test("applying a new run replaces the snapshot; a failure keeps it", () => {
  const state: BoardState = {
    activeTeamId: "team-1",
    sessionTeamActive: true,
    run: null,
    tasks: [],
    members: [],
    truncated: false,
    tasksTruncated: false,
    boardError: null,
    boardErrorAlert: false,
  }
  const first = parseBoardResponse(board())
  const loaded = applyBoardResponse(state, first)
  expect(loaded.run).toBe("run-1")
  expect(loaded.tasks).toHaveLength(1)

  const failed = applyBoardFailure(loaded)
  expect(failed.tasks).toEqual(loaded.tasks)
  expect(failed.boardErrorAlert).toBe(true)
  expect(applyBoardFailure(failed).boardErrorAlert).toBe(false)

  const nextRun = parseBoardResponse(board({
    run: "run-2", tasks: [{ ...task, id: "TASK-111111" }],
  }))
  const replaced = applyBoardResponse(failed, nextRun)
  expect(replaced.run).toBe("run-2")
  expect(replaced.tasks.map((item) => item.id)).toEqual(["TASK-111111"])
  expect(replaced.boardError).toBeNull()

  const inactive = applyBoardResponse(replaced, { active: false })
  expect(inactive.tasks).toEqual([])
  expect(inactive.run).toBeNull()
})

test("backoff slows down only after repeated failures", () => {
  expect(pollDelay(0)).toBe(5000)
  expect(pollDelay(1)).toBe(5000)
  expect(pollDelay(2)).toBe(5000)
  expect(pollDelay(3)).toBe(15000)
  expect(pollDelay(10)).toBe(15000)
})

test("rejects stale generations and unexpected run responses", () => {
  const base = {
    requestGeneration: 4,
    currentGeneration: 4,
    requestRun: "run-a",
    currentRun: "run-a",
    responseRun: "run-a",
    allowRunSwitch: false,
  }
  expect(shouldApplyBoardRead(base)).toBe(true)
  expect(shouldApplyBoardRead({
    ...base, requestGeneration: 3,
  })).toBe(false)
  expect(shouldApplyBoardRead({
    ...base, responseRun: "run-b",
  })).toBe(false)
  expect(shouldApplyBoardRead({
    ...base, responseRun: "run-b", allowRunSwitch: true,
  })).toBe(true)
  expect(shouldApplyBoardRead({
    ...base, responseRun: null,
  })).toBe(true)
})

test("distinguishes a closed team from an initially inactive team", () => {
  expect(activeTeamView({ active: true, previouslyActive: false }))
    .toBe("active")
  expect(activeTeamView({ active: false, previouslyActive: true }))
    .toBe("closed")
  expect(activeTeamView({ active: false, previouslyActive: false }))
    .toBe("inactive")
})
