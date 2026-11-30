import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import {
  clipText, parseAssignmentSnapshot,
} from "../panel/assignments"
import {
  applyBoardFailure, applyBoardResponse, parseBoardResponse, shouldPollBoard,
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

test("parses a bounded assignment snapshot", () => {
  expect(parseAssignmentSnapshot([member])).toEqual([member])
  expect(parseAssignmentSnapshot([])).toEqual([])
})

test("rejects malformed or unbounded snapshots", () => {
  for (const value of [
    null,
    {},
    [member, { ...member, liveStatus: "working" }],
    [member, { ...member, assignment: { ...member.assignment, status: "done" } }],
    [member, { ...member, assignment: { ...member.assignment, task: "x".repeat(4097) } }],
    [member, { ...member, name: "" }],
    Array.from({ length: 101 }, () => member),
  ]) {
    expect(() => parseAssignmentSnapshot(value)).toThrow("Invalid assignment snapshot")
  }
})

test("strips control characters and truncates displayed text", () => {
  const [parsed] = parseAssignmentSnapshot([{
    ...member,
    assignment: {
      task: "Line one\n\u202eLine two",
      status: "completed",
      summary: "Finished\t<img src=x onerror=alert(1)>",
      updatedAt: "2026-11-13T09:03:00.000Z",
    },
  }])
  expect(parsed.assignment?.task).toBe("Line one Line two")
  expect(parsed.assignment?.summary).toBe("Finished <img src=x onerror=alert(1)>")
  expect(clipText("x".repeat(201), 200)).toHaveLength(201)
  expect(clipText("x".repeat(200), 200)).toHaveLength(200)
  expect(clipText("x".repeat(201), 200).endsWith("…")).toBe(true)
})

test("panel renders a read-only board with escaped text", async () => {
  const panel = await readFile(
    new URL("../panel/main.ts", import.meta.url), "utf8",
  )
  expect(panel).toContain("parseBoardResponse(response.body)")
  expect(panel).toContain("const parsed = parseBoardResponse(response.body)")
  expect(panel).toContain("next = applyBoardResponse(state, parsed)")
  expect(panel).toContain("applyBoardFailure(state)")
  expect(panel).toContain("<section data-assignments aria-live=\"off\"></section>")
  expect(panel).not.toContain("data-assignments aria-live=\"polite\"")
  expect(panel).toContain("board.boardErrorAlert = false")
  // All board markup is built from escaped values in board-view, never by
  // concatenating model text into main.ts.
  expect(panel).toContain("renderBoard({")
  expect(panel).not.toContain("data-approve")
  expect(panel).not.toContain("data-reassign")
  expect(panel).not.toContain("data-new-task")
})

test("a failed board read keeps the badge and the last successful members", () => {
  const state: BoardState = {
    activeTeamId: "team-1",
    sessionTeamActive: true,
    run: null,
    tasks: [],
    members: [member],
    truncated: false,
    tasksTruncated: false,
    boardError: null,
    boardErrorAlert: false,
  }
  const failed = applyBoardFailure(state)
  expect(failed.activeTeamId).toBe("team-1")
  expect(failed.sessionTeamActive).toBe(true)
  expect(failed.members).toEqual([member])
  expect(failed.boardError).toContain("could not be read")
  expect(failed.boardErrorAlert).toBe(true)

  const repeated = applyBoardFailure(failed)
  expect(repeated.members).toEqual([member])
  expect(repeated.boardErrorAlert).toBe(false)

  const recovered = applyBoardResponse(repeated, {
    active: true, run: "run-1", members: [member], truncated: false,
  })
  expect(recovered.boardError).toBeNull()
  expect(recovered.boardErrorAlert).toBe(false)

  const failedAgain = applyBoardFailure(recovered)
  expect(failedAgain.boardErrorAlert).toBe(true)
  expect(failedAgain.members).toEqual([member])

  const inactive = applyBoardResponse(state, { active: false })
  expect(inactive.activeTeamId).toBe("")
  expect(inactive.sessionTeamActive).toBe(false)
  expect(inactive.members).toEqual([])

  for (const body of [
    "{",
    JSON.stringify({ active: true, members: [member] }),
    JSON.stringify({ active: true, run: "run-1", members: { } }),
    JSON.stringify({ active: "yes" }),
  ]) {
    expect(() => parseBoardResponse(body)).toThrow("Invalid task board response")
  }
})

test("polls only when visible with a session and a board section", () => {
  expect(shouldPollBoard({
    hidden: false, sessionId: "session-1", sectionPresent: true,
  })).toBe(true)
  expect(shouldPollBoard({
    hidden: true, sessionId: "session-1", sectionPresent: true,
  })).toBe(false)
  expect(shouldPollBoard({
    hidden: false, sessionId: null, sectionPresent: true,
  })).toBe(false)
  expect(shouldPollBoard({
    hidden: false, sessionId: "session-1", sectionPresent: false,
  })).toBe(false)
})

test("parses a run-bound, flagged board response", () => {
  const parsed = parseBoardResponse(JSON.stringify({
    active: true,
    schemaVersion: 1,
    run: "run-1",
    members: [member],
    truncated: true,
  }))
  expect(parsed).toEqual({
    active: true,
    run: "run-1",
    tasks: [],
    members: [member],
    truncated: true,
    tasksTruncated: false,
  })
})

test("panel polls the separate board endpoint and stops when hidden", async () => {
  const panel = await readFile(
    new URL("../panel/main.ts", import.meta.url), "utf8",
  )
  expect(panel).toContain("/board`,")
  expect(panel).toContain("pollDelay(consecutiveFailures)")
  expect(panel).toContain("boardTimer = setTimeout(")
  expect(panel).toContain("shouldPollBoard({")
  expect(panel).toContain('window.addEventListener("pagehide"')
  expect(panel).toContain("if (document.hidden) {")
})
