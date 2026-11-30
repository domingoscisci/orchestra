import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import {
  initialVisibleTaskCount, nextVisibleTaskCount, renderBoard, sortTasks,
  updateTaskRuntimes, type BoardViewInput,
} from "../panel/board-view"
import type { BoardState, BoardTask, TaskDetail } from "../panel/board"
import type { MemberAssignmentView } from "../panel/assignments"

const NOW = Date.parse("2026-11-27T12:00:00.000Z")
const ID = "TASK-a81f2c"

function task(overrides: Partial<BoardTask> = {}): BoardTask {
  return {
    id: ID,
    title: "Define the event schema",
    status: "todo",
    assignee: { acronym: "WA", name: "Workflow Architect" },
    blocked: false,
    dependsOn: [],
    createdAt: "2026-11-20T10:00:00.000Z",
    updatedAt: "2026-11-27T11:48:00.000Z",
    ...overrides,
  }
}

function state(
  tasks: BoardTask[] = [],
  overrides: Partial<BoardState> = {},
): BoardState {
  return {
    activeTeamId: "team-1",
    sessionTeamActive: true,
    run: "run-1",
    tasks,
    members: [],
    truncated: false,
    tasksTruncated: false,
    boardError: null,
    boardErrorAlert: false,
    ...overrides,
  }
}

function render(overrides: Partial<BoardViewInput> = {}) {
  return renderBoard({
    state: state(),
    openTaskId: null,
    detail: null,
    detailFailed: false,
    now: NOW,
    ...overrides,
  })
}

const detail: TaskDetail = {
  ...task({ status: "doing" }),
  description: "Model the board records.",
  execution: { id: "EXEC-4d2e91", status: "started" },
  dependencies: [{ id: "TASK-93bd10", title: "Document review", status: "review" }],
  report: {
    outcome: "completed",
    summary: "Persistence and reads land together.",
    filesModified: ["panel/board-view.ts"],
    tests: [
      { name: "bun test", result: "passed" },
      { name: "lint", result: "not_run" },
    ],
    references: ["https://example.com/pr/1"],
    submittedAt: "2026-11-27T11:50:00.000Z",
  },
}

const legacyMember: MemberAssignmentView = {
  acronym: "SD1",
  name: "Senior Developer 1",
  role: "senior-developer",
  liveStatus: "busy",
  assignment: {
    task: "Old free-text work without a task ID",
    status: "started",
    updatedAt: "2026-11-27T11:00:00.000Z",
  },
}

test("escapes untrusted task text instead of building elements", () => {
  const html = render({
    state: state([
      task({ title: '<img src=x onerror="alert(1)"> & "quotes" & \'apostrophes\'' }),
    ]),
  })
  expect(html).not.toContain("<img")
  expect(html).toContain(
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &quot;quotes&quot; &amp; &#39;apostrophes&#39;",
  )
})

test("escapes untrusted assignee, report and legacy text", () => {
  const html = render({
    state: state(
      [task()],
      { members: [{ ...legacyMember, name: "<script>x</script>" }] },
    ),
    openTaskId: ID,
    detail: {
      ...detail,
      assignee: { acronym: "<b>A</b>", name: "<i>N</i>" },
      report: { ...detail.report!, summary: "<svg onload=1>" },
    },
  })
  expect(html).not.toContain("<script>")
  expect(html).not.toContain("<svg")
  expect(html).not.toContain("<i>N</i>")
  expect(html).toContain("&lt;svg onload=1&gt;")
  expect(html).toContain("&lt;script&gt;x&lt;/script&gt;")
})

test("renders one board-level empty line and still renders every column", () => {
  const html = render()
  expect(html).toContain(
    "No tasks yet. Tasks appear when the Team Lead creates or assigns work.",
  )
  expect(html.match(/class="board-column"/g)?.length).toBe(4)
  expect(html).not.toContain("No tasks.")
})

