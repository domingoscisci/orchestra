import { describe, expect, test } from "bun:test"
import {
  BoardError,
  BOARD_MAX_BYTES,
  BOARD_MAX_DEPENDENCIES_PER_TASK,
  assertWritableBoard,
  acknowledgeTask,
  addDependency,
  assignTask,
  canCreateTask,
  canManageTask,
  cancelTask,
  createTask,
  deleteTask,
  emptyBoard,
  evaluateDependencies,
  hasNonTerminalTasks,
  interruptTask,
  latestExecution,
  latestReport,
  newExecutionId,
  newEventId,
  newTaskId,
  normalizeBoard,
  removeDependency,
  reportTask,
  reviewTask,
  taskView,
  taskViews,
  validateBoardAgainstTeam,
  validateTeamDocument,
  type Board,
  type TaskExecution,
  type TeamDocument,
} from "../src/core"

function validTeam(): TeamDocument {
  const createdAt = "2026-11-27T09:00:00.000Z"
  return {
    teamRun: {
      id: "run-1",
      leadMemberId: "lead",
      createdAt,
      originalAgent: "build",
    },
    teamMembers: [
      {
        id: "lead", runId: "run-1", name: "Team Lead", acronym: "TL", role: "lead",
        session: { id: "s-lead", status: "started", updatedAt: createdAt },
      },
      {
        id: "dl", runId: "run-1", name: "Domain Lead", acronym: "DL", role: "dev",
        session: { id: "s-dl", parentSessionId: "s-lead", status: "started", updatedAt: createdAt },
      },
      {
        id: "w1", runId: "run-1", name: "Worker One", acronym: "W1", role: "dev",
        session: { id: "s-w1", parentSessionId: "s-dl", status: "started", updatedAt: createdAt },
      },
      {
        id: "w2", runId: "run-1", name: "Worker Two", acronym: "W2", role: "dev",
        session: { id: "s-w2", parentSessionId: "s-dl", status: "started", updatedAt: createdAt },
      },
      {
        id: "peer", runId: "run-1", name: "Peer", acronym: "P", role: "dev",
        session: { id: "s-peer", parentSessionId: "s-lead", status: "started", updatedAt: createdAt },
      },
    ],
    domains: [{
      id: "domain-dev",
      runId: "run-1",
      name: "Development",
      leadMemberId: "dl",
      memberIds: ["dl", "w1", "w2"],
    }],
  }
}

function boardOf(team: TeamDocument): Board {
  const result = normalizeBoard(team.board)
  if (result.state === "empty") return emptyBoard()
  if (result.state !== "ok") throw new Error("expected an ok board")
  return result.board
}

function catchBoard(fn: () => unknown): BoardError {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(BoardError)
    return error as BoardError
  }
  throw new Error("expected a BoardError")
}

let sequence = 0
function ids() {
  sequence += 1
  return {
    assignmentId: `assignment-${sequence}`,
  }
}

function createAndAssign(team: TeamDocument, assignee = "w1") {
  const task = createTask(team, "lead", {
    title: "Task", description: "Do it",
  }, "2026-11-27T09:00:00.000Z")
  const id = ids()
  const assigned = assignTask(team, "lead", {
    taskId: task.id, assigneeMemberId: assignee, ...id,
  }, "2026-11-27T09:01:00.000Z")
  return assigned
}

function report(team: TeamDocument, assignmentId: string, sessionId: string,
  outcome: "completed" | "partial" | "blocked", summary: string, now: string) {
  return reportTask(team, sessionId, assignmentId, {
    outcome, summary, filesModified: [], tests: [],
  }, now)
}

function minimalTask(index: number, runId = "run-1") {
  return {
    id: `TASK-${index.toString(16).padStart(6, "0")}`,
    runId,
    title: `Task ${index}`,
    description: "",
    status: "todo" as const,
    creatorMemberId: "lead",
    createdAt: "2026-11-27T09:00:00.000Z",
    updatedAt: "2026-11-27T09:00:00.000Z",
  }
}

function minimalExecution(index: number, taskId: string): TaskExecution {
  return {
    id: `EXEC-${index.toString(16).padStart(6, "0")}`,
    runId: "run-1",
    taskId,
    memberId: "w1",
    transportId: `transport-${index}`,
    status: "pending_ack",
    createdAt: `2026-11-27T09:00:${String(index % 60).padStart(2, "0")}.000Z`,
  }
}

