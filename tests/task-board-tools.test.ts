import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { createTeamRunTestStore } from "./team-run-test-store"

mock.module("@opencode/plugin", () => ({
  Plugin: { define: (definition: unknown) => definition },
}))

const { default: plugin } = await import("../src/index") as unknown as {
  default: { setup: (context: unknown) => Promise<() => void> }
}

const lead = "lead"
const roster = [
  { name: "Dev", agent: "developer" },
  { name: "Review", agent: "developer" },
  { name: "Reviewer", agent: "developer" },
  { name: "Out", agent: "developer" },
]
const domains = [{
  name: "Quality",
  lead: "Review",
  members: ["Dev", "Review", "Reviewer"],
}]
const serviceDataDirectory = await realpath(
  await mkdtemp(join(homedir(), "orchestra-tools-test-")),
)
process.env.ORCHESTRA_DATA_DIRECTORY = serviceDataDirectory

describe("task board tools", () => {
  let directory: string
  let tools: Record<string, { execute: (input: any, context: any) => Promise<any> }>
  let sessions: Map<string, any>
  let storage: Map<string, unknown>
  let prompts: Map<string, string>
  let promptCounts: Map<string, number>
  let syntheticMessages: Array<{ sessionID: string; text: string }>
  let failPrompt = false
  let permissionCalls = 0
  let cleanup: () => Promise<void>

  const teamKey = (mainSessionID = "main") => `team:${mainSessionID}`
  const state = () => storage.get(teamKey()) as any
  const board = () => state().board
  const findTask = (id: string) => board().tasks.find((task: any) => task.id === id)
  const executionsOf = (id: string) =>
    board().executions.filter((execution: any) => execution.taskId === id)

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "orchestra-tools-"))
    tools = {}
    storage = new Map()
    const teamRunStore = createTeamRunTestStore(storage)
    prompts = new Map()
    promptCounts = new Map()
    syntheticMessages = []
    failPrompt = false
    sessions = new Map([[
      "main", { id: "main", title: "Project", agent: "build", directory },
    ]])
    let nextID = 0
    const session = {
      get: async ({ sessionID }: { sessionID: string }) => {
        const value = sessions.get(sessionID)
        if (!value) throw new Error(`Missing session ${sessionID}`)
        return { ...value }
      },
      list: async () => ({ sessions: [...sessions.values()] }),
      create: async (input: any) => {
        const child = { ...input, id: `child-${++nextID}`, directory }
        sessions.set(child.id, child)
        return child
      },
      prompt: async ({ sessionID, text }: { sessionID: string; text: string }) => {
        if (failPrompt) throw new Error("prompt failed")
        prompts.set(sessionID, text)
        promptCounts.set(sessionID, (promptCounts.get(sessionID) ?? 0) + 1)
      },
      synthetic: async (message: { sessionID: string; text: string }) => {
        syntheticMessages.push(message)
      },
      context: async () => [],
      remove: async ({ sessionID }: { sessionID: string }) => {
        sessions.delete(sessionID)
      },
      switchAgent: async ({ sessionID, agent }: { sessionID: string; agent: string }) => {
        sessions.set(sessionID, { ...sessions.get(sessionID), agent })
      },
    }
    const agents = {
      list: async () => ({ data: [
        { id: "build", name: "Build", mode: "primary", hidden: false },
        { id: "lead", name: "Lead", mode: "primary", hidden: false },
        { id: "developer", name: "Developer", mode: "subagent", hidden: false },
      ] }),
    }
    const permission = {
      hook: async () => ({ dispose: async () => undefined }),
      assert: async () => { permissionCalls++ },
    }
    const pluginContext = {
      session,
      agent: agents,
      storage: {
        get: async (key: string) => storage.get(key),
        set: async (key: string, value: unknown) => { storage.set(key, value) },
        remove: async (key: string) => { storage.delete(key) },
      },
      teamRunStore,
      permission,
      event: { subscribe: async function* () { /* no host events */ } },
      location: { directory },
      tool: {
        transform: async (register: (editor: any) => void) => register({
          namespace() {},
          add(tool: any) { tools[tool.name] = tool },
        }),
      },
    }
    if (!pluginContext.teamRunStore) throw new Error("test store missing")
    cleanup = await plugin.setup(pluginContext)
    await tools.activate_team.execute({ lead, roster, domains }, { sessionID: "main" })
    permissionCalls = 0
  })

  afterEach(async () => {
    await cleanup()
    await rm(directory, { recursive: true, force: true })
  })

  afterAll(async () => {
    delete process.env.ORCHESTRA_DATA_DIRECTORY
    await rm(serviceDataDirectory, { recursive: true, force: true })
  })

  const call = async (name: string, input: any, sessionID = "main") =>
    JSON.parse((await tools[name].execute(input, { sessionID })).content)

  const sessionOf = (name: string) =>
    state().teamMembers.find((member: any) => member.name === name).session.id

  const waitRequest = async (path: string, body: unknown) => {
    const discovery = JSON.parse(await readFile(
      join(serviceDataDirectory, "activation-service.json"), "utf8",
    ))
    return fetch(`${discovery.url}${path}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${discovery.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    })
  }

  const createTask = (
    title: string,
    extra: Record<string, unknown> = {},
    sessionID = "main",
  ) => call("create_task", { title, ...extra }, sessionID)

  const dispatch = (taskId: string, agent = "Dev", sessionID = "main") =>
    call("assign_task", { agent, taskId }, sessionID)

  const start = (taskId: string, sessionID = sessionOf("Dev")) =>
    call("acknowledge_task", { taskId, status: "started" }, sessionID)

  const report = (
    taskId: string,
    outcome: "completed" | "partial" | "blocked",
    sessionID = sessionOf("Dev"),
    extra: Record<string, unknown> = {},
  ) => call("report_task", { taskId, outcome, summary: `${outcome} summary`, ...extra }, sessionID)

  test("creates tasks with role-scoped assignment and no dispatch", async () => {
    prompts.clear()
    const own = await createTask("Lead task")
    expect(own).toMatchObject({ status: "todo" })
    expect(prompts.size).toBe(0)

    const assigned = await createTask("Domain task", { assignee: "Dev" }, sessionOf("Review"))
    expect(assigned.taskId).toMatch(/^TASK-[0-9a-f]{6}$/)
    expect(findTask(assigned.taskId).assigneeMemberId).toBe(state().teamMembers[1].id)
    expect(findTask(assigned.taskId).status).toBe("todo")

    await expect(createTask("No assignee", {}, sessionOf("Review")))
      .rejects.toThrow("unauthorized")
    await expect(createTask("Outside", { assignee: "Out" }, sessionOf("Review")))
      .rejects.toThrow("unauthorized")
    await expect(createTask("Peer", {}, sessionOf("Dev"))).rejects.toThrow("unauthorized")
  })

  test("dispatches an existing task and refuses a missing taskId", async () => {
    const task = await createTask("Implement it", { description: "Details" })
    await expect(call("assign_task", { agent: "Dev" })).rejects.toThrow()

    const assigned = await dispatch(task.taskId)
    expect(assigned).toMatchObject({
      taskId: task.taskId,
      assignee: "D",
      status: "pending_ack",
    })
    expect(findTask(task.taskId).status).toBe("doing")
    const assignment = state().teamMembers[1].assignment
    expect(assignment).toMatchObject({
      taskId: task.taskId,
      status: "pending_ack",
    })
    expect(assignment.executionId).toMatch(/^EXEC-[0-9a-f]{6}$/)
    const prompt = prompts.get(sessionOf("Dev"))!
    expect(prompt).toContain(task.taskId)
    expect(prompt).toContain("Details")
    expect(prompt).toContain("acknowledge_task")
    expect(prompt).not.toContain("assignmentId")

    const second = await createTask("Second")
    await expect(dispatch(second.taskId)).rejects.toThrow("active_execution")
    const peer = await createTask("Peer task")
    await expect(dispatch(peer.taskId, "Review", sessionOf("Dev"))).rejects.toThrow("unauthorized")
  })

  test("limits native PR waits to action-needed PR events before task completion", async () => {
    const url = "https://github.com/acme/widget/pull/42"
    const task = await createTask("Follow up on the pull request", {
      description: `Associated PR: ${url}`,
    })
    await dispatch(task.taskId)
    const prompt = prompts.get(sessionOf("Dev"))!

    expect(prompt).toContain("Only if this task has an associated GitHub PR or GitLab MR")
    expect(prompt).toContain('source "pr"')
    expect(prompt).toContain('args { url: "<PR/MR URL>" }')
    expect(prompt).toContain("On wake, inspect the PR/MR and continue this same execution")
    expect(prompt).toContain("the wake does not mutate Orchestra task state")
    expect(prompt).toContain("One wake ends the watch")
    expect(prompt).toContain("re-register only if it is still needed")
    expect(prompt).toContain("Do not wait merely for routine external review")
    expect(prompt).toContain("report_task")
    expect(prompt).toContain(url)
  })

  test("wait start rejects mismatched IDs and already-ready assignments", async () => {
    const task = await createTask("Already-ready task")
    await dispatch(task.taskId)
    const assignment = state().teamMembers.find(
      (member: any) => member.name === "Dev",
    ).assignment
    const args = {
      runId: state().teamRun.id,
      taskId: task.taskId,
      executionId: assignment.executionId,
    }
    const startBody = {
      v: 1,
      requestId: "wait-start-boundary",
      wait: {
        id: "orchestra/wait-boundary",
        type: "orchestra/dependency-ready",
        args,
        session: { id: sessionOf("Dev"), directory },
      },
    }

    for (const [key, value] of [
      ["runId", "RUN-other"],
      ["taskId", "TASK-other"],
      ["executionId", "EXEC-other"],
    ]) {
      const response = await waitRequest("/waits/start", {
        ...startBody,
        wait: {
          ...startBody.wait,
          args: { ...args, [key]: value },
        },
      })
      expect(await response.json()).toMatchObject({ ok: false })
    }

    const before = JSON.stringify(state())
    const ready = await waitRequest("/waits/start", startBody)
    expect(await ready.json()).toMatchObject({
      ok: false,
      error: "Dependencies are already ready; acknowledge the assignment.",
    })
    expect(JSON.stringify(state())).toBe(before)
  })

  test("wait checks fail closed on mismatched state and unavailable session", async () => {
    const prerequisite = await createTask("Prerequisite")
    const dependent = await createTask("Dependent")
    await call("add_dependency", {
      taskId: dependent.taskId,
      blockedByTaskId: prerequisite.taskId,
    })
    await dispatch(dependent.taskId)
    const assignment = state().teamMembers.find(
      (member: any) => member.name === "Dev",
    ).assignment
    const args = {
      runId: state().teamRun.id,
      taskId: dependent.taskId,
      executionId: assignment.executionId,
    }
    const start = await waitRequest("/waits/start", {
      v: 1,
      requestId: "wait-start-state",
      wait: {
        id: "orchestra/wait-state",
        type: "orchestra/dependency-ready",
        args,
        session: { id: sessionOf("Dev"), directory },
      },
    })
    const accepted = await start.json()
    expect(accepted.ok).toBe(true)
    const checkBody = {
      v: 1,
      requestId: "wait-check-state",
      waits: [{
        id: "orchestra/wait-state",
        type: "orchestra/dependency-ready",
        args,
        state: accepted.state,
      }],
    }
    const before = JSON.stringify(state())

    const mismatched = await waitRequest("/waits/check", {
      ...checkBody,
      waits: [{
        ...checkBody.waits[0],
        state: { ...accepted.state, executionId: "EXEC-other" },
      }],
    })
    expect(await mismatched.json()).toMatchObject({
      results: [{
        id: "orchestra/wait-state",
        fired: true,
        summary: expect.stringContaining("Manual review is required"),
      }],
    })
    expect(JSON.stringify(state())).toBe(before)

    sessions.delete(sessionOf("Dev"))
    const unavailable = await waitRequest("/waits/check", checkBody)
    expect(await unavailable.json()).toMatchObject({
      results: [{
        id: "orchestra/wait-state",
        fired: true,
        summary: expect.stringContaining("Manual review is required"),
      }],
    })
    expect(JSON.stringify(state())).toBe(before)
  })

  test("a partial prerequisite report does not release a dependency wait", async () => {
    const prerequisite = await createTask("Partial prerequisite")
    const dependent = await createTask("Blocked dependent")
    await call("add_dependency", {
      taskId: dependent.taskId,
      blockedByTaskId: prerequisite.taskId,
    })
    await dispatch(dependent.taskId)
    const assignment = state().teamMembers.find(
      (member: any) => member.name === "Dev",
    ).assignment
    const args = {
      runId: state().teamRun.id,
      taskId: dependent.taskId,
      executionId: assignment.executionId,
    }
    const startWait = await waitRequest("/waits/start", {
      v: 1,
      requestId: "wait-start-partial",
      wait: {
        id: "orchestra/wait-partial",
        type: "orchestra/dependency-ready",
        args,
        session: { id: sessionOf("Dev"), directory },
      },
    })
    const accepted = await startWait.json()
    expect(accepted.ok).toBe(true)

    await dispatch(prerequisite.taskId, "Review")
    await start(prerequisite.taskId, sessionOf("Review"))
    await report(prerequisite.taskId, "partial", sessionOf("Review"))

    const check = await waitRequest("/waits/check", {
      v: 1,
      requestId: "wait-check-partial",
      waits: [{
        id: "orchestra/wait-partial",
        type: "orchestra/dependency-ready",
        args,
        state: accepted.state,
      }],
    })
    expect(await check.json()).toMatchObject({
      results: [{ id: "orchestra/wait-partial", fired: false }],
    })
    expect(findTask(prerequisite.taskId).status).toBe("review")
    expect(findTask(dependent.taskId).status).toBe("doing")
    expect(executionsOf(dependent.taskId)[0].status).toBe("pending_ack")
  })

  test("a Domain Lead assigns the review handoff without routing through the TL", async () => {
    const task = await createTask("Implement OAuth", { assignee: "Dev" })
    await dispatch(task.taskId, "Dev")
    await start(task.taskId)
    await report(task.taskId, "completed", sessionOf("Dev"), {
      summary: "Implementation ready",
      filesModified: ["src/auth.ts"],
    })

    expect(findTask(task.taskId).status).toBe("review")
    expect(findTask(task.taskId)).not.toHaveProperty("assigneeMemberId")
    const review = await call("assign_review_task", {
      taskId: task.taskId,
      agent: "Reviewer",
    }, sessionOf("Review"))
    expect(review).toMatchObject({
      taskId: task.taskId,
      assignee: "R2",
      status: "pending_ack",
      taskStatus: "review",
      phase: "review",
    })
    expect(findTask(task.taskId).assigneeMemberId)
      .toBe(state().teamMembers.find((member: any) => member.name === "Reviewer").id)
    expect(prompts.get(sessionOf("Reviewer"))).toContain(
      "Review the completed work for this task",
    )
    expect(prompts.get(sessionOf("Reviewer"))).toContain("Implementation ready")

    const detail = await call("get_task", { taskId: task.taskId })
    expect(detail.task).toMatchObject({
      status: "review",
      assignee: { acronym: "R2", name: "Reviewer" },
    })
    await expect(call("review_task", {
      taskId: task.taskId,
      decision: "accept",
    }, sessionOf("Review"))).rejects.toThrow("active_execution")

    await start(task.taskId, sessionOf("Reviewer"))
    await report(task.taskId, "completed", sessionOf("Reviewer"), {
      summary: "Review passed",
    })
    expect(findTask(task.taskId).status).toBe("review")
    expect(findTask(task.taskId)).not.toHaveProperty("assigneeMemberId")
    const accepted = await call("review_task", {
      taskId: task.taskId,
      decision: "accept",
    }, sessionOf("Review"))
    expect(accepted.status).toBe("done")
  })

  test("keeps an attempt pending and never resends it", async () => {
    const task = await createTask("Risky dispatch")
    failPrompt = true
    const assigned = await dispatch(task.taskId)
    expect(assigned).toMatchObject({
      dispatchError: "prompt_failed",
    })
    expect(findTask(task.taskId).status).toBe("doing")
    expect(state().teamMembers[1].assignment.status).toBe("pending_ack")

    promptCounts.clear()
    await expect(dispatch(task.taskId)).rejects.toThrow("dispatch_pending")
    expect(promptCounts.size).toBe(0)

    const listed = await call("list_tasks", { status: "doing" })
    expect(listed.tasks[0]).not.toHaveProperty("dispatch")
    const detail = await call("get_task", { taskId: task.taskId })
    expect(detail).not.toHaveProperty("dispatch")
  })

  test("starts an execution and refuses unresolved dependencies", async () => {
    const first = await createTask("Prerequisite")
    const second = await createTask("Dependent")
    await call("add_dependency", {
      taskId: second.taskId,
      blockedByTaskId: first.taskId,
    })
    await dispatch(second.taskId)
    const before = JSON.stringify(state())
    const refused = await start(second.taskId)
    expect(refused).toMatchObject({
      recorded: false,
      reason: "dependencies_unresolved",
      blockedBy: [first.taskId],
    })
    expect(JSON.stringify(state())).toBe(before)
    expect(state().teamMembers[1].assignment.status).toBe("pending_ack")
    expect(executionsOf(second.taskId)[0].status).toBe("pending_ack")

    const blocked = await call(
      "acknowledge_task",
      { taskId: second.taskId, status: "blocked", summary: "Waiting for prerequisite" },
      sessionOf("Dev"),
    )
    expect(blocked).toMatchObject({ recorded: true, status: "blocked" })
    expect(findTask(second.taskId).status).toBe("doing")
    expect(executionsOf(second.taskId)[0].status).toBe("interrupted")
    const listedBlocked = await call("list_tasks", { status: "doing" })
    expect(listedBlocked.tasks
      .find((task: { id: string }) => task.id === second.taskId).blocked)
      .toBe(true)
  })

  test("wait start authorizes only the assigned pending execution and checks canonical readiness", async () => {
    const prerequisite = await createTask("Prerequisite")
    const dependent = await createTask("Dependent")
    await call("add_dependency", {
      taskId: dependent.taskId,
      blockedByTaskId: prerequisite.taskId,
    })
    await dispatch(dependent.taskId)
    const dependencyWaitPrompt = prompts.get(sessionOf("Dev"))!
    expect(dependencyWaitPrompt).toContain("wait.start")
    expect(dependencyWaitPrompt).toContain('"orchestra/dependency-ready"')
    expect(dependencyWaitPrompt).toContain(`runId: "${state().teamRun.id}"`)
    expect(dependencyWaitPrompt).toContain(`taskId: "${dependent.taskId}"`)
    expect(dependencyWaitPrompt).toContain("end this turn")
    expect(dependencyWaitPrompt).toContain("before acknowledging started")
    expect(dependencyWaitPrompt).not.toContain("concrete action")
    expect(dependencyWaitPrompt).not.toContain("Acknowledge as blocked")
    const executionId = state().teamMembers.find(
      (member: any) => member.name === "Dev",
    ).assignment.executionId
    const args = {
      runId: state().teamRun.id,
      taskId: dependent.taskId,
      executionId,
    }
    const startBody = {
      v: 1,
      requestId: "wait-start",
      wait: {
        id: "orchestra/wait-1",
        type: "orchestra/dependency-ready",
        args,
        session: { id: sessionOf("Dev"), directory },
      },
    }

    const denied = await waitRequest("/waits/start", {
      ...startBody,
      wait: { ...startBody.wait, session: { id: sessionOf("Out"), directory } },
    })
    expect(await denied.json()).toMatchObject({ ok: false })

    const started = await waitRequest("/waits/start", startBody)
    const accepted = await started.json()
    expect(accepted).toMatchObject({
      ok: true,
      state: { runId: args.runId, taskId: args.taskId, executionId },
      label: `Task ${dependent.taskId}`,
    })
    const checkBody = {
      v: 1,
      requestId: "wait-check",
      waits: [{
        id: "orchestra/wait-1",
        type: "orchestra/dependency-ready",
        args,
        state: accepted.state,
      }],
    }
    const blocked = await waitRequest("/waits/check", checkBody)
    expect(await blocked.json()).toMatchObject({
      results: [{ id: "orchestra/wait-1", fired: false }],
    })

    await dispatch(prerequisite.taskId, "Review")
    await start(prerequisite.taskId, sessionOf("Review"))
    await report(prerequisite.taskId, "completed", sessionOf("Review"))
    await call("assign_review_task", {
      taskId: prerequisite.taskId,
      agent: "Reviewer",
    }, sessionOf("Review"))
    await start(prerequisite.taskId, sessionOf("Reviewer"))
    await report(prerequisite.taskId, "completed", sessionOf("Reviewer"))
    await call("review_task", {
      taskId: prerequisite.taskId,
      decision: "accept",
    })
    const ready = await waitRequest("/waits/check", checkBody)
    expect(await ready.json()).toMatchObject({
      results: [{ id: "orchestra/wait-1", fired: true }],
    })
    const replayedWake = await waitRequest("/waits/check", checkBody)
    expect(await replayedWake.json()).toMatchObject({
      results: [{ id: "orchestra/wait-1", fired: true }],
    })
    await start(dependent.taskId)
    const duplicateWake = await waitRequest("/waits/check", checkBody)
    expect(await duplicateWake.json()).toMatchObject({
      results: [{ id: "orchestra/wait-1", fired: true }],
    })
    expect(executionsOf(dependent.taskId)).toHaveLength(1)

    const interrupted = await call("interrupt_task", {
      taskId: dependent.taskId,
      reason: "Manual recovery",
    })
    expect(interrupted.status).toBe("doing")
    const stale = await waitRequest("/waits/check", checkBody)
    expect(await stale.json()).toMatchObject({
      results: [{ id: "orchestra/wait-1", fired: true }],
    })

    const malformed = await waitRequest("/waits/check", { v: 1, waits: "bad" })
    expect(malformed.status).toBe(400)

    const cancelledPrerequisite = await createTask("Cancelled prerequisite")
    const cancelledDependent = await createTask("Cancelled dependency wait")
    await call("add_dependency", {
      taskId: cancelledDependent.taskId,
      blockedByTaskId: cancelledPrerequisite.taskId,
    })
    await dispatch(cancelledDependent.taskId, "Out")
    const outMember = state().teamMembers.find(
      (member: any) => member.name === "Out",
    )
    const cancelledArgs = {
      runId: state().teamRun.id,
      taskId: cancelledDependent.taskId,
      executionId: outMember.assignment.executionId,
    }
    const cancelledStart = await waitRequest("/waits/start", {
      ...startBody,
      wait: {
        ...startBody.wait,
        id: "orchestra/wait-cancelled",
        args: cancelledArgs,
        session: { id: sessionOf("Out"), directory },
      },
    })
    const cancelledAccepted = await cancelledStart.json()
    await call("cancel_task", {
      taskId: cancelledPrerequisite.taskId,
      reason: "Prerequisite withdrawn",
    })
    const refusedCancelledWait = await waitRequest("/waits/start", {
      ...startBody,
      wait: {
        ...startBody.wait,
        id: "orchestra/wait-cancelled-refused",
        args: cancelledArgs,
        session: { id: sessionOf("Out"), directory },
      },
    })
    expect(await refusedCancelledWait.json()).toMatchObject({
      ok: false,
      error: expect.stringContaining("prerequisite was cancelled"),
    })
    const cancelledCheck = await waitRequest("/waits/check", {
      v: 1,
      requestId: "wait-cancelled-check",
      waits: [{
        id: "orchestra/wait-cancelled",
        type: "orchestra/dependency-ready",
        args: cancelledArgs,
        state: cancelledAccepted.state,
      }],
    })
    expect(await cancelledCheck.json()).toMatchObject({
      results: [{ id: "orchestra/wait-cancelled", fired: true }],
    })
    const malformedState = await waitRequest("/waits/check", {
      v: 1,
      requestId: "wait-malformed-state",
      waits: [{
        id: "orchestra/wait-cancelled",
        type: "orchestra/dependency-ready",
        args: cancelledArgs,
        state: [],
      }],
    })
    expect(await malformedState.json()).toMatchObject({
      results: [{ id: "orchestra/wait-cancelled", fired: true }],
    })
  })

  test("starts, reports partially, and repeats the report idempotently", async () => {
    const task = await createTask("Report work")
    await dispatch(task.taskId)
    const started = await start(task.taskId)
    expect(started).toMatchObject({ recorded: true, taskStatus: "doing" })
    expect(executionsOf(task.taskId)[0].status).toBe("started")
    const afterAck = await call("get_task", { taskId: task.taskId })
    expect(afterAck.execution.status).toBe("started")

    prompts.clear()
    promptCounts.clear()
    const first = await report(task.taskId, "partial", sessionOf("Dev"), {
      filesModified: ["src/index.ts"],
      tests: [{ name: "bun test", result: "passed" }],
      references: ["abc1234"],
    })
    expect(first).toMatchObject({
      taskStatus: "review",
      assignmentStatus: "completed",
      idempotent: false,
    })
    expect(findTask(task.taskId).status).toBe("review")
    expect(executionsOf(task.taskId)[0]).toMatchObject({ status: "concluded" })
    expect(executionsOf(task.taskId)[0].report).toMatchObject({
      outcome: "partial",
      filesModified: ["src/index.ts"],
    })
    expect(syntheticMessages).toEqual([{
      sessionID: "main",
      text: `Orchestra task ${task.taskId} report recorded (outcome: partial).`,
    }])

    const repeated = await report(task.taskId, "partial", sessionOf("Dev"), {
      filesModified: ["src/index.ts"],
      tests: [{ name: "bun test", result: "passed" }],
      references: ["abc1234"],
    })
    expect(repeated.idempotent).toBe(true)
    expect(syntheticMessages).toHaveLength(1)

    await expect(report(task.taskId, "completed")).rejects.toThrow("report_conflict")
  })

  test("notifies the assigner without duplicating report details", async () => {
    const task = await createTask("Report wording")
    await dispatch(task.taskId)
    await start(task.taskId)
    prompts.clear()
    await report(task.taskId, "partial")
    const partialNotice = syntheticMessages.at(-1)!
    expect(partialNotice.text).toContain(`Orchestra task ${task.taskId}`)
    expect(partialNotice.text).toContain("outcome: partial")
    expect(partialNotice.text).not.toContain("partial summary")
    expect(partialNotice.text).not.toContain("review_task")
    expect(prompts.has("main")).toBe(false)

    const completed = await createTask("Completed wording")
    await dispatch(completed.taskId)
    await start(completed.taskId)
    prompts.clear()
    await report(completed.taskId, "completed")
    const completedNotice = syntheticMessages.at(-1)!
    expect(completedNotice.text).toContain(`Orchestra task ${completed.taskId}`)
    expect(completedNotice.text).toContain("outcome: completed")
    expect(completedNotice.text).not.toContain("completed summary")
    expect(completedNotice.text).not.toContain("review_task")

    const blocked = await createTask("Blocked wording")
    await dispatch(blocked.taskId)
    prompts.clear()
    await call(
      "acknowledge_task",
      { taskId: blocked.taskId, status: "blocked", summary: "No input" },
      sessionOf("Dev"),
    )
    const blockedNotice = prompts.get("main")!
    expect(blockedNotice).toContain("closed as interrupted")
    expect(blockedNotice).toContain("cancel_task")
    expect(blockedNotice).not.toContain("interrupt_task")
  })

  test("accepts only after a completed report and scopes review authority", async () => {
    const task = await createTask("Review me")
    await dispatch(task.taskId)
    await start(task.taskId)
    await report(task.taskId, "partial")

    await expect(call("review_task", { taskId: task.taskId, decision: "accept" }))
      .rejects.toThrow("invalid_transition")
    await expect(call("review_task", {
      taskId: task.taskId,
      decision: "rework",
      summary: "Not reviewable",
    }, sessionOf("Dev"))).rejects.toThrow("unauthorized")

    const reworked = await call("review_task", {
      taskId: task.taskId,
      decision: "rework",
      summary: "Finish the tests",
    }, sessionOf("Review"))
    expect(reworked).toMatchObject({ status: "doing", review: "reworked" })
  })

  test("interrupts, cancels, and restricts deletion", async () => {
    const task = await createTask("Recover me")
    await dispatch(task.taskId)
    await expect(call("cancel_task", { taskId: task.taskId, reason: "stale" }))
      .rejects.toThrow("active_execution")
    const interrupted = await call("interrupt_task", {
      taskId: task.taskId,
      reason: "Session lost",
    })
    expect(interrupted).toMatchObject({ status: "doing", interrupted: true })
    expect(findTask(task.taskId).status).toBe("doing")
    expect(state().teamMembers[1].assignment.status).toBe("blocked")

    const cancelled = await call("cancel_task", {
      taskId: task.taskId,
      reason: "No longer needed",
    })
    expect(cancelled).toMatchObject({ status: "cancelled" })
    await expect(call("delete_task", { taskId: task.taskId }))
      .rejects.toThrow("invalid_transition")

    const disposable = await createTask("Disposable")
    await expect(call("delete_task", { taskId: disposable.taskId }, sessionOf("Review")))
      .rejects.toThrow("unauthorized")
    const deleted = await call("delete_task", { taskId: disposable.taskId })
    expect(deleted.deleted).toBe(true)
    expect(findTask(disposable.taskId)).toBeUndefined()

    const blocker = await createTask("Blocker")
    const blocked = await createTask("Blocked")
    await call("add_dependency", {
      taskId: blocked.taskId,
      blockedByTaskId: blocker.taskId,
    })
    await expect(call("delete_task", { taskId: blocker.taskId }))
      .rejects.toThrow("invalid_transition")
  })

  test("rejects dependency self-edges, duplicates, and cycles", async () => {
    const a = await createTask("A")
    const b = await createTask("B")
    await expect(call("add_dependency", {
      taskId: a.taskId,
      blockedByTaskId: a.taskId,
    })).rejects.toThrow("dependency_self")
    await call("add_dependency", { taskId: b.taskId, blockedByTaskId: a.taskId })
    await expect(call("add_dependency", {
      taskId: b.taskId,
      blockedByTaskId: a.taskId,
    })).rejects.toThrow("duplicate_id")
    await expect(call("add_dependency", {
      taskId: a.taskId,
      blockedByTaskId: b.taskId,
    })).rejects.toThrow("dependency_cycle")
    const removed = await call("remove_dependency", {
      taskId: b.taskId,
      blockedByTaskId: a.taskId,
    })
    expect(removed.removed).toBe(true)
  })

  test("blocks completion while a task is non-terminal", async () => {
    const task = await createTask("Unfinished")
    await expect(call("complete_team", {})).rejects.toThrow("todo, doing, or review")
    expect(permissionCalls).toBe(0)
    await call("cancel_task", { taskId: task.taskId, reason: "Dropped" })
    permissionCalls = 0
    const closed = await tools.complete_team.execute({}, { sessionID: "main" })
    expect(closed.content).toContain("Team closed")
    expect(permissionCalls).toBe(1)
  })
})
