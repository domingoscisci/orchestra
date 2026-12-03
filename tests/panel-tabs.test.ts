import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import {
  PANEL_TABS, panelTabForKey, panelTabState,
} from "../panel/tabs"

test("the tab state exposes one selected and tabbable tab", () => {
  expect(PANEL_TABS).toEqual(["team", "tasks"])
  expect(panelTabState("team", "team")).toEqual({
    selected: true, tabIndex: 0,
  })
  expect(panelTabState("team", "tasks")).toEqual({
    selected: false, tabIndex: -1,
  })
  expect(panelTabState("tasks", "tasks")).toEqual({
    selected: true, tabIndex: 0,
  })
  expect(panelTabState("tasks", "team")).toEqual({
    selected: false, tabIndex: -1,
  })
})

test("arrow keys wrap; Home and End select the first and last tab", () => {
  expect(panelTabForKey("team", "ArrowRight")).toBe("tasks")
  expect(panelTabForKey("tasks", "ArrowRight")).toBe("team")
  expect(panelTabForKey("tasks", "ArrowLeft")).toBe("team")
  expect(panelTabForKey("team", "ArrowLeft")).toBe("tasks")
  expect(panelTabForKey("tasks", "Home")).toBe("team")
  expect(panelTabForKey("team", "End")).toBe("tasks")
  expect(panelTabForKey("team", "Enter")).toBeNull()
  expect(panelTabForKey("team", "Tab")).toBeNull()
})

test("the Team and Tasks panels contain their own content exactly once", async () => {
  const panel = await readFile(new URL("../panel/main.ts", import.meta.url), "utf8")
  expect(panel.match(/role="tablist"/g)?.length).toBe(1)
  expect(panel.match(/role="tab" data-panel-tab=/g)?.length).toBe(2)
  expect(panel.match(/role="tabpanel"/g)?.length).toBe(2)

  const teamStart = panel.indexOf('<section id="panel-team"')
  const tasksStart = panel.indexOf('<section id="panel-tasks"')
  const templateEnd = panel.indexOf("`", tasksStart)
  const teamMarkup = panel.slice(teamStart, tasksStart)
  const tasksMarkup = panel.slice(tasksStart, templateEnd)

  for (const text of [
    "＋ New team", "Saved teams", "data-audit", "Sensitive operations",
  ]) expect(teamMarkup).toContain(text)
  expect(teamMarkup).not.toContain("data-assignments")
  expect(tasksMarkup).toContain("data-assignments")
  expect(tasksMarkup).toContain("data-board-status")
  expect(tasksMarkup).not.toContain("data-audit")
})

test("Tasks caches the no-team message separately from a rendered board", async () => {
  const panel = await readFile(new URL("../panel/main.ts", import.meta.url), "utf8")
  const draw = panel.slice(panel.indexOf("function drawBoard()"), panel.indexOf("function announce("))
  expect(draw).toContain("!sessionTeamActive && !activeTeamId && !closed && !boardError")
  expect(draw).toContain('if (boardNode === target && boardKey === "no-team") return')
  expect(draw).toContain("No active team. Tasks will appear here once a team is active and work is assigned.")
  expect(draw).toContain('boardKey = "no-team"')
})

test("tab selection changes visibility and focus without replacing either panel", async () => {
  const panel = await readFile(new URL("../panel/main.ts", import.meta.url), "utf8")
  const start = panel.indexOf("function selectPanelTab")
  const end = panel.indexOf("function bindPanelTabs", start)
  const select = panel.slice(start, end)
  expect(select).toContain('button.setAttribute("aria-selected"')
  expect(select).toContain("button.tabIndex = state.tabIndex")
  expect(select).toContain("panel.hidden = !state.selected")
  expect(select).toContain("if (state.selected && focus) button.focus()")
  expect(select).not.toContain("innerHTML")
})

test("tabs use the expected accessible relationships and native activation", async () => {
  const panel = await readFile(new URL("../panel/main.ts", import.meta.url), "utf8")
  expect(panel).toContain('role="tablist" aria-label="Team workspace"')
  expect(panel).toContain('id="tab-team" role="tab" data-panel-tab="team"')
  expect(panel).toContain('aria-controls="panel-team"')
  expect(panel).toContain('id="panel-team" role="tabpanel" aria-labelledby="tab-team"')
  expect(panel).toContain('id="tab-tasks" role="tab" data-panel-tab="tasks"')
  expect(panel).toContain('aria-controls="panel-tasks"')
  expect(panel).toContain('id="panel-tasks" role="tabpanel" aria-labelledby="tab-tasks"')
  expect(panel).toContain('data-tab-panel="tasks" tabindex="0" hidden')
  expect(panel).toContain('button.addEventListener("click"')
  expect(panel).toContain("panelTabForKey(current, event.key)")
})