describe("board normalization", () => {
  test("normalizes absent, valid, invalid, and unsupported boards", () => {
    expect(normalizeBoard(undefined)).toEqual({ state: "empty" })
    expect(normalizeBoard(null).state).toBe("invalid")
    expect(() => assertWritableBoard(null)).toThrow(BoardError)
    const board = emptyBoard()
    expect(normalizeBoard(board)).toEqual({ state: "ok", board })
    expect(normalizeBoard({ schemaVersion: 1, revision: 0 })).toMatchObject({
      state: "invalid",
    })
    expect(normalizeBoard({ schemaVersion: 2, revision: 0 })).toEqual({
      state: "unsupported", version: 2,
    })
  })

  test("rejects a board with more than 25 blockers for one task", () => {
    const tasks = Array.from({ length: 27 }, (_, index) => minimalTask(index))
    const board: Board = {
      ...emptyBoard(),
      tasks,
      dependencies: Array.from({ length: 26 }, (_, index) => ({
        taskId: tasks[26].id,
        blockedByTaskId: tasks[index].id,
      })),
    }
    expect(normalizeBoard(board).state).toBe("invalid")
  })

  test("a malformed board is preserved and does not break team validation", () => {
    const team = validTeam()
    const malformed = { schemaVersion: 1, tasks: "broken" }
    team.board = malformed
    expect(() => validateTeamDocument(team)).not.toThrow()
    expect(normalizeBoard(team.board).state).toBe("invalid")
    const error = catchBoard(() => createTask(team, "lead", {
      title: "Task", description: "",
    }, "2026-11-27T09:00:00.000Z"))
    expect(error.code).toBe("invalid_board")
    expect(team.board).toEqual(malformed)
  })

  test("assertWritableBoard starts from an empty board when absent", () => {
    expect(assertWritableBoard(undefined)).toEqual(emptyBoard())
    expect(() => assertWritableBoard({ schemaVersion: 5 }))
      .toThrow(BoardError)
  })

  test("enforces the serialized board size cap on read", () => {
    const board: Board = {
      ...emptyBoard(),
      tasks: Array.from({ length: 199 }, (_, index) => ({
        ...minimalTask(index),
        description: "x".repeat(2600),
      })),
    }
    const result = normalizeBoard(board)
    expect(result.state).toBe("invalid")
  })

  test("counts oversized unknown persisted fields toward the board cap", () => {
    const board = { ...emptyBoard(), futureField: "x".repeat(BOARD_MAX_BYTES) }
    expect(normalizeBoard(board).state).toBe("invalid")
  })
})

describe("team-aware board validation", () => {
  function assignedBoard() {
    const team = validTeam()
    createAndAssign(team)
    return { team, board: boardOf(team) }
  }

  test("accepts a board whose references resolve in the run", () => {
    const { team, board } = assignedBoard()
    expect(() => validateBoardAgainstTeam(team, board)).not.toThrow()
  })

  test("rejects cross-run tasks and executions", () => {
    const { team, board } = assignedBoard()
    const crossRunTask = structuredClone(board)
    crossRunTask.tasks[0].runId = "run-2"
    expect(catchBoard(() => validateBoardAgainstTeam(team, crossRunTask)).code)
      .toBe("invalid_board")
    const crossRunExecution = structuredClone(board)
    crossRunExecution.executions[0].runId = "run-2"
    expect(catchBoard(() =>
      validateBoardAgainstTeam(team, crossRunExecution)).code)
      .toBe("invalid_board")
  })

  test("rejects unknown creators, assignees, and execution members", () => {
    const { team, board } = assignedBoard()
    const creator = structuredClone(board)
    creator.tasks[0].creatorMemberId = "ghost"
    expect(catchBoard(() => validateBoardAgainstTeam(team, creator)).code)
      .toBe("invalid_board")

    const assignee = structuredClone(board)
    assignee.tasks[0].assigneeMemberId = "ghost"
    expect(catchBoard(() => validateBoardAgainstTeam(team, assignee)).code)
      .toBe("invalid_board")

    const member = structuredClone(board)
    member.executions[0].memberId = "ghost"
    expect(catchBoard(() => validateBoardAgainstTeam(team, member)).code)
      .toBe("invalid_board")
  })

  test("rejects unknown tasks, empty transport IDs, and duplicate execution IDs", () => {
    const { team, board } = assignedBoard()
    const unknownTask = structuredClone(board)
    unknownTask.executions[0].taskId = "TASK-ffffff"
    expect(catchBoard(() => validateBoardAgainstTeam(team, unknownTask)).code)
      .toBe("invalid_board")

    const noTransport = structuredClone(board)
    noTransport.executions[0].transportId = " "
    expect(catchBoard(() => validateBoardAgainstTeam(team, noTransport)).code)
      .toBe("invalid_board")

    const duplicateExecution = structuredClone(board)
    duplicateExecution.executions.push({
      ...structuredClone(duplicateExecution.executions[0]),
      transportId: "another-transport",
    })
    expect(catchBoard(() =>
      validateBoardAgainstTeam(team, duplicateExecution)).code)
      .toBe("invalid_board")
  })
})