test("renders the agent under the title and the live dot without a clock icon", () => {
  const html = render({
    state: state([
      task({
        status: "doing",
        executionStatus: "started",
        startedAt: "2026-11-27T11:59:00.000Z",
      }),
    ]),
  })
  expect(html).toContain('class="task-live-dot"')
  expect(html).toContain('class="task-runtime"')
  expect(html.indexOf('class="task-live-dot"')).toBeGreaterThan(
    html.indexOf('class="task-runtime"'),
  )
  expect(html).not.toContain("task-clock")
  expect(html).toContain('<span class="task-runtime-value">1 min</span></time>')
  expect(html).toContain('<code class="task-id">TASK-a81f2c</code>')
  expect(html).toContain("Workflow Architect")
  expect(html).toContain("(WA)")
  expect(html).toContain('class="task-title"')
  expect(html.indexOf('class="task-title"')).toBeLessThan(
    html.indexOf('class="task-assignee"'),
  )
  expect(html.indexOf('class="task-assignee"')).toBeLessThan(
    html.indexOf('class="task-last-date"'),
  )
})

test("updating elapsed time preserves the live dot and clock", () => {
  const value = { textContent: "1 min" }
  const runtime = {
    dataset: { startedAt: "2026-11-27T11:58:00.000Z" },
    textContent: "live dot and clock",
    querySelector: () => value,
  }
  const root = { querySelectorAll: () => [runtime] } as unknown as ParentNode

  updateTaskRuntimes(root, NOW)

  expect(value.textContent).toBe("2 min")
  expect(runtime.textContent).toBe("live dot and clock")
})

test("keeps the final elapsed duration on a stopped task", () => {
  const html = render({
    state: state([
      task({
        status: "done",
        assignee: null,
        startedAt: "2026-11-27T11:50:00.000Z",
        endedAt: "2026-11-27T11:55:00.000Z",
      }),
    ]),
  })
  expect(html).toContain('<span class="task-runtime-value">5 min</span></time>')
  expect(html).toContain('data-ended-at="2026-11-27T11:55:00.000Z"')
})

test("closed team is distinct from an empty active board", () => {
  const closed = render({ closed: true })
  expect(closed).toContain("Team closed. Activate a team to start a new board.")
  expect(closed).not.toContain("No tasks yet.")
  expect(closed).not.toContain('class="board-columns"')

  const empty = render()
  expect(empty).toContain("No tasks yet.")
  expect(empty).not.toContain("Team closed.")
})

test("renders tasks in all four columns plus cancelled and legacy", () => {
  const html = render({
    state: state(
      [
        task({ id: "TASK-000001", title: "Todo one", status: "todo" }),
        task({ id: "TASK-000002", title: "Doing one", status: "doing" }),
        task({ id: "TASK-000003", title: "Review one", status: "review" }),
        task({ id: "TASK-000004", title: "Done one", status: "done" }),
        task({ id: "TASK-000005", title: "Dropped", status: "cancelled" }),
      ],
      { members: [legacyMember] },
    ),
  })
  expect(html).toContain(
    '<h3 id="column-todo"><span class="board-dot board-dot--todo" aria-hidden="true"></span>To do <span class="count">1</span></h3>',
  )
  expect(html).toContain(
    '<h3 id="column-doing"><span class="board-dot board-dot--doing" aria-hidden="true"></span>In progress <span class="count">1</span></h3>',
  )
  expect(html).toContain(
    '<h3 id="column-review"><span class="board-dot board-dot--review" aria-hidden="true"></span>In review <span class="count">1</span></h3>',
  )
  expect(html).toContain(
    '<h3 id="column-done"><span class="board-dot board-dot--done" aria-hidden="true"></span>Done <span class="count">1</span></h3>',
  )
  expect(html).toContain(
    '<h3 id="column-cancelled" tabindex="-1"><span class="board-dot board-dot--cancelled" aria-hidden="true"></span>Cancelled <span class="count">1</span></h3>',
  )
  expect(html).toContain("Legacy assignments")
  expect(html).toContain("SD1 · Senior Developer 1")
  expect(html).toContain("Old free-text work without a task ID")
})

