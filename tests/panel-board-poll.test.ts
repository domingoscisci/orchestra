import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import {
  applyBoardFailure, applyBoardResponse, boardSignature, pollDelay,
  shouldPollBoard, type BoardState, type BoardTask,
} from "../panel/board"

const task: BoardTask = {
  id: "TASK-a81f2c",
  title: "Define the event schema",
  status: "doing",
  assignee: { acronym: "WA", name: "Workflow Architect" },
  blocked: false,
  dependsOn: [],
  updatedAt: "2026-11-13T09:02:00.000Z",
}

const task2: BoardTask = {
  ...task,
  id: "TASK-93bd10",
  title: "Document the review flow",
  status: "review",
}

const member = {
  acronym: "A",
  name: "Developer A",
  role: "developer",
  liveStatus: "idle" as const,
  assignment: null,
}

function emptyState(): BoardState {
  return {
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
}

function populated(): BoardState {
  return applyBoardResponse(emptyState(), {
    active: true,
    run: "run-1",
    tasks: [task],
    members: [member],
    truncated: false,
    tasksTruncated: false,
  })
}

test("backoff keeps 5s, then settles at 15s from the third failure", () => {
  expect([0, 1, 2].map(pollDelay)).toEqual([5000, 5000, 5000])
  expect([3, 4, 40].map(pollDelay)).toEqual([15000, 15000, 15000])
})

test("polls only when visible with a session and a section", () => {
  const base = { hidden: false, sessionId: "session-1", sectionPresent: true }
  expect(shouldPollBoard(base)).toBe(true)
  expect(shouldPollBoard({ ...base, hidden: true })).toBe(false)
  expect(shouldPollBoard({ ...base, sessionId: null })).toBe(false)
  expect(shouldPollBoard({ ...base, sectionPresent: false })).toBe(false)
  expect(shouldPollBoard({
    hidden: true, sessionId: null, sectionPresent: false,
  })).toBe(false)
})

test("an identical board signature means the DOM must not be written", () => {
  const board = {
    active: true as const,
    run: "run-1",
    tasks: [task, task2],
    members: [member],
    truncated: false,
    tasksTruncated: false,
  }
  // Two separate reads of the same data compare equal, so the panel skips the
  // write and keeps focus, selection and the copied state.
  expect(boardSignature({ ...board, tasks: [{ ...task }, { ...task2 }] }))
    .toBe(boardSignature(board))
  expect(boardSignature({ ...board, run: "run-2" }))
    .not.toBe(boardSignature(board))
  expect(boardSignature({ ...board, tasks: [{ ...task, status: "review" }] }))
    .not.toBe(boardSignature(board))
  expect(boardSignature({ ...board, tasks: [{ ...task, blocked: true }] }))
    .not.toBe(boardSignature(board))
  expect(boardSignature({ active: false }))
    .toBe(boardSignature({ active: false }))
  expect(boardSignature({ active: false })).not.toBe(boardSignature(board))
})

test("a board read from a replaced context is dropped", async () => {
  // The generation guard has no pure export: readBoard runs against the host
  // and lives in main.ts, which cannot be imported without DOM side effects.
  const panel = await readFile(
    new URL("../panel/main.ts", import.meta.url), "utf8",
  )
  const read = panel.slice(
    panel.indexOf("async function readBoard"),
    panel.indexOf("function stopBoardPolling"),
  )
  // Once after the response and once on the failure path, both before the
  // snapshot is committed.
  expect(read).toContain("generation !== contextGeneration ||")
  expect(read).toContain("requestBoardGeneration !== boardGeneration")
  expect(read.indexOf("setBoard(next)"))
    .toBeGreaterThan(read.lastIndexOf("generation !== contextGeneration"))
})

test("activation and run switches invalidate old reads and queue one fresh read", async () => {
  const panel = await readFile(
    new URL("../panel/main.ts", import.meta.url), "utf8",
  )
  expect(panel).toContain("let boardGeneration = 0")
  expect(panel).toContain("const requestBoardGeneration = boardGeneration")
  expect(panel).toContain("requestBoardGeneration !== boardGeneration")
  expect(panel).toContain("if (force) boardGeneration++")
  expect(panel).toContain("if (force) boardRefreshQueued = true")
  expect(panel).toContain("if (boardRefreshQueued || retryRunSwitch)")
  expect(panel).toContain("readBoard(contextGeneration, true)")
  expect(panel).toContain("invalidateBoardReads()")
  expect(panel).toContain("allowRunSwitch: force || requestRun === null")
  expect(panel).toContain("await readBoard(contextGeneration, true)")
})

test("one visibility handler refreshes team then board without replacing the manager", async () => {
  const panel = await readFile(
    new URL("../panel/main.ts", import.meta.url), "utf8",
  )
  expect(panel.match(/addEventListener\("visibilitychange"/g)?.length).toBe(1)
  expect(panel).toContain("await readActiveTeam(readySessionId!, generation)")
  expect(panel).toContain("await readBoard(generation, true)")
  const handlerStart = panel.indexOf('addEventListener("visibilitychange"')
  const handlerEnd = panel.indexOf('window.addEventListener("pagehide"', handlerStart)
  const handler = panel.slice(handlerStart, handlerEnd)
  expect(handler).not.toContain("renderManager")
  expect(handler.indexOf("invalidateBoardReads()"))
    .toBeLessThan(handler.indexOf("await readActiveTeam"))
  expect(panel).toContain("requestGeneration !== teamRequestGeneration")
})

test("detail opening restores focus to its replacement trigger", async () => {
  const panel = await readFile(
    new URL("../panel/main.ts", import.meta.url), "utf8",
  )
  const open = panel.indexOf("async function openTask")
  const next = panel.indexOf("async function copyTaskId", open)
  const body = panel.slice(open, next)
  expect(body).toContain("drawBoard()")
  expect(body).toContain("taskButton(taskId)?.focus()")
})

test("copy task ID uses host clipboard and announces success or failure", async () => {
  const panel = await readFile(
    new URL("../panel/main.ts", import.meta.url), "utf8",
  )
  const start = panel.indexOf("async function copyTaskId")
  const end = panel.indexOf("function taskButton", start)
  const copy = panel.slice(start, end)
  expect(copy).toContain("await host.writeClipboard(taskId)")
  expect(copy).toContain('announce("Task ID copied")')
  expect(copy).toContain('announce("Copy failed")')

  const clickStart = panel.indexOf('root.addEventListener("click"')
  const clickEnd = panel.indexOf('root.addEventListener("keydown"', clickStart)
  const click = panel.slice(clickStart, clickEnd)
  expect(click).toContain('target.closest<HTMLElement>("[data-copy]")')
  expect(click).toContain('void copyTaskId(copy.dataset.copy ?? "")')
})

test("a failed read keeps the last good snapshot", () => {
  const state = populated()
  const failed = applyBoardFailure(state)
  expect(failed.run).toBe("run-1")
  expect(failed.tasks).toEqual([task])
  expect(failed.members).toEqual([member])
  expect(failed.boardError).toContain("could not be read")
  expect(failed.boardErrorAlert).toBe(true)

  // The alert is one-shot: a second failure shows the banner again without
  // announcing it again.
  const repeated = applyBoardFailure(failed)
  expect(repeated.tasks).toEqual([task])
  expect(repeated.boardErrorAlert).toBe(false)

  // A malformed or rejected body takes the same path, so the snapshot survives.
  const rejected = applyBoardFailure(state)
  expect(rejected.tasks).toEqual([task])
  expect(rejected.run).toBe("run-1")
})

test("a new run replaces the snapshot instead of merging", () => {
  const state = populated()
  const next = applyBoardResponse(state, {
    active: true,
    run: "run-2",
    tasks: [task2],
    members: [],
    truncated: false,
    tasksTruncated: true,
  })
  expect(next.run).toBe("run-2")
  expect(next.tasks.map((item) => item.id)).toEqual(["TASK-93bd10"])
  expect(next.members).toEqual([])
  expect(next.tasksTruncated).toBe(true)
  expect(next.boardError).toBeNull()
  expect(next.boardErrorAlert).toBe(false)
})

test("an inactive board clears tasks and stale active-team fields", () => {
  const next = applyBoardResponse(populated(), { active: false })
  expect(next.tasks).toEqual([])
  expect(next.run).toBeNull()
  expect(next.activeTeamId).toBe("")
  expect(next.sessionTeamActive).toBe(false)
})

test("an active board response supersedes an older inactive team read", () => {
  const state: BoardState = {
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
  const next = applyBoardResponse(state, {
    active: true,
    run: "run-new",
    tasks: [task],
    members: [],
    truncated: false,
    tasksTruncated: false,
  })
  expect(next.sessionTeamActive).toBe(true)
  expect(next.run).toBe("run-new")
  expect(next.tasks).toEqual([task])
})