describe("board IDs", () => {
  test("generates stable-format, collision-checked IDs", () => {
    const tasks = Array.from({ length: 50 }, (_, index) => minimalTask(index))
    for (let index = 0; index < 50; index++) {
      const id = newTaskId(tasks)
      expect(id).toMatch(/^TASK-[0-9a-f]{6}$/)
      tasks.push({ ...minimalTask(1000 + index), id })
    }
    const executions = Array.from({ length: 50 }, (_, index) =>
      minimalExecution(index, tasks[0].id))
    for (let index = 0; index < 50; index++) {
      const id = newExecutionId(executions)
      expect(id).toMatch(/^EXEC-[0-9a-f]{6}$/)
      executions.push({ ...minimalExecution(1000 + index, tasks[0].id), id })
    }
    expect(newEventId()).toMatch(/^EVT-[0-9a-f]{16}$/)
  })
})

describe("board authority", () => {
  test("matches the Team Lead and Domain Lead matrix", () => {
    const team = validTeam()
    expect(canCreateTask(team, "lead")).toBe(true)
    expect(canCreateTask(team, "lead", "w1")).toBe(true)
    expect(canCreateTask(team, "lead", "lead")).toBe(false)
    expect(canCreateTask(team, "dl", "w1")).toBe(true)
    expect(canCreateTask(team, "dl")).toBe(false)
    expect(canCreateTask(team, "dl", "peer")).toBe(false)
    expect(canCreateTask(team, "peer", "w1")).toBe(false)
    expect(canManageTask(team, "lead", { assigneeMemberId: undefined })).toBe(true)
    expect(canManageTask(team, "dl", { assigneeMemberId: "w1" })).toBe(true)
    expect(canManageTask(team, "dl", { assigneeMemberId: "peer" })).toBe(false)
    expect(canManageTask(team, "dl", { assigneeMemberId: undefined })).toBe(false)
    expect(canManageTask(team, "peer", { assigneeMemberId: "w1" })).toBe(false)
  })

  test("rejects unauthorized creation without changing the team", () => {
    const team = validTeam()
    const before = structuredClone(team)
    expect(catchBoard(() => createTask(team, "peer", {
      title: "Task", description: "",
    }, "2026-11-27T09:00:00.000Z")).code).toBe("unauthorized")
    expect(team).toEqual(before)
  })
})