test("derives column counts from the received tasks", () => {
  const html = render({
    state: state([
      task({ id: "TASK-000001", status: "todo" }),
      task({ id: "TASK-000002", status: "todo" }),
      task({ id: "TASK-000003", status: "done" }),
    ]),
  })
  expect(html).toContain(
    '<h3 id="column-todo"><span class="board-dot board-dot--todo" aria-hidden="true"></span>To do <span class="count">2</span></h3>',
  )
  expect(html).toContain(
    '<h3 id="column-doing"><span class="board-dot board-dot--doing" aria-hidden="true"></span>In progress <span class="count">0</span></h3>',
  )
  expect(html).toContain(
    '<h3 id="column-done"><span class="board-dot board-dot--done" aria-hidden="true"></span>Done <span class="count">1</span></h3>',
  )
  expect(html).toContain('<p class="muted">No tasks.</p>')
})

test("blocked state has no visible badge on the task card", () => {
  const html = render({ state: state([task({ blocked: true })]) })
  expect(html).not.toContain('class="badge badge-blocked"')
  expect(html).toContain('<li class="task blocked">')
})

test("sorts each status category by updatedAt descending", () => {
  const html = render({
    state: state([
      task({ id: "TASK-000001", status: "todo", updatedAt: "2026-11-27T11:55:00.000Z" }),
      task({ id: "TASK-000002", status: "todo", updatedAt: "2026-11-27T11:10:00.000Z" }),
      task({
        id: "TASK-000003",
        status: "todo",
        blocked: true,
        updatedAt: "2026-11-27T11:59:00.000Z",
      }),
      task({ id: "TASK-000004", status: "doing", updatedAt: "2026-11-27T11:30:00.000Z" }),
      task({ id: "TASK-000005", status: "doing", updatedAt: "2026-11-27T11:58:00.000Z" }),
    ]),
  })
  const todo = html.slice(
    html.indexOf('id="column-todo"'),
    html.indexOf('id="column-doing"'),
  )
  const doing = html.slice(
    html.indexOf('id="column-doing"'),
    html.indexOf('id="column-review"'),
  )
  const order = [...todo.matchAll(/data-open="(TASK-\d+)"/g)]
    .map((match) => match[1])
  const doingOrder = [...doing.matchAll(/data-open="(TASK-\d+)"/g)]
    .map((match) => match[1])
  expect(order).toEqual(["TASK-000003", "TASK-000001", "TASK-000002"])
  expect(doingOrder).toEqual(["TASK-000005", "TASK-000004"])
})

test("dated ties and undated tasks retain their input order", () => {
  const tiedA = task({ id: "TASK-000001", updatedAt: "2026-11-27T11:30:00.000Z" })
  const tiedB = task({ id: "TASK-000002", updatedAt: "2026-11-27T11:30:00.000Z" })
  const missing = task({ id: "TASK-000003", updatedAt: undefined })
  const invalid = task({ id: "TASK-000004", updatedAt: "not-a-date" })
  expect(sortTasks([tiedA, tiedB, missing, invalid]).map((item) => item.id))
    .toEqual(["TASK-000001", "TASK-000002", "TASK-000003", "TASK-000004"])
})

test("missing and invalid timestamps remain visible after dated tasks", () => {
  const html = render({
    state: state([
      task({ id: "TASK-000001", updatedAt: undefined }),
      task({ id: "TASK-000002", updatedAt: "2026-11-27T11:30:00.000Z" }),
      task({ id: "TASK-000003", updatedAt: "not-a-date" }),
    ]),
  })
  const order = [...html.matchAll(/data-open="(TASK-\d+)"/g)]
    .map((match) => match[1])
  expect(order).toEqual(["TASK-000002", "TASK-000001", "TASK-000003"])
})