describe("task lifecycle", () => {
  test("creates a task without a description", () => {
    const team = validTeam()
    const task = createTask(team, "lead", { title: "No description" },
      "2026-11-27T09:00:00.000Z")
    expect(task.description).toBe("")
    expect(task.status).toBe("todo")
  })

  test("create, assign, acknowledge, report, and accept", () => {
    const team = validTeam()
    const assigned = createAndAssign(team)
    expect(assigned.task.status).toBe("doing")
    expect(assigned.execution.status).toBe("pending_ack")
    expect(assigned.assignment).toMatchObject({
      status: "pending_ack",
      taskId: assigned.task.id,
      executionId: assigned.execution.id,
    })
    expect(boardOf(team).revision).toBe(2)

    acknowledgeTask(team, "s-w1", assigned.assignment.id, "started", undefined,
      "2026-11-27T09:02:00.000Z")
    expect(latestExecution(boardOf(team), assigned.task.id)?.status).toBe("started")
    expect(boardOf(team).revision).toBe(3)

    const reported = report(team, assigned.assignment.id, "s-w1", "completed",
      "Done", "2026-11-27T09:03:00.000Z")
    expect(reported.task.status).toBe("review")
    expect(reported.task.assigneeMemberId).toBeUndefined()
    expect(reported.execution.status).toBe("concluded")
    expect(reported.assignment.status).toBe("completed")
    expect(latestReport(boardOf(team), assigned.task.id)).toMatchObject({
      outcome: "completed", summary: "Done",
    })
    expect(boardOf(team).revision).toBe(4)

    const accepted = reviewTask(team, "lead", assigned.task.id, "accept", undefined,
      "2026-11-27T09:04:00.000Z")
    expect(accepted.status).toBe("done")
    expect(accepted.assigneeMemberId).toBeUndefined()
    expect(boardOf(team).revision).toBe(5)
    const revision = boardOf(team).revision
    expect(reviewTask(team, "lead", assigned.task.id, "accept", undefined,
      "2026-11-27T09:05:00.000Z").status).toBe("done")
    expect(boardOf(team).revision).toBe(revision)
  })

  test("assigns a review execution without leaving review or requiring the TL", () => {
    const team = validTeam()
    const work = createAndAssign(team)
    acknowledgeTask(team, "s-w1", work.assignment.id, "started", undefined,
      "2026-11-27T09:02:00.000Z")
    report(team, work.assignment.id, "s-w1", "completed", "Implementation ready",
      "2026-11-27T09:03:00.000Z")

    const task = boardOf(team).tasks[0]
    expect(task.assigneeMemberId).toBeUndefined()
    expect(canManageTask(team, "dl", task, boardOf(team))).toBe(true)
    expect(catchBoard(() => assignTask(team, "dl", {
      taskId: task.id,
      assigneeMemberId: "w1",
      ...ids(),
      review: true,
    }, "2026-11-27T09:04:00.000Z")).code).toBe("self_review")

    const review = assignTask(team, "dl", {
      taskId: task.id,
      assigneeMemberId: "w2",
      ...ids(),
      review: true,
    }, "2026-11-27T09:05:00.000Z")
    expect(review.task).toMatchObject({ status: "review", assigneeMemberId: "w2" })
    expect(review.execution.status).toBe("pending_ack")
    expect(boardOf(team).tasks[0].status).toBe("review")
    expect(catchBoard(() => reviewTask(team, "dl", task.id, "accept", undefined,
      "2026-11-27T09:06:00.000Z")).code).toBe("active_execution")

    acknowledgeTask(team, "s-w2", review.assignment.id, "started", undefined,
      "2026-11-27T09:06:00.000Z")
    const reviewed = report(team, review.assignment.id, "s-w2", "completed",
      "Review passed", "2026-11-27T09:07:00.000Z")
    expect(reviewed.task.status).toBe("review")
    expect(reviewed.task.assigneeMemberId).toBeUndefined()
    expect(reviewTask(team, "dl", task.id, "accept", undefined,
      "2026-11-27T09:08:00.000Z").status).toBe("done")
  })

  test("blocked acknowledgment interrupts and keeps the task doing", () => {
    const team = validTeam()
    const assigned = createAndAssign(team)
    acknowledgeTask(team, "s-w1", assigned.assignment.id, "blocked", "Missing input",
      "2026-11-27T09:02:00.000Z")
    const board = boardOf(team)
    expect(board.tasks[0].status).toBe("doing")
    expect(board.tasks[0].assigneeMemberId).toBeUndefined()
    expect(latestExecution(board, board.tasks[0].id)?.status).toBe("interrupted")
    expect(team.teamMembers.find((member) => member.id === "w1")?.assignment)
      .toMatchObject({ status: "blocked", summary: "Missing input" })
    expect(["pending_ack", "started"]).not.toContain(
      team.teamMembers.find((member) => member.id === "w1")?.assignment?.status,
    )
  })

  test("partial reports go to review and rework returns to doing", () => {
    const team = validTeam()
    const assigned = createAndAssign(team)
    acknowledgeTask(team, "s-w1", assigned.assignment.id, "started", undefined,
      "2026-11-27T09:02:00.000Z")
    const reported = report(team, assigned.assignment.id, "s-w1", "partial",
      "Half done", "2026-11-27T09:03:00.000Z")
    expect(reported.task.status).toBe("review")
    const reworked = reviewTask(team, "lead", assigned.task.id, "rework",
      "Continue", "2026-11-27T09:04:00.000Z")
    expect(reworked.status).toBe("doing")
    const revision = boardOf(team).revision
    expect(reviewTask(team, "lead", assigned.task.id, "rework", undefined,
      "2026-11-27T09:05:00.000Z").status).toBe("doing")
    expect(boardOf(team).revision).toBe(revision)
  })

  test("report retries are idempotent and conflicting retries fail", () => {
    const team = validTeam()
    const assigned = createAndAssign(team)
    acknowledgeTask(team, "s-w1", assigned.assignment.id, "started", undefined,
      "2026-11-27T09:02:00.000Z")
    const first = report(team, assigned.assignment.id, "s-w1", "completed",
      "Done", "2026-11-27T09:03:00.000Z")
    const revision = boardOf(team).revision
    const repeat = report(team, assigned.assignment.id, "s-w1", "completed",
      "Done", "2026-11-27T09:04:00.000Z")
    expect(repeat.execution.id).toBe(first.execution.id)
    expect(boardOf(team).revision).toBe(revision)
    expect(catchBoard(() => report(team, assigned.assignment.id, "s-w1",
      "completed", "Different", "2026-11-27T09:05:00.000Z")).code)
      .toBe("report_conflict")
    expect(boardOf(team).revision).toBe(revision)
  })

  test("review requires a completed latest report", () => {
    const team = validTeam()
    const assigned = createAndAssign(team)
    acknowledgeTask(team, "s-w1", assigned.assignment.id, "started", undefined,
      "2026-11-27T09:02:00.000Z")
    report(team, assigned.assignment.id, "s-w1", "partial", "Half",
      "2026-11-27T09:03:00.000Z")
    expect(catchBoard(() => reviewTask(team, "lead", assigned.task.id, "accept",
      undefined, "2026-11-27T09:04:00.000Z")).code).toBe("invalid_transition")
  })

  test("Domain Leads create, assign, and review only in-domain tasks", () => {
    const team = validTeam()
    const task = createTask(team, "dl", {
      title: "Domain task", description: "", assigneeMemberId: "w1",
    }, "2026-11-27T09:00:00.000Z")
    const id = ids()
    const assigned = assignTask(team, "dl", {
      taskId: task.id, assigneeMemberId: "w1", ...id,
    }, "2026-11-27T09:01:00.000Z")
    acknowledgeTask(team, "s-w1", assigned.assignment.id, "started", undefined,
      "2026-11-27T09:02:00.000Z")
    report(team, assigned.assignment.id, "s-w1", "completed", "Done",
      "2026-11-27T09:03:00.000Z")
    expect(reviewTask(team, "dl", task.id, "accept", undefined,
      "2026-11-27T09:04:00.000Z").status).toBe("done")

    const peerTask = createTask(team, "lead", {
      title: "Peer task", description: "", assigneeMemberId: "peer",
    }, "2026-11-27T09:05:00.000Z")
    expect(catchBoard(() => assignTask(team, "dl", {
      taskId: peerTask.id, assigneeMemberId: "w1", ...ids(),
    }, "2026-11-27T09:06:00.000Z")).code).toBe("unauthorized")
  })
})

describe("dependencies", () => {
  test("rejects self-edges, duplicates, and cycles", () => {
    const team = validTeam()
    const a = createTask(team, "lead", { title: "A", description: "" },
      "2026-11-27T09:00:00.000Z")
    const b = createTask(team, "lead", { title: "B", description: "" },
      "2026-11-27T09:01:00.000Z")
    expect(catchBoard(() => addDependency(team, "lead", a.id, a.id,
      "2026-11-27T09:02:00.000Z")).code).toBe("dependency_self")
    addDependency(team, "lead", b.id, a.id, "2026-11-27T09:02:00.000Z")
    expect(catchBoard(() => addDependency(team, "lead", b.id, a.id,
      "2026-11-27T09:03:00.000Z")).code).toBe("duplicate_id")
    expect(catchBoard(() => addDependency(team, "lead", a.id, b.id,
      "2026-11-27T09:04:00.000Z")).code).toBe("dependency_cycle")
  })

  test("readiness requires done plus the latest completed report", () => {
    const team = validTeam()
    const blocked = createTask(team, "lead", { title: "Blocked", description: "" },
      "2026-11-27T09:00:00.000Z")
    const blocker = createTask(team, "lead", { title: "Blocker", description: "" },
      "2026-11-27T09:01:00.000Z")
    addDependency(team, "lead", blocked.id, blocker.id, "2026-11-27T09:02:00.000Z")
    expect(evaluateDependencies(boardOf(team), blocked.id)).toEqual({
      blockedBy: [blocker.id], ready: false,
    })

    const blockedAssigned = assignTask(team, "lead", {
      taskId: blocked.id, assigneeMemberId: "w1", ...ids(),
    }, "2026-11-27T09:02:15.000Z")
    const error = catchBoard(() => acknowledgeTask(team, "s-w1",
      blockedAssigned.assignment.id, "started", undefined,
      "2026-11-27T09:02:30.000Z"))
    expect(error.code).toBe("dependencies_unresolved")

    const assignedBlocker = assignTask(team, "lead", {
      taskId: blocker.id, assigneeMemberId: "w2", ...ids(),
    }, "2026-11-27T09:02:45.000Z")
    acknowledgeTask(team, "s-w2", assignedBlocker.assignment.id, "started",
      undefined, "2026-11-27T09:03:00.000Z")
    report(team, assignedBlocker.assignment.id, "s-w2", "completed", "Done",
      "2026-11-27T09:04:00.000Z")
    reviewTask(team, "lead", blocker.id, "accept", undefined,
      "2026-11-27T09:05:00.000Z")
    expect(evaluateDependencies(boardOf(team), blocked.id)).toEqual({
      blockedBy: [], ready: true,
    })
    acknowledgeTask(team, "s-w1", blockedAssigned.assignment.id, "started",
      undefined, "2026-11-27T09:06:00.000Z")
    expect(latestExecution(boardOf(team), blocked.id)?.status).toBe("started")
  })

  test("unresolved dependencies reject start without changing state", () => {
    const team = validTeam()
    const blocked = createTask(team, "lead", { title: "Blocked", description: "" },
      "2026-11-27T09:00:00.000Z")
    createTask(team, "lead", { title: "Blocker", description: "" },
      "2026-11-27T09:01:00.000Z")
    const blockerBoard = boardOf(team)
    addDependency(team, "lead", blocked.id, blockerBoard.tasks[1].id,
      "2026-11-27T09:02:00.000Z")
    const assigned = assignTask(team, "lead", {
      taskId: blocked.id, assigneeMemberId: "w1", ...ids(),
    }, "2026-11-27T09:03:00.000Z")
    const before = structuredClone(team)
    const error = catchBoard(() => acknowledgeTask(team, "s-w1",
      assigned.assignment.id, "started", undefined, "2026-11-27T09:04:00.000Z"))
    expect(error.code).toBe("dependencies_unresolved")
    expect(error.details?.blockedBy).toEqual([blockerBoard.tasks[1].id])
    expect(team).toEqual(before)
  })

  test("cancelled prerequisites do not satisfy dependencies", () => {
    const team = validTeam()
    const blocked = createTask(team, "lead", { title: "Blocked", description: "" },
      "2026-11-27T09:00:00.000Z")
    const blocker = createTask(team, "lead", { title: "Blocker", description: "" },
      "2026-11-27T09:01:00.000Z")
    addDependency(team, "lead", blocked.id, blocker.id, "2026-11-27T09:02:00.000Z")
    cancelTask(team, "lead", blocker.id, "No longer needed",
      "2026-11-27T09:03:00.000Z")
    expect(evaluateDependencies(boardOf(team), blocked.id)).toEqual({
      blockedBy: [blocker.id], ready: false,
    })
    removeDependency(team, "lead", blocked.id, blocker.id,
      "2026-11-27T09:04:00.000Z")
    expect(evaluateDependencies(boardOf(team), blocked.id).ready).toBe(true)
  })

  test("missing prerequisite references fail closed", () => {
    const team = validTeam()
    const blocked = createTask(team, "lead", {
      title: "Blocked",
      description: "",
    }, "2026-11-27T09:00:00.000Z")
    const board = boardOf(team)
    board.dependencies.push({
      taskId: blocked.id,
      blockedByTaskId: "TASK-missing",
    })

    expect(evaluateDependencies(board, blocked.id)).toEqual({
      blockedBy: ["TASK-missing"],
      ready: false,
    })
  })
})