test("categories show five tasks initially and reveal more independently", () => {
  const doneTasks = Array.from({ length: 12 }, (_, index) =>
    task({
      id: `TASK-${String(index + 1).padStart(6, "0")}`,
      title: `Done ${index + 1}`,
      status: "done",
      updatedAt: new Date(NOW - index * 60_000).toISOString(),
    }),
  )
  const cancelledTasks = Array.from({ length: 7 }, (_, index) =>
    task({
      id: `TASK-${String(index + 20).padStart(6, "0")}`,
      title: `Cancelled ${index + 1}`,
      status: "cancelled",
    }),
  )
  const initial = render({
    state: state([...doneTasks, ...cancelledTasks]),
  })
  const doneInitial = initial.slice(
    initial.indexOf('id="column-done"'),
    initial.indexOf('id="column-cancelled"'),
  )
  expect([...doneInitial.matchAll(/data-open="TASK-/g)]).toHaveLength(5)
  expect(doneInitial).toContain(">Show more</button>")
  expect(initial).toContain(">Show more</button>")
  expect(initial).toContain('<span class="count">12</span>')

  const expanded = render({
    state: state([...doneTasks, ...cancelledTasks]),
    visibleTaskCounts: { done: 10, cancelled: 7 },
  })
  const doneExpanded = expanded.slice(
    expanded.indexOf('id="column-done"'),
    expanded.indexOf('id="column-cancelled"'),
  )
  expect([...doneExpanded.matchAll(/data-open="TASK-/g)]).toHaveLength(10)
  expect(doneExpanded).toContain(">Show more</button>")
  expect(doneExpanded).toContain("Show fewer tasks")
  expect(expanded).toContain(">Show more</button>")
  expect(expanded).toContain(
    'data-hide-tasks="done" aria-controls="board-list-done">Show fewer tasks',
  )
  expect(expanded).toContain(
    'data-hide-tasks="cancelled" aria-controls="board-list-cancelled">Show fewer tasks',
  )

  const collapsed = render({
    state: state([...doneTasks, ...cancelledTasks]),
    visibleTaskCounts: { done: 5 },
  })
  const doneCollapsed = collapsed.slice(
    collapsed.indexOf('id="column-done"'),
    collapsed.indexOf('id="column-cancelled"'),
  )
  expect([...doneCollapsed.matchAll(/data-open="TASK-/g)]).toHaveLength(5)
  expect(doneCollapsed).toContain(">Show more</button>")
  expect(doneCollapsed).not.toContain("Show fewer tasks")
})

test("show-more reveals bounded blocks and stops at the total", () => {
  expect(initialVisibleTaskCount(12)).toBe(5)
  expect(initialVisibleTaskCount(3)).toBe(3)
  expect(nextVisibleTaskCount(5, 12)).toBe(10)
  expect(nextVisibleTaskCount(10, 12)).toBe(12)
  expect(nextVisibleTaskCount(12, 12)).toBe(12)
})

test("the open card renders every detail row", () => {
  const html = render({
    state: state([task({ status: "doing" })]),
    openTaskId: ID,
    detail,
  })
  expect(html).toContain('aria-expanded="true"')
  expect(html).toContain(`id="detail-${ID}"`)
  expect(html).toContain('role="region"')
  expect(html).toContain("<dt>Assignee</dt><dd>Workflow Architect · WA</dd>")
  expect(html).toContain("<dt>Status</dt><dd>In progress</dd>")
  expect(html).toContain(
    '<dt class="task-dependencies-label">Dependencies</dt>\n          <dd class="task-dependencies-list"><ul class="task-dependencies">',
  )
  expect(html).toContain(
    "<li><code>TASK-93bd10</code> Document review (In review)</li>",
  )
  expect(html.indexOf('class="task-dependencies-label"')).toBeLessThan(
    html.indexOf("<li><code>TASK-93bd10</code>"),
  )
  expect(html).toContain(
    '<dt class="task-report-label">Latest report</dt>\n          <dd class="task-report-details"><dl class="task-report">',
  )
  expect(html.indexOf('class="task-report-label"')).toBeLessThan(
    html.indexOf("<dt>Outcome</dt>"),
  )
  expect(html).toContain("<code>EXEC-4d2e91</code> In progress")
  expect(html).toContain("<dt>Outcome</dt><dd>Completed</dd>")
  expect(html).toContain("Persistence and reads land together.")
  expect(html).toContain("<li>panel/board-view.ts</li>")
  expect(html).toContain("<li>bun test — Passed</li>")
  expect(html).toContain("<li>lint — Not run</li>")
  expect(html).toContain("<li>https://example.com/pr/1</li>")
  expect(html).not.toContain("<a ")
  expect(html).toContain("<dt>Submitted</dt><dd>11/27/2026, 11:50:00 AM</dd>")
})

test("a failed detail keeps the card fields and drops the rows", () => {
  const html = render({
    state: state([task()]),
    openTaskId: ID,
    detailFailed: true,
  })
  expect(html).toContain("The task detail could not be read.")
  expect(html).toContain(ID)
  expect(html).toContain("Define the event schema")
  expect(html).not.toContain("Latest report")
  expect(html).not.toContain("No active execution")
})

test("an empty section shows None for dependencies and no execution", () => {
  const html = render({
    state: state([task()]),
    openTaskId: ID,
    detail: { ...detail, dependencies: [], execution: null, report: null },
  })
  expect(html).toContain(
    '<dt class="task-dependencies-label">Dependencies</dt>\n          <dd class="task-dependencies-list">None</dd>',
  )
  expect(html).toContain("<dt>Current execution</dt><dd>No active execution</dd>")
  expect(html).toContain(
    '<dt class="task-report-label">Latest report</dt>\n          <dd class="task-report-details">No report yet.</dd>',
  )
})

test("an unassigned task says Unassigned", () => {
  const html = render({
    state: state([task({ assignee: null })]),
    openTaskId: ID,
    detail: { ...detail, assignee: null },
  })
  expect(html).toContain("<dt>Assignee</dt><dd>Unassigned</dd>")
})

test("description appears under title only while the task is expanded", () => {
  const closed = render({ state: state([task()]) })
  expect(closed).not.toContain("task-description-preview")
  expect(closed).not.toContain(detail.description)
  expect(closed).toContain('<span>Updated</span>')

  const opened = render({
    state: state([task()]),
    openTaskId: ID,
    detail,
  })
  const descriptionAt = opened.indexOf("task-description-preview")
  const actionsAt = opened.indexOf("task-detail-actions")
  expect(descriptionAt).toBeGreaterThan(opened.indexOf('class="task-open"'))
  expect(descriptionAt).toBeLessThan(actionsAt)
  expect(opened).toContain(detail.description)
  expect(opened).not.toContain("<dt>Description</dt>")
  expect(opened).toContain("<dt>Created</dt>")
  expect(opened).toContain("<dt>Updated</dt>")
  expect(opened).not.toContain("task-last-date")
})

test("a closed task labels its newest timestamp as created or updated", () => {
  const createdIsNewest = render({
    state: state([task({
      createdAt: "2026-11-27T11:48:00.000Z",
      updatedAt: "2026-11-20T10:00:00.000Z",
    })]),
  })
  expect(createdIsNewest).toContain('<span>Created</span>')

  const noDate = render({
    state: state([task({ createdAt: undefined, updatedAt: undefined })]),
  })
  expect(noDate).not.toContain("task-last-date")
})

test("the closed-card timestamp stops at minute precision", () => {
  const html = render({ state: state([task()]) })
  const cardDate = html.match(/<time class="task-last-date"[^>]*>(.*?)<\/time>/)?.[1]
  expect(cardDate).toBeDefined()
  expect(cardDate).not.toMatch(/\d{1,2}:\d{2}:\d{2}/)
})

test("assignee sits under the title with its frontmatter color and runtime has no clock icon", () => {
  const html = render({
    state: state([task({
      status: "doing",
      assignee: {
        acronym: "WA",
        name: "Workflow Architect",
        color: "#aabbcc",
      },
      executionStatus: "started",
      startedAt: "2026-11-27T11:58:00.000Z",
    })]),
  })
  const titleAt = html.indexOf('class="task-title"')
  const assigneeAt = html.indexOf('class="task-assignee"')
  const dateAt = html.indexOf('class="task-last-date"')
  expect(titleAt).toBeGreaterThan(-1)
  expect(titleAt).toBeLessThan(assigneeAt)
  expect(assigneeAt).toBeLessThan(dateAt)
  expect(html).toContain(
    'class="task-assignee-dot" aria-hidden="true" style="background-color:#aabbcc"',
  )
  expect(html).toContain('class="task-live-dot"')
  expect(html).not.toContain("task-clock")
})

test("review task pulses only after the reviewer execution starts", () => {
  const activeReview = render({
    state: state([task({
      status: "review",
      reportOutcome: "completed",
      executionStatus: "started",
      startedAt: "2026-11-27T11:58:00.000Z",
    })]),
  })
  expect(activeReview).toContain('class="task-live-dot"')

  const waitingForReview = render({
    state: state([task({ status: "review", reportOutcome: "completed" })]),
  })
  expect(waitingForReview).not.toContain('class="task-live-dot"')
})

test("assignee theme colors resolve to the panel palette", () => {
  const html = render({
    state: state([task({
      assignee: {
        acronym: "WA",
        name: "Workflow Architect",
        color: "success",
      },
    })]),
  })
  expect(html).toContain(
    'style="background-color:var(--status-success, #7db84e)"',
  )
})

test("the closed card shows a distinct icon for the latest report outcome", () => {
  for (const [outcome, label] of [
    ["completed", "Completed"],
    ["partial", "Partial"],
    ["blocked", "Blocked"],
  ] as const) {
    const html = render({
      state: state([task({ reportOutcome: outcome })]),
    })
    expect(html).toContain(
      `<span class="task-outcome task-outcome--${outcome}" title="Latest report: ${label}" aria-hidden="true">`,
    )
    expect(html).toContain(`latest report ${label.toLowerCase()}`)
    expect(html.indexOf('class="task-last-date"')).toBeLessThan(
      html.indexOf(`class="task-outcome task-outcome--${outcome}"`),
    )
  }
  const noReport = render({ state: state([task()]) })
  expect(noReport).not.toContain("task-outcome")
})

test("dependency icon appears only for dependent tasks and is announced accessibly", () => {
  const withoutDependency = render({ state: state([task()]) })
  expect(withoutDependency).not.toContain("task-dependency-icon")

  const withDependency = render({
    state: state([task({ dependsOn: ["TASK-93bd10"] })]),
  })
  expect(withDependency).toContain('class="task-dependency-icon"')
  expect(withDependency).toContain('aria-label="Task TASK-a81f2c: Define the event schema, To do, assigned to WA, has dependencies"')
  expect(withDependency).not.toContain("TASK-93bd10")
})

test("the copy control is outside the open button and the card has one tab stop", () => {
  const html = render({
    state: state([task()]),
    openTaskId: ID,
    detail,
  })
  const openAt = html.indexOf('class="task-open"')
  const buttonEnd = html.indexOf("</button>", openAt)
  const copyAt = html.indexOf(`data-copy="${ID}"`)
  expect(openAt).toBeGreaterThan(-1)
  expect(copyAt).toBeGreaterThan(buttonEnd)
  expect(html.slice(openAt, buttonEnd)).not.toContain("data-copy")
  expect(html.slice(openAt, buttonEnd)).not.toContain("<button")
  expect(html).toContain(
    `<button type="button" class="task-copy" data-copy="${ID}">Copy task ID</button>`,
  )
  // Open, copy and close: the copy control is a sibling, and close is a
  // second control on the same task so a pointer user can dismiss the detail.
  expect(html.match(/<button/g)?.length).toBe(3)
  expect(html).toContain(
    `<button type="button" class="task-copy" data-open="${ID}" aria-label="Close task detail">Close</button>`,
  )
  expect(html).toContain(
    `<div class="task-detail-actions">\n        <button type="button" class="task-copy" data-copy="${ID}">`,
  )
})

test("task IDs are text labels and detail controls have breathing room", async () => {
  const html = await readFile(new URL("../panel/index.html", import.meta.url), "utf8")
  const taskIdStyle = html.match(/\.task-id \{([^}]+)\}/)?.[1] ?? ""
  expect(taskIdStyle).toContain("font:")
  expect(taskIdStyle).not.toContain("border:")
  expect(taskIdStyle).not.toContain("border-radius:")
  expect(html).toContain('.task-id::before { color:')
  expect(html).toContain(".task-detail-actions { display: flex; gap:")
  expect(html).toContain("margin: .6rem .05rem .65rem")
  expect(html).toContain("padding-left: .9em; list-style: disc outside")
  expect(html).toContain(
    ".task-detail dt.task-report-label, .task-detail dd.task-report-details { grid-column: 1 / -1; }",
  )
  expect(html).toContain(
    ".task-report ul { margin: 0; padding-left: 0; list-style: disc outside; }",
  )
})

test("a closed card has one tab stop and no detail region", () => {
  const html = render({ state: state([task()]) })
  expect(html.match(/<button/g)?.length).toBe(1)
  expect(html).not.toContain("data-copy")
  expect(html).not.toContain('role="region"')
  expect(html).toContain('aria-expanded="false"')
})

test("cards do not place a last-updated age below the assignee", () => {
  const html = render({ state: state([task()]) })
  expect(html).not.toContain("task-age")
  expect(html).not.toContain(" min ago")
})

test("banners report truncation and only the alerting error gets role=alert", () => {
  const html = render({
    state: state([task()], {
      tasksTruncated: true,
      truncated: true,
      boardError: "The task board could not be read.",
      boardErrorAlert: true,
    }),
  })
  expect(html).toContain(
    "Some tasks are not shown. The board is incomplete.",
  )
  expect(html).toContain("Some team members are not shown.")
  expect(html).toContain('<p class="error board-banner" role="alert">The task board could not be read.</p>')
  const quiet = render({
    state: state([task()], { boardError: "Stale snapshot." }),
  })
  expect(quiet).toContain('<p class="error board-banner">Stale snapshot.</p>')
  expect(quiet).not.toContain('role="alert"')
})

test("banners come before the columns and the empty line before them", () => {
  const html = render({ state: state([], { tasksTruncated: true }) })
  const bannerAt = html.indexOf("The board is incomplete.")
  const emptyAt = html.indexOf("No tasks yet.")
  const columnsAt = html.indexOf('class="board-columns"')
  expect(bannerAt).toBeGreaterThan(-1)
  expect(bannerAt).toBeLessThan(emptyAt)
  expect(emptyAt).toBeLessThan(columnsAt)
})

test("cancelled tasks are read-only and never open a detail", () => {
  const html = render({
    state: state([task({ id: "TASK-02be66", status: "cancelled" })]),
    openTaskId: "TASK-02be66",
    detail,
  })
  expect(html).toContain("TASK-02be66")
  expect(html).not.toContain("data-open")
  expect(html).not.toContain("data-copy")
  expect(html).not.toContain('role="region"')
  expect(html).not.toContain("<button")
})

test("the legacy section is omitted when no legacy assignment is active", () => {
  expect(render()).not.toContain("Legacy assignments")
  const html = render({
    state: state([], {
      members: [
        legacyMember,
        {
          ...legacyMember,
          acronym: "TW",
          assignment: { task: "Finished work", status: "completed" },
        },
      ],
    }),
  })
  expect(html).toContain("Legacy assignments")
  expect(html).toContain("These assignments predate task IDs.")
  expect(html).toContain('<span class="badge">Assignment · In progress</span>')
  expect(html).not.toContain("Finished work")
})

test("never shows priority, My tasks or Workstream text", () => {
  const html = render({
    state: state(
      [
        task({ id: "TASK-000001", status: "todo" }),
        task({ id: "TASK-000002", status: "doing", blocked: true }),
        task({ id: "TASK-000003", status: "review" }),
        task({ id: "TASK-000004", status: "done" }),
        task({ id: "TASK-000005", status: "cancelled" }),
      ],
      { members: [legacyMember] },
    ),
    openTaskId: "TASK-000002",
    detail: { ...detail, id: "TASK-000002" },
  })
  expect(html).not.toMatch(/priority/i)
  expect(html).not.toMatch(/my tasks/i)
  expect(html).not.toMatch(/workstream/i)
})