describe("interrupt, cancel, and delete", () => {
  test("interrupts an active execution and blocks its assignment", () => {
    const team = validTeam()
    const assigned = createAndAssign(team)
    acknowledgeTask(team, "s-w1", assigned.assignment.id, "started", undefined,
      "2026-11-27T09:02:00.000Z")
    const interrupted = interruptTask(team, "lead", assigned.task.id,
      "Stop work", "2026-11-27T09:03:00.000Z")
    expect(interrupted.execution.status).toBe("interrupted")
    expect(interrupted.task.status).toBe("doing")
    expect(interrupted.task.assigneeMemberId).toBeUndefined()
    expect(team.teamMembers.find((member) => member.id === "w1")?.assignment)
      .toMatchObject({ status: "blocked", summary: "Stop work" })
    expect(catchBoard(() => interruptTask(team, "lead", assigned.task.id,
      "Again", "2026-11-27T09:04:00.000Z")).code).toBe("no_active_execution")
  })

  test("interrupts a pending_ack execution and keeps the task doing", () => {
    const team = validTeam()
    const assigned = createAndAssign(team)
    expect(assigned.task.status).toBe("doing")
    const interrupted = interruptTask(team, "lead", assigned.task.id,
      "Not needed", "2026-11-27T09:02:00.000Z")
    expect(interrupted.task.status).toBe("doing")
    expect(interrupted.execution.status).toBe("interrupted")
    expect(team.teamMembers.find((member) => member.id === "w1")?.assignment)
      .toMatchObject({ status: "blocked", summary: "Not needed" })
  })

  test("cancels only after the active execution is interrupted", () => {
    const team = validTeam()
    const assigned = createAndAssign(team)
    expect(catchBoard(() => cancelTask(team, "lead", assigned.task.id,
      "Dropped", "2026-11-27T09:02:00.000Z")).code).toBe("active_execution")
    acknowledgeTask(team, "s-w1", assigned.assignment.id, "started", undefined,
      "2026-11-27T09:02:30.000Z")
    expect(catchBoard(() => cancelTask(team, "lead", assigned.task.id,
      "Dropped", "2026-11-27T09:03:00.000Z")).code).toBe("active_execution")
    interruptTask(team, "lead", assigned.task.id, "Stopped",
      "2026-11-27T09:04:00.000Z")
    const cancelled = cancelTask(team, "lead", assigned.task.id, "Dropped",
      "2026-11-27T09:05:00.000Z")
    expect(cancelled).toMatchObject({
      status: "cancelled",
      cancelledByMemberId: "lead",
      cancelledReason: "Dropped",
    })
    expect(cancelled.assigneeMemberId).toBeUndefined()
    expect(catchBoard(() => cancelTask(team, "lead", assigned.task.id,
      "Again", "2026-11-27T09:06:00.000Z")).code).toBe("task_terminal")
  })

  test("deletes only execution-free tasks without incoming dependencies", () => {
    const team = validTeam()
    const first = createTask(team, "lead", { title: "First", description: "" },
      "2026-11-27T09:00:00.000Z")
    const second = createTask(team, "lead", { title: "Second", description: "" },
      "2026-11-27T09:01:00.000Z")
    addDependency(team, "lead", first.id, second.id,
      "2026-11-27T09:02:00.000Z")
    expect(catchBoard(() => deleteTask(team, "lead", second.id,
      "2026-11-27T09:03:00.000Z")).code).toBe("invalid_transition")
    deleteTask(team, "lead", first.id, "2026-11-27T09:03:00.000Z")
    expect(boardOf(team).tasks.some((task) => task.id === first.id)).toBe(false)
    expect(boardOf(team).dependencies).toEqual([])
    expect(catchBoard(() => deleteTask(team, "dl", second.id,
      "2026-11-27T09:04:00.000Z")).code).toBe("unauthorized")
    const assigned = createAndAssign(team)
    expect(catchBoard(() => deleteTask(team, "lead", assigned.task.id,
      "2026-11-27T09:05:00.000Z")).code).toBe("invalid_transition")
  })
})

describe("caps and retention", () => {
  test("rejects at the task, execution, event, and dependency caps", () => {
    const taskCapTeam = validTeam()
    taskCapTeam.board = {
      ...emptyBoard(),
      tasks: Array.from({ length: 200 }, (_, index) => minimalTask(index)),
    }
    expect(catchBoard(() => createTask(taskCapTeam, "lead", {
      title: "Overflow", description: "",
    }, "2026-11-27T09:00:00.000Z")).code).toBe("cap_reached")

    const executionCapTeam = validTeam()
    const task = minimalTask(1)
    executionCapTeam.board = {
      ...emptyBoard(),
      tasks: [task],
      executions: Array.from({ length: 25 }, (_, index) =>
        minimalExecution(index, task.id)),
    }
    expect(catchBoard(() => assignTask(executionCapTeam, "lead", {
      taskId: task.id, assigneeMemberId: "w1", ...ids(),
    }, "2026-11-27T09:00:00.000Z")).code).toBe("cap_reached")

    const eventCapTeam = validTeam()
    eventCapTeam.board = {
      ...emptyBoard(),
      tasks: [minimalTask(1)],
      events: Array.from({ length: 1000 }, (_, index) => ({
        id: `EVT-${index}`,
        type: "created" as const,
        taskId: minimalTask(1).id,
        actorMemberId: "lead",
        at: "2026-11-27T09:00:00.000Z",
      })),
    }
    expect(catchBoard(() => createTask(eventCapTeam, "lead", {
      title: "Overflow", description: "",
    }, "2026-11-27T09:00:00.000Z")).code).toBe("cap_reached")

    const dependencyCapTeam = validTeam()
    const dependencyTasks = Array.from({ length: 200 }, (_, index) =>
      minimalTask(index))
    const dependencies: Board["dependencies"] = []
    for (let taskIndex = 1; taskIndex < dependencyTasks.length &&
      dependencies.length < 500; taskIndex++) {
      const start = Math.max(0, taskIndex - BOARD_MAX_DEPENDENCIES_PER_TASK)
      for (let blockerIndex = start; blockerIndex < taskIndex &&
        dependencies.length < 500; blockerIndex++) {
        dependencies.push({
          taskId: dependencyTasks[taskIndex].id,
          blockedByTaskId: dependencyTasks[blockerIndex].id,
        })
      }
    }
    expect(dependencies).toHaveLength(500)
    dependencyCapTeam.board = {
      ...emptyBoard(), tasks: dependencyTasks, dependencies,
    }
    expect(catchBoard(() => addDependency(dependencyCapTeam, "lead",
      dependencyTasks[60].id, dependencyTasks[0].id,
      "2026-11-27T09:00:00.000Z")).code).toBe("cap_reached")

    const perTaskDependencyTeam = validTeam()
    const perTaskTasks = Array.from({ length: 27 }, (_, index) =>
      minimalTask(index))
    perTaskDependencyTeam.board = {
      ...emptyBoard(),
      tasks: perTaskTasks,
      dependencies: Array.from({
        length: BOARD_MAX_DEPENDENCIES_PER_TASK,
      }, (_, index) => ({
        taskId: perTaskTasks[26].id,
        blockedByTaskId: perTaskTasks[index].id,
      })),
    }
    expect(catchBoard(() => addDependency(perTaskDependencyTeam, "lead",
      perTaskTasks[26].id, perTaskTasks[25].id,
      "2026-11-27T09:00:00.000Z")).code).toBe("cap_reached")
  })

  test("keeps three full reports and stubs the older ones", () => {
    const team = validTeam()
    const task = createTask(team, "lead", { title: "Retention", description: "" },
      "2026-11-27T09:00:00.000Z")
    const at = (minute: number) =>
      `2026-11-27T09:${String(minute).padStart(2, "0")}:00.000Z`
    for (let index = 0; index < 4; index++) {
      const assigned = assignTask(team, "lead", {
        taskId: task.id, assigneeMemberId: "w1", ...ids(),
      }, at(index * 3 + 1))
      acknowledgeTask(team, "s-w1", assigned.assignment.id, "started", undefined,
        at(index * 3 + 2))
      report(team, assigned.assignment.id, "s-w1", "completed", `Report ${index}`,
        at(index * 3 + 3))
      if (index < 3) {
        reviewTask(team, "lead", task.id, "rework", undefined, at(index * 3 + 4))
      }
    }
    const board = boardOf(team)
    const reports = board.executions
      .filter((execution) => execution.taskId === task.id && execution.report)
    expect(reports).toHaveLength(4)
    const stubs = reports.filter((execution) =>
      (execution.report as { stub?: boolean }).stub === true)
    expect(stubs).toHaveLength(1)
    expect((stubs[0].report as { hash: string }).hash).toMatch(/^[0-9a-f]{8}$/)
  })

  test("increments the board revision once per mutation", () => {
    const team = validTeam()
    expect(boardOf(team).revision).toBe(0)
    const task = createTask(team, "lead", { title: "Task", description: "" },
      "2026-11-27T09:00:00.000Z")
    expect(boardOf(team).revision).toBe(1)
    expect(catchBoard(() => addDependency(team, "lead", task.id, task.id,
      "2026-11-27T09:01:00.000Z")).code).toBe("dependency_self")
    expect(boardOf(team).revision).toBe(1)
    const blocker = createTask(team, "lead", { title: "Blocker", description: "" },
      "2026-11-27T09:02:00.000Z")
    expect(boardOf(team).revision).toBe(2)
    addDependency(team, "lead", task.id, blocker.id, "2026-11-27T09:03:00.000Z")
    expect(boardOf(team).revision).toBe(3)
  })
})

describe("views and assignment additions", () => {
  test("derives task views with readiness and the latest report", () => {
    const team = validTeam()
    const assigned = createAndAssign(team)
    acknowledgeTask(team, "s-w1", assigned.assignment.id, "started", undefined,
      "2026-11-27T09:02:00.000Z")
    report(team, assigned.assignment.id, "s-w1", "completed", "Done",
      "2026-11-27T09:03:00.000Z")
    const board = boardOf(team)
    const view = taskView(board, assigned.task.id)!
    expect(view).toMatchObject({
      status: "review", ready: true, blockedBy: [],
      latestExecutionId: assigned.execution.id,
      report: { outcome: "completed", summary: "Done" },
    })
    expect(taskViews(board)).toHaveLength(1)
    expect(hasNonTerminalTasks(board)).toBe(true)
    reviewTask(team, "lead", assigned.task.id, "accept", undefined,
      "2026-11-27T09:04:00.000Z")
    expect(hasNonTerminalTasks(boardOf(team))).toBe(false)
  })

  test("accepts the new optional assignment fields", () => {
    const team = validTeam()
    team.teamMembers[2].assignment = {
      id: "assignment-1",
      assignedByMemberId: "lead",
      task: "Task",
      status: "started",
      createdAt: "2026-11-27T09:00:00.000Z",
      updatedAt: "2026-11-27T09:01:00.000Z",
      taskId: "TASK-000001",
      executionId: "EXEC-000001",
    }
    expect(() => validateTeamDocument(team)).not.toThrow()
  })
})
